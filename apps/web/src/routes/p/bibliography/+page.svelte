<script lang="ts">
import { arrange, listCopy, listGroups, listTitle, type Section } from '@quotato/core/cite/list';
import { inTextOnly } from '@quotato/core/cite/postprocess';
import type { ID, Question, Source, StyleId } from '@quotato/core/model/types';
import {
  bibliographyOptions,
  editAnnotation,
  filedUnder,
  listNotes,
  listQuestions,
  readProject,
  setBibliographyOptions,
  setProjectStyle,
  withCollections,
} from '@quotato/core/model/ydoc';
import { tick, untrack } from 'svelte';
import { fileName, saveFile } from '#lib/backup.ts';
import { type Entry, list as listEntries, setItems } from '#lib/cite.ts';
import Findings from '#lib/Findings.svelte';
import { fixItems, listedOf, needsFix } from '#lib/fixes.ts';
import PageBar from '#lib/PageBar.svelte';
import { purify } from '#lib/purify.ts';
import { reveal } from '#lib/reveal.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import { fold, TINY, tierOf } from '#lib/scale.ts';
import { useSession } from '#lib/session.ts';
import { heading, shortName } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Facets, { type Facet } from '#lib/ui/Facets.svelte';
import Field from '#lib/ui/Field.svelte';
import Group from '#lib/ui/Group.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Menu from '#lib/ui/Menu.svelte';
import More from '#lib/ui/More.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import Scope from '#lib/ui/Scope.svelte';
import Summary from '#lib/ui/Summary.svelte';
import ViewMenu from '#lib/ui/ViewMenu.svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { letterOf, type Run, runsOf } from './letters.ts';
import Problems from './Problems.svelte';
import { kindOf } from './problems.ts';

const session = useSession();
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');
const ready = $derived(session.version >= 0 && session.mode !== 'loading');

// Read on every version: `ready` alone stays true, so a derived of it never re-reads the project.
const options = $derived(
  session.version >= 0 && ready ? bibliographyOptions(readProject(session.doc)) : { annotated: false, split: false },
);
const listed = $derived(listedOf(list.sources));
const tier = $derived(tierOf(listed.length));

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
// A source the style prints nothing for shows its findings in its place, unless it leaves it out on purpose (APA's
// personal interviews are cited in text only).
const unrendered = $derived(
  shown
    ? listed.filter((s) => !inTextOnly(list.style, s.csl) && !shown.some((e) => e.id === s.id && e.text.trim()))
    : [],
);

const byId = $derived(new Map(list.sources.map((s) => [s.id, s])));
const questions = $derived(session.version >= 0 && ready ? listQuestions(session.doc) : []);
// Which questions each source answers and which sources have a note at all, read once for every entry.
const noted = $derived.by(() => {
  const asked = new Map<ID, Set<ID>>();
  const cited = new Set<ID>();
  if (session.version < 0 || !ready) return { asked, cited };
  for (const n of listNotes(session.doc)) {
    cited.add(n.sourceId);
    const qs = asked.get(n.sourceId) ?? new Set<ID>();
    for (const q of filedUnder(session.doc, n)) qs.add(q);
    asked.set(n.sourceId, qs);
  }
  // A collection stands for the items in it
  for (const s of list.sources) if (s.collectionId && cited.has(s.id)) cited.add(s.collectionId);
  return { asked, cited };
});
const questionsOf = (id: ID): Question[] => {
  const asked = noted.asked.get(id);
  return asked?.size ? questions.filter((q) => asked.has(q.id)) : [];
};

