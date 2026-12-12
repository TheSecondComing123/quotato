<script lang="ts">
import { arrange, listCopy, listGroups, listTitle, type Section } from '@quotato/core/cite/list';
import type { ID, Source, StyleId } from '@quotato/core/model/types';
import {
  bibliographyOptions,
  editAnnotation,
  filedUnder,
  inBibliography,
  listNotes,
  listQuestions,
  readProject,
  setBibliographyOptions,
  setProjectStyle,
  setSourceFields,
  withCollections,
} from '@quotato/core/model/ydoc';
import { tick, untrack } from 'svelte';
import { fileName, saveFile } from '#lib/backup.ts';
import { type Entry, list as listEntries, setItems } from '#lib/cite.ts';
import Findings from '#lib/Findings.svelte';
import PageBar from '#lib/PageBar.svelte';
import { purify } from '#lib/purify.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import StaleCopies from '#lib/StaleCopies.svelte';
import { useSession } from '#lib/session.ts';
import { heading } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Menu from '#lib/ui/Menu.svelte';
import Seg from '#lib/ui/Seg.svelte';

const session = useSession();
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');
const ready = $derived(session.version >= 0 && session.mode !== 'loading');

// Read on every version: `ready` alone stays true, so a derived of it never re-reads the project.
const options = $derived(
  session.version >= 0 && ready ? bibliographyOptions(readProject(session.doc)) : { annotated: false, split: false },
);
// A source still being looked up has no citation yet; it joins the list when it has one.
const listed = $derived(inBibliography(list.sources.filter((s) => s.lookup !== 'pending' && s.lookup !== 'failed')));

// The list in the style's order. citeproc sees every source (disambiguation), the list only what it prints.
// Entries are used only for the request they were rendered for: the style and the sections' groups.
const groups = $derived(listGroups(listed, options.split));
const want = $derived(`${list.style} ${JSON.stringify(groups)}`);
let entries = $state<{ key: string; entries: Entry[] }>();
$effect(() => {
  const st = list.style;
  const key = want;
  const ids = groups;
  const items = withCollections(list.sources).map((s) => s.csl);
  let stale = false;
  setItems(st, items)
    .then(() => Promise.all(ids.map((g) => listEntries(st, g))))
    .then((e) => {
      if (!stale) entries = { key, entries: e.flat() };
    });
  return () => {
    stale = true;
  };
});
const shown = $derived(entries?.key === want ? entries.entries : undefined);
const sections = $derived(shown ? arrange(shown, list.sources, options) : []);
// A source the style prints nothing for shows its findings in its place.
const unrendered = $derived(shown ? listed.filter((s) => !shown.some((e) => e.id === s.id && e.text.trim())) : []);

const byId = $derived(new Map(list.sources.map((s) => [s.id, s])));
const questions = $derived(session.version >= 0 && ready ? listQuestions(session.doc) : []);
const questionsOf = (id: ID) => {
  const filed = new Set(listNotes(session.doc, id).flatMap((n) => filedUnder(session.doc, n)));
  return questions.filter((q) => filed.has(q.id));
};
const findingsOf = (id: ID) => list.findings.filter((f) => f.targetId === id);
// Suggestions show once the student asks for the full check, or exports (plan V7); nothing waits on them.
let asked = $state(false);
const ask = () => {
  asked = true;
  list.recheck();
};
// The panel, by source: its findings and its notes', what the options ask of it, copies that have changed since,
// and suggestions once asked. An item in a collection isn't listed, but it's still checked and exported, and a
// note of it may need a fix or have been copied; a source still being looked up has nothing to check yet.
const toFix = $derived(
  list.sources
    .map((s) => {
      const on = listed.includes(s);
      const checked = s.lookup !== 'pending' && s.lookup !== 'failed';
      const mine = checked ? findingsOf(s.id) : [];
      return {
        s,
        findings: mine.filter((f) => f.code !== 'Q010'),
        notes: listNotes(session.doc, s.id).flatMap((n) => {
          const findings = findingsOf(n.id);
          return findings.length ? [{ n, findings }] : [];
        }),
        suggestions: checked && asked ? list.suggestions.filter((f) => f.targetId === s.id) : [],
        annotation: on && options.annotated && !s.annotation.trim(),
        // Q010 asks an NHD project for the role; this row has the buttons for it
        role: on && !s.role && (options.split || mine.some((f) => f.code === 'Q010')),
        empty: unrendered.includes(s),
        stale: list.stale[s.id] ?? [],
      };
    })
    .filter(
      (t) =>
        t.findings.length ||
        t.notes.length ||
        t.suggestions.length ||
        t.annotation ||
        t.role ||
        t.empty ||
        t.stale.length,
    ),
);
const count = $derived(
  toFix.reduce(
    (n, t) =>
      n +
      t.findings.length +
      t.notes.reduce((m, x) => m + x.findings.length, 0) +
      Number(t.annotation) +
      Number(t.role) +
      Number(t.empty) +
      t.stale.length,
    0,
  ),
);
const suggested = $derived(toFix.reduce((n, t) => n + t.suggestions.length, 0));

