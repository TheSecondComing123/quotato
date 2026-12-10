<script lang="ts">
import { type Finding, snapshot } from '@quotato/core/checks/engine';
import { noteCopy, readingText } from '@quotato/core/cite/note';
import { emptyForm, type FormFields, saveForm, sourceToForm } from '@quotato/core/model/forms';
import type { ID, Source, StyleId } from '@quotato/core/model/types';
import { createNote, listNotes, listSources, readProject, setProjectStyle, tombstone } from '@quotato/core/model/ydoc';
import { runChecks } from '#lib/checks.ts';
import { type Locator, MODES, type Mode, type Rendered, render, setItems } from '#lib/cite.ts';
import { copyCitation } from '#lib/copy.ts';
import Findings from '#lib/Findings.svelte';
import { type PasteResult, paste, retryPending } from '#lib/quickcite.svelte.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import SourceForm from '#lib/SourceForm.svelte';
import { attachBlob } from '#lib/storage/files.ts';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';

// The source list Quick cite and a project share. `full` adds files and notes (projects only).
// Throwaway PoC markup (PRD: UI is rebuilt in v1).
let { session, full = false }: { session: ProjectSession; full?: boolean } = $props();

let input = $state('');
let last: PasteResult | undefined = $state();
let rendered: Record<ID, Partial<Record<Mode, Rendered>>> = $state({});
let pages: Record<ID, string> = $state({});
let short: Record<ID, boolean> = $state({}); // Chicago: Full the first time a source is copied
let copiedKey = $state('');
let editing: { id?: ID; form: FormFields } | undefined = $state();
let quotes: Record<ID, string> = $state({});
let notePages: Record<ID, string> = $state({});

const writer = $derived(session.mode === 'writer');
const style: StyleId = $derived(
  session.version >= 0 && session.mode !== 'loading' ? readProject(session.doc).style : 'mla-9',
);
const sources = $derived(session.version >= 0 ? listSources(session.doc) : []);
const notesOf = (id: ID) => (session.version >= 0 ? listNotes(session.doc, id) : []);
// Findings come back from the worker a moment after an edit. Only the set made from the current version
// shows, so a Fix made from older values can't overwrite a newer edit.
let checked: { version: number; findings: Finding[] } = $state({ version: -1, findings: [] });
const findings = $derived(checked.version === session.version ? checked.findings : []);

$effect(() => {
  if (session.version < 0 || session.mode === 'loading') return;
  const version = session.version;
  let stale = false;
  runChecks(snapshot(session.doc)).then((f) => {
    if (!stale) checked = { version, findings: f ?? [] };
  });
  return () => {
    stale = true;
  };
});

$effect(() => {
  if (writer) retryPending(session);
  const online = () => retryPending(session);
  addEventListener('online', online);
  return () => removeEventListener('online', online);
});

// Re-render every source whenever the doc or the style changes; the worker sees the whole item set.
$effect(() => {
  const done = sources.filter((s) => s.lookup !== 'pending' && s.lookup !== 'failed');
  const st = style;
  let stale = false;
  (async () => {
    await setItems(
      st,
      done.map((s) => s.csl),
    );
    const next: typeof rendered = {};
    for (const s of done) {
      const modes: Partial<Record<Mode, Rendered>> = {};
      for (const m of MODES[st]) modes[m] = await render(st, s.id, m);
      next[s.id] = modes;
    }
    if (!stale) rendered = next;
  })();
  return () => {
    stale = true;
  };
});

function submit(text: string) {
  last = paste(session, text);
  if (last.kind !== 'none') input = '';
}

function onpaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain');
  if (!text) return;
  e.preventDefault();
  submit(text);
}

// Test hook: e2e reads the bytes the last copy wrote.
const copied = (key: string) => (b: Rendered) => {
  Object.assign(window, { quotato: { ...(window as unknown as { quotato?: object }).quotato, lastCopy: b } });
  copiedKey = key;
};

function copy(id: ID, mode: Mode) {
  const page = pages[id]?.trim();
  const locator: Locator | undefined =
    page && mode !== 'entry' && mode !== 'bibliography' ? { label: 'page', value: page } : undefined;
  copyCitation(render(style, id, mode, locator)).then(copied(`${id}:${mode}`));
  if (mode === 'noteFull') short[id] = true;
}

// A note goes out with the in-text citation (MLA) or the current Full / Short note (Chicago).
function copyNote(sourceId: ID, noteId: ID, quote: string, locator?: Locator) {
  const mode: Mode = style === 'mla-9' ? 'intext' : short[sourceId] ? 'noteShort' : 'noteFull';
  const st = style;
  copyCitation(render(st, sourceId, mode, locator).then((c) => noteCopy(st, quote, c))).then(copied(`note:${noteId}`));
  if (mode === 'noteFull') short[sourceId] = true;
}

function save(f: FormFields) {
  const id = editing?.id;
  session.write((doc) => saveForm(doc, f, id));
  editing = undefined;
}

function addNote(e: SubmitEvent, sourceId: ID) {
  e.preventDefault();
  const quote = quotes[sourceId]?.trim();
  if (!quote) return;
  const page = notePages[sourceId]?.trim();
  session.write((doc) =>
    createNote(doc, {
      sourceId,
      evidence: { quote, selectors: [], ...(page && { locator: { label: 'page', value: page } }) },
    }),
  );
  quotes[sourceId] = '';
  notePages[sourceId] = '';
}