// Suggestions show once the student asks for the full check, or exports (plan V7); nothing waits on them.
let asked = $state(false);
const ask = () => {
  asked = true;
  list.recheck();
};
// The problems in the order of the sheet, so the panel reads down the page the way the list does.
const toFix = $derived.by(() => {
  const found = fixItems(session.doc, list, { listed, options, unrendered, asked });
  const at = new Map((shown ?? []).map((e, i) => [e.id, i]));
  return found.toSorted((a, b) => (at.get(a.s.id) ?? Infinity) - (at.get(b.s.id) ?? Infinity));
});
const needBy = $derived(new Map(toFix.filter(needsFix).map((t) => [t.s.id, t])));
const count = $derived(needBy.size);
const suggested = $derived(toFix.reduce((n, t) => n + t.suggestions.length, 0));
const uncited = $derived(listed.filter((s) => !noted.cited.has(s.id)).length);

type Row = {
  e: Section['entries'][number];
  s: Source | undefined;
  need: (typeof toFix)[number] | undefined;
  qs: Question[];
  cited: boolean;
  letter: string;
};
const all = $derived(
  sections.map((sec) => {
    let above = '#';
    return {
      heading: sec.heading,
      rows: sec.entries.map((e): Row => {
        above = letterOf(e.text, above);
        return {
          e,
          s: byId.get(e.id),
          need: needBy.get(e.id),
          qs: questionsOf(e.id),
          cited: noted.cited.has(e.id),
          letter: above,
        };
      }),
    };
  }),
);

// What narrows the list: a word typed, and the filters. Both start from the whole list, so the counts in Filter
// follow the search, and the other way round.
let query = $state('');
let selected = $state<Record<string, string[]>>(page.url.searchParams.get('need') === 'fix' ? { show: ['fix'] } : {});
const search = $derived(query.trim().toLowerCase());
const show = $derived(selected.show ?? []);
const inSearch = (r: Row) => !search || `${r.e.text} ${r.e.annotation ?? ''}`.toLowerCase().includes(search);
const inShow = (r: Row) => !show.length || (show.includes('fix') && !!r.need) || (show.includes('uncited') && !r.cited);
const rows = $derived(all.flatMap((sec) => sec.rows));
const visible = $derived(
  all
    .map((sec) => ({ ...sec, rows: sec.rows.filter((r) => inSearch(r) && inShow(r)) }))
    .filter((sec) => sec.rows.length),
);
// A source the style prints nothing for always needs a fix, so it stays through "Needs a fix" and goes with a search.
const unsearched = $derived(unrendered.filter((s) => !search || heading(s).toLowerCase().includes(search)));
const missing = $derived(
  unsearched.filter(
    (s) => !show.length || show.includes('fix') || (show.includes('uncited') && !noted.cited.has(s.id)),
  ),
);
const narrowed = $derived(!!search || show.length > 0);
const matching = $derived(visible.reduce((n, sec) => n + sec.rows.length, 0) + missing.length);
const facets = $derived<Facet[]>([
  {
    key: 'show',
    label: strings.bibShowFacet,
    options: [
      {
        value: 'fix',
        label: strings.needsFix,
        count: rows.filter((r) => inSearch(r) && r.need).length + unsearched.length,
      },
      {
        value: 'uncited',
        label: strings.bibNotCited,
        count:
          rows.filter((r) => inSearch(r) && !r.cited).length + unsearched.filter((s) => !noted.cited.has(s.id)).length,
      },
    ],
  },
]);
const applied = $derived([
  ...show.map((v) => ({ key: v, label: v === 'fix' ? strings.needsFix : strings.bibNotCited })),
  ...(search ? [{ key: 'query', label: `“${query.trim()}”` }] : []),
]);
const unfilter = (key: string) => {
  if (key === 'query') query = '';
  else selected = { ...selected, show: show.filter((v) => v !== key) };
};
const clear = () => {
  query = '';
  selected = {};
};