const setOption = (key: 'annotated' | 'split', on: boolean) =>
  session.write((doc) => setBibliographyOptions(doc, { ...options, [key]: on }));

// Annotation: written by the student, a sentence or three; the prompts are a placeholder, never pasted.
let editing = $state<ID>();
let editor: ReturnType<typeof editAnnotation> | undefined;
let draft = $state('');
const edit = (s: Source) => {
  editing = s.id;
  editor = editAnnotation(session.doc, s.id);
  draft = editor.base;
};
function saveAnnotation(e: SubmitEvent) {
  e.preventDefault();
  const ed = editor;
  if (!editing || !ed || !writer) return;
  session.write((doc) => ed.save(doc, draft.trim()));
  editing = undefined;
}

// What leaves the app: each entry purified first (R4), then laid out (list.ts).
const outgoing = (entries: Entry[]) =>
  arrange(
    entries.map((e) => ({ ...e, html: purify(e.html) })),
    list.sources,
    options,
  );

// The clipboard write starts inside the click, as copy.ts does for Safari; the list is already rendered here.
// A refused clipboard gets the paste itself, selected, to copy by hand: no chips, prompts or buttons.
let byHand = $state<{ title: string; sections: Section[] }>();
let handEl = $state<HTMLElement>();
let copyState = $state<'copied' | 'refused'>();
let attempts = 0;
// The paste offered by hand is the list as it was; once the list changes it's gone, and so is its alert.
$effect(() => {
  void sections;
  untrack(() => {
    byHand = undefined;
    if (copyState === 'refused') copyState = undefined;
  });
});
function copyList() {
  if (!shown) return;
  const title = listTitle(list.style, options.annotated);
  const sections = outgoing(shown);
  const out = listCopy(title, sections);
  const attempt = ++attempts;
  byHand = undefined;
  navigator.clipboard
    .write([
      new ClipboardItem({
        'text/html': new Blob([out.html], { type: 'text/html' }),
        'text/plain': new Blob([out.text], { type: 'text/plain' }),
      }),
    ])
    .then(
      () => {
        if (attempt !== attempts) return;
        Object.assign(window, { quotato: { ...(window as unknown as { quotato?: object }).quotato, lastCopy: out } });
        copyState = 'copied';
        setTimeout(() => {
          if (copyState === 'copied') copyState = undefined;
        }, 1500);
      },
      async () => {
        if (attempt !== attempts) return;
        copyState = 'refused';
        byHand = { title, sections };
        await tick();
        if (handEl) getSelection()?.selectAllChildren(handEl);
      },
    );
}

// The list as a file (html, rtf, txt), or every source for another program (CSL-JSON, RIS).
type Format = 'html' | 'rtf' | 'txt' | 'json' | 'ris';
const TYPES: Record<Format, string> = {
  html: 'text/html',
  rtf: 'application/rtf',
  txt: 'text/plain',
  json: 'application/vnd.citationstyles.csl+json',
  ris: 'application/x-research-info-systems',
};
async function exportAs(format: Format, entries: Entry[]) {
  ask();
  // what's exported is the list as it is at the click, whatever changes while the module loads
  const title = listTitle(list.style, options.annotated);
  const sections = outgoing(entries);
  const items = withCollections(list.sources).map((s) => s.csl);
  const name = format === 'json' || format === 'ris' ? session.title : `${session.title} ${title}`;
  const x = await import('@quotato/core/cite/export');
  const data = {
    html: () => x.htmlFile(title, sections),
    rtf: () => x.rtf(title, sections),
    txt: () => `${listCopy(title, sections).text}\n`,
    json: () => x.cslJson(items),
    ris: () => x.ris(items),
  }[format]();
  saveFile(fileName(name, format === 'json' ? 'csl.json' : format), new Blob([data], { type: TYPES[format] }));
}
</script>