const label = (s: Source) => s.ids.doi ?? s.ids.isbn?.[0] ?? '';
const heading = (s: Source) => {
  const c = s.csl as { title?: string; author?: { family?: string; literal?: string }[] };
  return c.title ?? c.author?.[0]?.family ?? c.author?.[0]?.literal ?? strings.untitledSource;
};
</script>

<form
  onsubmit={(e) => {
    e.preventDefault();
    submit(input);
  }}
>
  <input aria-label={strings.pasteHere} placeholder={strings.pasteHere} bind:value={input} {onpaste} disabled={!writer} />
  <label>
    {strings.styleLabel}
    <select
      value={style}
      onchange={(e) => session.write((doc) => setProjectStyle(doc, e.currentTarget.value as StyleId))}
      disabled={!writer}
    >
      {#each Object.entries(strings.styleNames) as [id, name]}<option value={id}>{name}</option>{/each}
    </select>
  </label>
  <button type="button" disabled={!writer} onclick={() => (editing = { form: emptyForm('book') })}>{strings.addManually}</button>
</form>
{#if last?.kind === 'none'}<p>{strings.notAnIdentifier}</p>{/if}
{#if editing && !editing.id}
  <SourceForm initial={editing.form} onsave={save} oncancel={() => (editing = undefined)} />
{/if}
{#if sources.length === 0}<p>{strings.noSources}</p>{/if}

<ul>
  {#each sources as s (s.id)}
    <li data-source={s.id} class:highlight={last?.kind === 'existing' && last.id === s.id}>
      {#if last?.kind === 'existing' && last.id === s.id}<strong>{strings.alreadyHere}</strong>{/if}
      <h3>{heading(s)}</h3>
      {#if editing?.id === s.id}
        <SourceForm initial={editing.form} onsave={save} oncancel={() => (editing = undefined)} />
      {:else if s.lookup === 'pending'}
        <p>{strings.lookingUp(label(s))}</p>
      {:else if s.lookup === 'failed'}
        <p>
          {strings.lookupFailed(label(s))}
          <button disabled={!writer} onclick={() => (editing = { id: s.id, form: sourceToForm(s) })}>{strings.editManually}</button>
        </p>
      {:else}
        {#each MODES[style] as mode}
          {#if mode !== (short[s.id] ? 'noteFull' : 'noteShort')}
            <div data-mode={mode}>
              <span>{strings.modeNames[mode]}:</span>
              {#if rendered[s.id]?.[mode]}<SafeCitationHtml html={rendered[s.id]![mode]!.html} />{/if}
              <button onclick={() => copy(s.id, mode)}>{copiedKey === `${s.id}:${mode}` ? strings.copied : strings.copy}</button>
            </div>
          {/if}
        {/each}
        {#if style === 'chicago-17-notes'}
          <label><input type="checkbox" bind:checked={short[s.id]} /> {strings.modeNames.noteShort}</label>
        {/if}
        <label>{strings.page} <input size="6" bind:value={pages[s.id]} /></label>
        <button disabled={!writer} onclick={() => (editing = { id: s.id, form: sourceToForm(s) })}>{strings.edit}</button>
        <Findings {session} findings={findings.filter((f) => f.targetId === s.id)} />
      {/if}

      {#if full}
        <section>
          <h4>{strings.files}</h4>
          <ul class="files">
            {#each Object.values(s.blobs) as b (b.sha256)}
              <li>{b.name} <a href="/p/read/?id={session.projectId}&source={s.id}&file={b.sha256}">{strings.read}</a></li>
            {/each}
          </ul>
          <input
            type="file"
            accept="application/pdf"
            aria-label={strings.attachPdf}
            disabled={!writer}
            onchange={async (e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              if (file) await attachBlob(session, s.id, file);
              input.value = '';
            }}
          />
        </section>
        <section>
          <h4>{strings.notes}</h4>
          <ul class="notes">
            {#each notesOf(s.id) as n (n.id)}
              <li data-note={n.id}>
                <q>{readingText(n.evidence?.quote ?? '')}</q>
                {#if n.evidence?.locator}<span>{strings.page} {n.evidence.locator.value}</span>{/if}
                <Findings {session} findings={findings.filter((f) => f.targetId === n.id)} />
                <button onclick={() => copyNote(s.id, n.id, n.evidence?.quote ?? '', n.evidence?.locator)}>
                  {copiedKey === `note:${n.id}` ? strings.copied : strings.copyNote}
                </button>
                <button disabled={!writer} onclick={() => session.write((doc) => tombstone(doc, 'note', n.id))}>
                  {strings.deleteNote}
                </button>
              </li>
            {:else}
              <li>{strings.noNotes}</li>
            {/each}
          </ul>
          <form onsubmit={(e) => addNote(e, s.id)}>
            <textarea aria-label={strings.quote} bind:value={quotes[s.id]} disabled={!writer}></textarea>
            <label>{strings.page} <input size="6" aria-label={strings.quotePage} bind:value={notePages[s.id]} disabled={!writer} /></label>
            <button disabled={!writer || s.lookup === 'pending' || s.lookup === 'failed'}>{strings.addNote}</button>
          </form>
        </section>
      {/if}
    </li>
  {/each}
</ul>