// Grouped by letter, a long list is a stack of short groups that fold, the first few open (as many entries as a short
// list would show whole); shorter, it is one list to scroll.
let chosen = $state<'letter' | 'none'>();
const grouping = $derived(chosen ?? (tier === 'large' ? 'letter' : 'none'));
let opened = $state<Record<string, number>>({});
const blocks = $derived.by(() => {
  let before = 0;
  return visible.map((sec) => {
    const prefix = `${sec.heading ?? ''}|`;
    const runs: Run<Row>[] =
      grouping === 'letter'
        ? runsOf(sec.rows, (r) => r.letter, prefix)
        : [{ key: `${prefix}all`, letter: '', rows: sec.rows }];
    return {
      heading: sec.heading,
      runs: runs.map((run) => {
        const out = { ...run, before };
        before += run.rows.length;
        return out;
      }),
    };
  });
});
// The first entry under each letter, for the strip of letters.
const letters = $derived.by(() => {
  const seen = new Set<string>();
  return visible.flatMap((sec) =>
    runsOf(sec.rows, (r) => r.letter, `${sec.heading ?? ''}|`).flatMap((run) => {
      if (seen.has(run.letter)) return [];
      seen.add(run.letter);
      return [{ letter: run.letter, key: run.key, id: (run.rows[0] as Row).e.id }];
    }),
  );
});
const runKeys = $derived(blocks.flatMap((b) => b.runs.map((r) => r.key)));
// Searching or filtering opens the groups that have an answer, so none hides a match.
$effect(() => {
  if (narrowed && grouping === 'letter') {
    const keys = runKeys;
    untrack(() => setOpen('bibliography', keys, true));
  }
});
const drawn = (run: { key: string; rows: Row[] }) =>
  tier === 'large' ? fold(run.rows.length, opened[run.key]) : { shown: run.rows.length, left: 0 };

const grab = (key: string, value: string) => document.querySelector(`[${key}="${CSS.escape(value)}"]`);
async function jump(l: { letter: string; key: string; id: string }) {
  if (grouping === 'letter') setOpen('bibliography', [l.key], true);
  await tick();
  reveal(grab('data-run', l.key) ?? grab('data-entry', l.id), 'start');
}
// An entry the list isn't drawing (its group folded, or past "Show more", or filtered out) is drawn first.
async function showEntry(id: ID) {
  if (!visible.some((sec) => sec.rows.some((r) => r.e.id === id))) {
    clear();
    await tick();
  }
  for (const b of blocks)
    for (const run of b.runs) {
      const at = run.rows.findIndex((r) => r.e.id === id);
      if (at < 0) continue;
      if (grouping === 'letter') setOpen('bibliography', [run.key], true);
      if (tier === 'large')
        while (fold(run.rows.length, opened[run.key]).shown <= at) opened[run.key] = (opened[run.key] ?? 0) + 1;
    }
  await tick();
  reveal(grab('data-entry', id));
}

// A problem picked in the panel, or the Fix on its entry: the other one follows.
let active = $state<ID>();
const few = $derived(toFix.length <= 3);
async function pick(id: ID) {
  active = few || active !== id ? id : undefined;
  if (active) await showEntry(id);
}
async function fixIt(id: ID) {
  active = id;
  await tick();
  const row = grab('data-problem', id);
  reveal(row, 'nearest');
  row?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
}
async function filterTo(key: string) {
  selected = { show: [key === 'fix' ? 'fix' : 'uncited'] };
  await tick();
  reveal(document.querySelector('.paper'), 'start');
}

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

// The panel beside the sheet appears when there is something in it to read: a long list, or anything to fix.
const side = $derived(tier !== 'tiny' || toFix.length > 0 || asked);
</script>

<svelte:head><title>{strings.screenTitle(strings.bibliography)}</title></svelte:head>