<PageBar title={strings.bibliography}>
  <div class="actions">
    <Seg
      label={strings.styleLabel}
      bind:value={() => list.style, (v: StyleId) => session.write((doc) => setProjectStyle(doc, v))}
      disabled={!writer}
      options={(['mla-9', 'chicago-17-notes'] as const).map((v) => ({ value: v, label: strings.styleNames[v] }))}
    />
    <Menu
      label={strings.exportLabel}
      align="end"
      items={(['html', 'rtf', 'txt', 'json', 'ris'] as const).map((f) => ({
        label: strings.exportFormats[f],
        // the sources go out whether or not the style prints them
        disabled: f === 'json' || f === 'ris' ? !list.sources.length : !shown?.length,
        onselect: () => exportAs(f, shown ?? []),
      }))}
    >
      {#snippet trigger(props)}
        <Button {...props} icon="download-simple">{strings.exportLabel}</Button>
      {/snippet}
    </Menu>
    <Button variant="primary" icon="copy" disabled={!shown?.length} onclick={copyList}>
      {copyState === 'copied' ? strings.copied : list.style === 'mla-9' ? strings.copyWorksCited : strings.copyBibliography}
    </Button>
  </div>
</PageBar>

{#if ready && listed.length === 0}
  <div class="empty">
    <Empty icon="book-bookmark" text={strings.bibliographyEmpty} />
    <a class="q-btn q-btn--secondary" href={`/p/sources/?id=${session.projectId}`}>{strings.addSource}</a>
  </div>
{:else if ready}
  <div class="options">
    <label class="q-check">
      <input type="checkbox" disabled={!writer} checked={options.annotated} onchange={(e) => setOption('annotated', e.currentTarget.checked)} />
      {strings.annotatedOption}
    </label>
    <label class="q-check">
      <input type="checkbox" disabled={!writer} checked={options.split} onchange={(e) => setOption('split', e.currentTarget.checked)} />
      {strings.splitOption}
    </label>
  </div>
  {#if copyState === 'refused'}<p class="q-caption refused" role="alert">{strings.copyRefused}</p>{/if}
  {#if byHand}
    <div class="q-card by-hand" bind:this={handEl}>
      <p class="by-hand__title">{byHand.title}</p>
      {#each byHand.sections as section (section.heading ?? '')}
        {#if section.heading}<p><b>{section.heading}</b></p>{/if}
        {#each section.entries as e (e.id)}
          <p class="by-hand__entry"><SafeCitationHtml html={e.html} /></p>
          {#if e.annotation}<p class="by-hand__note">{e.annotation}</p>{/if}
        {/each}
      {/each}
    </div>
  {/if}

  <div class="layout">
    <article class="sheet" aria-label={listTitle(list.style, options.annotated)}>
      <h2 class="title">{listTitle(list.style, options.annotated)}</h2>
      {#each sections as section (section.heading ?? '')}
        {#if section.heading}<h3 class="section">{section.heading}</h3>{/if}
        <ul class="entries">
          {#each section.entries as e (e.id)}
            {@const s = byId.get(e.id)}
            {@const qs = questionsOf(e.id)}
            <li class="entry" data-entry={e.id}>
              <div class="cite">
                {#if findingsOf(e.id).length}<span class="flag" title={strings.hasFindings}><Icon name="info" /></span>{/if}
                <SafeCitationHtml html={e.html} />
              </div>
              {#if options.annotated && s}
                {#if editing === s.id}
                  <form class="annotate" onsubmit={saveAnnotation}>
                    <!-- svelte-ignore a11y_autofocus -->
                    <textarea aria-label={strings.annotation} placeholder={strings.annotationPrompt} rows="3" bind:value={draft} autofocus></textarea>
                    <div class="annotate__actions">
                      <Button size="sm" variant="ghost" onclick={() => (editing = undefined)}>{strings.cancel}</Button>
                      <Button size="sm" type="submit" disabled={!writer}>{strings.save}</Button>
                    </div>
                  </form>
                {:else if s.annotation.trim()}
                  <p class="annotation">{s.annotation}{#if writer}<Button size="sm" variant="ghost" onclick={() => edit(s)}>{strings.edit}</Button>{/if}</p>
                {:else if writer}
                  <span class="add"><Button size="sm" variant="ghost" icon="pencil-simple" onclick={() => edit(s)}>{strings.addAnnotation}</Button></span>
                {/if}
              {/if}
              {#if qs.length}
                <p class="chips" aria-label={strings.questionsNotCopied}>
                  {#each qs as q (q.id)}<Chip colour={q.colour}>Q{q.colour}</Chip>{/each}
                  <span class="q-caption">{strings.notCopied}</span>
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
      {#each unrendered as s (s.id)}
        <div class="entry missing" data-entry={s.id}>
          <p class="cite"><span class="flag"><Icon name="info" /></span>{heading(s)}: {strings.printsNothing}</p>
          <Findings {session} findings={findingsOf(s.id)} checking={list.checking} />
        </div>
      {/each}
    </article>

    <aside class="q-panel" aria-labelledby="to-fix">
      <div class="q-panel__head">
        <h2 class="q-panel__title" id="to-fix">{strings.toFix(count)}</h2>
        {#if !asked}<Button size="sm" onclick={ask}>{strings.checkBibliography}</Button>
        {:else if list.checkFailed}<Button size="sm" onclick={ask}>{strings.tryAgain}</Button>{/if}
      </div>
      {#if asked}
        <p class="q-caption" role="status">
          {list.checking ? strings.checking : list.checkFailed ? strings.checkFailed : strings.suggestions(suggested)}
        </p>
      {/if}
      {#each toFix as t (t.s.id)}
        <section class="group" aria-label={heading(t.s)}>
          <h3>{heading(t.s)}</h3>
          {#if t.empty}<p class="todo">{strings.printsNothing}</p>{/if}
          <StaleCopies stale={t.stale} recopy={list.recopy} />
          <Findings {session} findings={t.findings} checking={list.checking} />
          {#each t.notes as x (x.n.id)}
            <p class="quote">“{x.n.evidence?.quote}”</p>
            <Findings {session} findings={x.findings} checking={list.checking} />
          {/each}
          {#if t.suggestions.length}<h4 class="q-caption">{strings.suggestionsHeading}</h4>{/if}
          <Findings {session} findings={t.suggestions} checking={list.checking} />
          {#if t.role}
            <div class="todo">
              {strings.noRole}
              {#if writer}
                <span class="todo__actions">
                  {#each ['primary', 'secondary'] as const as role (role)}
                    <Button size="sm" onclick={() => session.write((doc) => setSourceFields(doc, t.s.id, { role }))}>{strings.roles[role]}</Button>
                  {/each}
                </span>
              {/if}
            </div>
          {/if}
          {#if t.annotation}
            <div class="todo">
              {strings.noAnnotation}
              {#if writer}<Button size="sm" onclick={() => edit(t.s)}>{strings.addAnnotation}</Button>{/if}
            </div>
          {/if}
        </section>
      {/each}
    </aside>
  </div>
{/if}

<style>
  .actions { display: flex; align-items: center; gap: var(--space-3); }
  .empty { display: grid; justify-items: center; gap: var(--space-3); }
  .options { display: flex; gap: var(--space-6); }
  .refused { color: var(--finding); margin-bottom: var(--space-3); }
  .by-hand { margin-bottom: var(--space-4); font: var(--text-body); color: var(--ink-1); }
  .by-hand p { margin: 0 0 var(--space-2); }
  .by-hand__title { text-align: center; }
  .by-hand__entry { padding-left: var(--space-8); text-indent: calc(-1 * var(--space-8)); }
  .by-hand__note { padding-left: var(--space-8); }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--space-6); align-items: start; }
  @media (max-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr); } }
  .sheet { background: var(--surface); border-radius: var(--radius-md); box-shadow: var(--ring); padding: var(--space-6) var(--space-8); min-width: 0; }
  .title { margin: 0 0 var(--space-6); text-align: center; font: var(--text-headline); color: var(--ink-1); }
  .section { margin: var(--space-6) 0 var(--space-3); font: var(--text-label); color: var(--ink-1); }
  .entries { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); }
  .entry { display: grid; gap: var(--space-2); }
  .cite { position: relative; font: var(--text-body); color: var(--ink-1); padding-left: var(--space-8); text-indent: calc(-1 * var(--space-8)); overflow-wrap: anywhere; }
  .flag { position: absolute; left: calc(-1 * var(--space-6)); top: 2px; text-indent: 0; color: var(--finding); }
  .annotation { margin: 0; padding-left: var(--space-8); font: var(--text-body); color: var(--ink-1); }
  .annotate { display: grid; gap: var(--space-2); padding-left: var(--space-8); }
  .annotate textarea { font: var(--text-body); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); border: 0; box-shadow: var(--ring); background: var(--control); color: var(--ink-1); resize: vertical; }
  .annotate__actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
  .chips { margin: 0; padding-left: var(--space-8); display: flex; align-items: center; gap: var(--space-1); }
  .missing { margin-top: var(--space-4); }
  .group { display: grid; gap: var(--space-2); }
  .group h3 { margin: 0; font: var(--text-headline); color: var(--ink-1); }
  .group h4 { margin: var(--space-1) 0 0; }
  .add { padding-left: var(--space-8); }
  .todo { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); font: var(--text-small); color: var(--ink-1); }
  .todo__actions { display: flex; gap: var(--space-1); }
  .quote { margin: 0; font: var(--text-quote-compact); color: var(--ink-1); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
</style>
