<script lang="ts">
import { uuidv7 } from '@quotato/core/model/id';
import type { ID, StyleId } from '@quotato/core/model/types';
import { listSources, readProject, setProjectStyle } from '@quotato/core/model/ydoc';
import { type Locator, MODES, type Mode, type Rendered, render, setItems } from '#lib/cite.ts';
import { copyCitation } from '#lib/copy.ts';
import { type PasteResult, paste, retryPending } from '#lib/quickcite.svelte.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import { ProjectSession } from '#lib/storage/project.svelte.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';

// Throwaway PoC screen (PRD: UI is rebuilt in v1).
watchQuota();

// D11: Quick cite writes to one auto-created project.
const KEY = 'quotato:quick-cite';
const projectId = localStorage.getItem(KEY) ?? uuidv7();
localStorage.setItem(KEY, projectId);
const session = new ProjectSession(projectId, strings.quickCite);

let input = $state('');
let last: PasteResult | undefined = $state();
let rendered: Record<ID, Partial<Record<Mode, Rendered>>> = $state({});
let pages: Record<ID, string> = $state({});
let short: Record<ID, boolean> = $state({}); // Chicago: Full the first time a source is copied
let copiedKey = $state('');

$effect(() => {
  session.open().then(() => retryPending(session));
  const online = () => retryPending(session);
  addEventListener('online', online);
  Object.assign(window, { quotato: { session } });
  return () => {
    removeEventListener('online', online);
    session.close();
  };
});

const style: StyleId = $derived(
  session.version >= 0 && session.mode !== 'loading' ? readProject(session.doc).style : 'mla-9',
);
const sources = $derived(session.version >= 0 ? listSources(session.doc) : []);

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

function copy(id: ID, mode: Mode) {
  const page = pages[id]?.trim();
  const locator: Locator | undefined =
    page && mode !== 'entry' && mode !== 'bibliography' ? { label: 'page', value: page } : undefined;
  const bytes = copyCitation(render(style, id, mode, locator));
  bytes.then((b) => {
    Object.assign(window, { quotato: { session, lastCopy: b } });
    copiedKey = `${id}:${mode}`;
    if (mode === 'noteFull') short[id] = true;
  });
}

const label = (s: { ids: { doi?: string; isbn?: string[] } }) => s.ids.doi ?? s.ids.isbn?.[0] ?? '';
</script>

<main>
  {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}
  <h1>{strings.quickCite}</h1>

  {#if session.mode === 'reader'}
    <p role="status">{strings.otherTab} <button onclick={() => session.takeOver()}>{strings.useHere}</button></p>
  {/if}

  <form
    onsubmit={(e) => {
      e.preventDefault();
      submit(input);
    }}
  >
    <input aria-label={strings.pasteHere} placeholder={strings.pasteHere} bind:value={input} {onpaste} disabled={session.mode !== 'writer'} />
    <label>
      {strings.styleLabel}
      <select
        value={style}
        onchange={(e) => session.write((doc) => setProjectStyle(doc, e.currentTarget.value as StyleId))}
        disabled={session.mode !== 'writer'}
      >
        {#each Object.entries(strings.styleNames) as [id, name]}<option value={id}>{name}</option>{/each}
      </select>
    </label>
  </form>
  {#if last?.kind === 'none'}<p>{strings.notAnIdentifier}</p>{/if}
  {#if session.mode === 'writer'}<p aria-live="polite">{session.saving > 0 ? strings.saving : strings.saved}</p>{/if}

  <ul>
    {#each sources as s (s.id)}
      <li data-source={s.id} class:highlight={last?.kind === 'existing' && last.id === s.id}>
        {#if last?.kind === 'existing' && last.id === s.id}<strong>{strings.alreadyHere}</strong>{/if}
        {#if s.lookup === 'pending'}
          <p>{strings.lookingUp(label(s))}</p>
        {:else if s.lookup === 'failed'}
          <p>{strings.lookupFailed(label(s))} <button disabled>{strings.editManually}</button></p>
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
        {/if}
      </li>
    {/each}
  </ul>
</main>