<PageBar title={strings.bibliography}>
  <div class="actions">
    <Menu
      label={strings.styleLabel}
      align="end"
      items={(['mla-9', 'chicago-17-notes', 'apa-7'] as const).map((v) => ({
        label: strings.styleNames[v],
        checked: list.style === v,
        onselect: () => session.write((doc) => setProjectStyle(doc, v as StyleId)),
      }))}
    >
      {#snippet trigger(props)}
        <Button {...props} variant="ghost" icon="book-bookmark" disabled={!writer} aria-label={strings.styleMenu(strings.styleNames[list.style])}>{strings.styleNames[list.style]}</Button>
      {/snippet}
    </Menu>
    <Menu
      label={strings.exportLabel}
      align="end"
      items={[
        ...(['html', 'rtf', 'txt', 'json', 'ris'] as const).map((f) => ({
          label: strings.exportFormats[f],
          // the sources go out whether or not the style prints them
          disabled: f === 'json' || f === 'ris' ? !list.sources.length : !shown?.length,
          onselect: () => exportAs(f, shown ?? []),
        })),
        { label: strings.pdfViaPrint, disabled: !shown?.length, onselect: () => goto(`/p/print/?id=${session.projectId}`) },
      ]}
    >
      {#snippet trigger(props)}
        <Button {...props} icon="download-simple">{strings.exportLabel}</Button>
      {/snippet}
    </Menu>
    <Button variant="primary" icon="copy" disabled={!shown?.length} onclick={copyList}>
      {copyState === 'copied' ? strings.copied : list.style === 'mla-9' ? strings.copyWorksCited : list.style === 'apa-7' ? strings.copyReferences : strings.copyBibliography}
    </Button>
  </div>
</PageBar>

{#if ready && listed.length === 0}
  <div class="empty">
    <Empty icon="book-bookmark" text={strings.bibliographyEmpty} />
    <a class="q-btn q-btn--secondary" href={`/p/sources/?id=${session.projectId}`}>{strings.addSource}</a>
  </div>
{:else if ready}
  {#if tier !== 'tiny'}
    <div class="q-toolbar">
      <Field class="q-toolbar__search" hideLabel label={strings.searchBibliography} placeholder={strings.searchBibliography} icon="magnifying-glass" type="search" bind:value={query} />
      {#if letters.length > 1}
        <nav class="letters" aria-label={strings.jumpToLetter}>
          {#each letters as l (l.key)}<button type="button" aria-label={strings.jumpTo(l.letter)} onclick={() => jump(l)}>{l.letter}</button>{/each}
        </nav>
      {/if}
      <div class="q-toolbar__end">
        <Facets {facets} bind:selected />
        <ViewMenu
          group={{
            options: [
              { value: 'letter', label: strings.bibByLetter },
              { value: 'none', label: strings.bibGroupNone },
            ],
            value: grouping,
            onpick: (v) => (chosen = v),
          }}
          onfold={grouping === 'letter' ? (open) => setOpen('bibliography', runKeys, open) : undefined}
        />
      </div>
    </div>
  {/if}
  <Scope shown={matching} total={rows.length + unrendered.length} noun={strings.bibNoun} filters={applied} onremove={unfilter} onclear={clear} />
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

  {#snippet entry(r: Row, first: string | undefined)}
    <li class="entry" data-entry={r.e.id} data-run={first}>
      <div class="cite"><SafeCitationHtml html={r.e.html} /></div>
      {#if options.annotated && r.s}
        {@const s = r.s}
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
          <span class="add"><Button size="sm" variant="ghost" icon="pencil-simple" flush onclick={() => edit(s)}>{strings.addAnnotation}</Button></span>
        {/if}
      {/if}
      {#if r.need || r.qs.length}
        <div class="foot">
          {#if r.qs.length}
            <span class="chips" role="group" aria-label={strings.questionsNotCopied}>
              {#each r.qs.slice(0, 3) as q (q.id)}<Chip colour={q.colour}>Q{q.colour}</Chip>{/each}
              {#if r.qs.length > 3}<span class="q-caption" title={r.qs.slice(3).map((q) => `Q${q.colour}`).join(', ')}>+{r.qs.length - 3}</span>{/if}
            </span>
          {/if}
          {#if r.need}
            <span class="need"><Icon name="warning" />{strings.needsFix}</span>
            <Button size="sm" variant="ghost" label={strings.fixFor(shortName(r.need.s))} onclick={() => fixIt(r.e.id)}>{strings.fixLabel}</Button>
          {/if}
        </div>
      {/if}
    </li>
  {/snippet}
  {#snippet entryList(run: Run<Row> & { before: number })}
    {@const d = drawn(run)}
    <ul class="entries">
      {#each run.rows.slice(0, d.shown) as r, i (r.e.id)}{@render entry(r, grouping === 'letter' || i > 0 ? undefined : run.key)}{/each}
    </ul>
    {#if d.left}<More left={d.left} onmore={() => (opened[run.key] = (opened[run.key] ?? 0) + 1)} />{/if}
  {/snippet}

  <div class={['q-split', !side && 'q-split--solo']}>
    <div class="desk">
      <article class="paper" aria-label={listTitle(list.style, options.annotated)}>
        <h2 class="title">{listTitle(list.style, options.annotated)}</h2>
        {#if narrowed && !matching}
          <div class="none">
            <p>{strings.bibNoMatch}</p>
            <Button size="sm" onclick={clear}>{strings.clearFilters}</Button>
          </div>
        {/if}
        {#each blocks as block (block.heading ?? '')}
          {#if block.heading}<h3 class="section">{block.heading}</h3>{/if}
          {#each block.runs as run (run.key)}
            {#if grouping === 'letter'}
              <div class="run" data-run={run.key}>
                <Group label={run.letter} count={run.rows.length} open={isOpen('bibliography', run.key, run.before < TINY)} ontoggle={(o) => setOpen('bibliography', [run.key], o)}>
                  {@render entryList(run)}
                </Group>
              </div>
            {:else}
              {@render entryList(run)}
            {/if}
          {/each}
        {/each}
        {#each missing as s (s.id)}
          <div class="entry missing" data-entry={s.id}>
            <p class="cite"><span class="flag"><Icon name="info" /></span>{heading(s)}: {strings.printsNothing}</p>
            <Findings {session} findings={list.findings.filter((f) => f.targetId === s.id)} checking={list.checking} />
          </div>
        {/each}
      </article>
    </div>

    <aside class={['fixes', !side && 'fixes--bare']} aria-label={strings.toFixHeading}>
      {#if side}
        <Summary
          total={listed.length}
          noun={strings.bibNoun}
          needs={[
            { key: 'fix', text: strings.citationsNeedFix(count), count, icon: 'warning' },
            ...(tier === 'tiny' ? [] : [{ key: 'uncited', text: strings.sourcesNotCited(uncited), count: uncited }]),
          ]}
          parts={[]}
          partsLabel={strings.bibliography}
          onneed={filterTo}
        />
      {/if}
      {#if !count}<p class="fine">{strings.allFine}</p>{/if}
      <div class="check">
        {#if !asked}<Button size="sm" onclick={ask}>{strings.checkBibliography}</Button>
        {:else if list.checkFailed}<Button size="sm" onclick={ask}>{strings.tryAgain}</Button>{/if}
        {#if asked}
          <p class="q-caption" role="status">
            {list.checking ? strings.checking : list.checkFailed ? strings.checkFailed : strings.suggestions(suggested)}
          </p>
        {/if}
      </div>
      {#if toFix.length}
        <h2 class="q-panel__title">{strings.toFixHeading}</h2>
        <div class="problems">
          <Problems {session} items={toFix} checking={list.checking} {writer} recopy={list.recopy} {active} {few} grouped={toFix.length > 12} onpick={pick} onannotate={edit} />
        </div>
      {/if}
    </aside>
  </div>
{/if}

<style>
  .actions { display: flex; align-items: center; gap: var(--space-2); }
  .empty { display: grid; justify-items: start; gap: var(--space-4); }
  .options { display: flex; gap: var(--space-6); }
  .refused { color: var(--finding); margin-bottom: var(--space-3); }
  .by-hand { margin-bottom: var(--space-4); font: var(--text-body); color: var(--ink-1); }
  .by-hand p { margin: 0 0 var(--space-2); }
  .by-hand__title { text-align: center; }
  .by-hand__entry { padding-left: var(--space-8); text-indent: calc(-1 * var(--space-8)); }
  .by-hand__note { padding-left: var(--space-8); }

  /* The sheet is the document, so it is the one raised thing: paper on a sunken desk, the panel beside it flat. */
  .desk { min-width: 0; padding: var(--space-6); border-radius: var(--radius-md); background: var(--surface-sunken); }
  .paper { max-width: calc(var(--measure) + 2 * var(--space-8)); margin-inline: auto; padding: var(--space-8); border-radius: var(--radius-sm); background: var(--surface-raised); box-shadow: var(--panel); }
  @media (forced-colors: active) { .paper, .annotate textarea { outline: 1px solid CanvasText; outline-offset: -1px; } }
  .title { margin: 0 0 var(--space-6); text-align: center; font: var(--text-headline); color: var(--ink-1); }
  .section { margin: var(--space-6) 0 var(--space-3); font: var(--text-headline); color: var(--ink-1); }
  .none { display: flex; align-items: center; gap: var(--space-3); color: var(--ink-2); }
  .none p { margin: 0; }
  .run { scroll-margin-top: var(--stick); }
  .paper :global(.q-group__head) { background: var(--surface-raised); }
  .entries { list-style: none; margin: 0; padding: 0 0 var(--space-2); display: grid; gap: var(--pad-card); }
  .entry { display: grid; gap: var(--space-1); margin: calc(-1 * var(--space-2)); padding: var(--space-2); border-radius: var(--radius-sm); transition: background-color var(--dur-sheet) var(--ease-out); scroll-margin-top: calc(var(--stick) + var(--group-h) + var(--space-4)); }
  .entry:global([data-hit]) { background: var(--finding-bg); transition-duration: var(--dur-press); }
  .cite { position: relative; font: var(--text-body); color: var(--ink-1); padding-left: var(--space-8); text-indent: calc(-1 * var(--space-8)); overflow-wrap: anywhere; }
  .flag { color: var(--finding); }
  .annotation { margin: 0; padding-left: var(--space-8); font: var(--text-body); color: var(--ink-1); }
  .annotate { display: grid; gap: var(--space-2); padding-left: var(--space-8); }
  .annotate textarea { resize: vertical; }
  .annotate__actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
  .add { padding-left: var(--space-8); }
  .missing { margin-top: var(--space-4); }
  /* What an entry carries besides its words stays out of the way: the questions it answers, then a fix to make. */
  .foot { display: flex; align-items: center; gap: var(--space-2); padding-left: var(--space-8); min-height: var(--control-h-sm); }
  .need { margin-inline-start: auto; display: inline-flex; align-items: center; gap: var(--space-1); font: var(--text-caption); color: var(--ink-1); }
  .need :global(.q-icon) { color: var(--finding); }
  .chips { display: inline-flex; align-items: center; gap: var(--space-1); }

  .letters { flex: 1; min-width: 0; display: flex; justify-content: center; gap: 2px; overflow: hidden; }
  .letters button { all: unset; box-sizing: border-box; min-width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--radius-xs); font: var(--text-locator); color: var(--ink-2); cursor: pointer; }
  .letters button:hover { background: var(--control); color: var(--ink-1); }
  .letters button:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }

  /* Beside the sheet it stays in view and scrolls inside itself; under it (a short list, a narrow window) it is plain. */
  .fixes { display: grid; align-content: start; gap: var(--space-3); min-width: 0; position: sticky; top: calc(var(--stick) + var(--space-4)); max-height: calc(100dvh - var(--stick) - var(--space-8)); overflow-y: auto; }
  .fixes--bare { position: static; max-height: none; overflow: visible; }
  @media (max-width: 1000px) { .fixes { position: static; max-height: none; overflow: visible; } }
  .fine { margin: 0; font: var(--text-small); color: var(--ink-2); }
  .check { display: grid; justify-items: start; gap: var(--space-1); }
  .check:empty { display: none; }
  .problems { --stick: 0; display: grid; }
</style>
