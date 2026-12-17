<script lang="ts">
import { readingText } from '@quotato/core/cite/note';
import { isFormKind } from '@quotato/core/model/forms';
import type { Note, Source, StyleId } from '@quotato/core/model/types';
import {
  filedUnder,
  readQuestion,
  removeBlobRef,
  setProjectStyle,
  setSourceFields,
  tombstone,
} from '@quotato/core/model/ydoc';
import { unescapeText } from '@quotato/core/sources/sanitize';
import { SvelteSet } from 'svelte/reactivity';
import { backupRoom, inLine } from '#lib/backup.ts';
import { MODES } from '#lib/cite.ts';
import Findings from '#lib/Findings.svelte';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import StaleCopies from '#lib/StaleCopies.svelte';
import type { sourceList } from '#lib/sources.svelte.ts';
import { attachBlob } from '#lib/storage/files.ts';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Finding from '#lib/ui/Finding.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Seg from '#lib/ui/Seg.svelte';
import { details, heading, kindOf, plain, who } from './sourceRow.ts';

// Source details beside the list (ui-plan.md, Sources): the citation, its fields and where each came from,
// files, notes and findings.
let {
  session,
  list,
  source,
  notes,
  note,
  onedit,
  onquote,
  onclose,
}: {
  session: ProjectSession;
  list: ReturnType<typeof sourceList>;
  source: Source;
  notes: Note[];
  note?: string | undefined;
  onedit: () => void;
  onquote: () => void;
  onclose: () => void;
} = $props();

let page = $state('');
let noRoom = $state('');
// A long title shows three lines, and the rest on "Show more".
let titleEl: HTMLElement | undefined = $state();
let clipped = $state(false);
let fullTitle = $state(false);
// A long quote shows four lines until asked for.
const fullQuotes = new SvelteSet<string>();
const writer = $derived(session.mode === 'writer');
const done = $derived(source.lookup !== 'pending' && source.lookup !== 'failed');
// The citation and the first check land a moment after the panel opens. Until both have, the body keeps its
// place but stays hidden, so nothing moves under the pointer.
const ready = $derived(!done || (list.checkedOnce && source.id in list.rendered));
// Plan V3: an item names its collection, and a collection lists its items.
const parent = $derived(list.sources.find((s) => s.id === source.collectionId && s.csl.type === 'collection'));
const items = $derived(
  source.csl.type === 'collection' ? list.sources.filter((s) => s.collectionId === source.id) : [],
);
const findingsOf = (id: string) => list.findings.filter((f) => f.targetId === id);
const label = $derived(source.ids.doi ?? source.ids.isbn?.[0] ?? source.ids.url ?? '');
const readHref = (sha: string) => `/p/read/?id=${session.projectId}&source=${source.id}&file=${sha}`;

// Only the fields a student would check against the source; the rest stay in the edit form.
const fields = $derived(
  Object.keys(strings.fieldNames).flatMap((k) => {
    const value = show(source.csl[k]);
    return value
      ? [{ key: k, name: strings.fieldNames[k], value, from: strings.provenance[source.provenance[k] ?? ''] }]
      : [];
  }),
);

function show(v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v))
    return v
      .map(
        (p: { family?: string; given?: string; literal?: string }) =>
          p.literal ?? [p.family, p.given].filter(Boolean).join(', '),
      )
      .map(plain)
      .join('; ');
  if (typeof v === 'object' && 'date-parts' in v) {
    const [y, m, d] = (v as { 'date-parts': number[][] })['date-parts'][0] ?? [];
    return [d, m && strings.months[m - 1], y].filter(Boolean).join(' ');
  }
  return plain(String(v));
}

$effect(() => {
  void heading(source);
  if (titleEl && !fullTitle) clipped = titleEl.scrollHeight > titleEl.clientHeight + 1;
});
const file = $derived(Object.values(source.blobs)[0]);
const SHOWN = 3;
let allNotes = $state(false);

const byQuestion = $derived.by(() => {
  const counts = new Map<number | undefined, number>();
  for (const n of notes) {
    const filed = filedUnder(session.doc, n);
    if (filed.length === 0) counts.set(undefined, (counts.get(undefined) ?? 0) + 1);
    for (const id of filed) {
      const colour = readQuestion(session.doc, id)?.colour;
      counts.set(colour, (counts.get(colour) ?? 0) + 1);
    }
  }
  return [...counts].sort(([a], [b]) => (a ?? 99) - (b ?? 99));
});
</script>

<aside class={['q-details', !ready && 'loading']} aria-label={strings.details} data-source={source.id}>
  <header class="q-details__head">
    <div class="q-details__kind">
      <Icon name={kindOf(source).icon} />{kindOf(source).label}
      <Button size="sm" icon="x" label={strings.closeDetails} onclick={onclose} />
    </div>
    <h2 class={['q-details__title', !fullTitle && 'is-clamped']} bind:this={titleEl}>{heading(source)}</h2>
    {#if clipped || fullTitle}
      <Button size="sm" variant="ghost" flush onclick={() => (fullTitle = !fullTitle)}>{fullTitle ? strings.showLessText : strings.showMoreText}</Button>
    {/if}
    <p class="q-row__meta">{[who(source), details(source, 'kind')].filter(Boolean).join(', ')}</p>
    {#if parent}<p class="q-row__meta">{strings.inCollection(heading(parent))}</p>{/if}
    {#if items.length}<p class="q-row__meta">{strings.collectionItems(items.map(heading))}</p>{/if}
    {#if note}<p class="q-details__note" role="status">{note}</p>{/if}
    <div class="q-details__actions">
      {#if file}
        <a class="q-btn q-btn--primary" href={readHref(file.sha256)}><Icon name="highlighter" />{strings.read}</a>
      {/if}
      <Button icon="quotes" disabled={!writer || !done} onclick={onquote}>{strings.addQuote}</Button>
    </div>
  </header>

  {#if done}<Findings {session} findings={findingsOf(source.id)} checking={list.checking} />{/if}

  {#if source.lookup === 'pending'}
    <p class="q-status q-status--busy"><Icon name="magnifying-glass" />{strings.lookingUp(label)}</p>
  {:else if source.lookup === 'failed'}
    <Finding title={strings.notFound} why={strings.notFoundWhy(label)}>
      {#snippet actions()}<Button size="sm" disabled={!writer} onclick={onedit}>{strings.fillByHand}</Button>{/snippet}
    </Finding>
  {:else}
    <section class="q-details__section">
      <div class="head">
        <h3>{strings.citeIt}</h3>
        <Seg
          label={strings.styleLabel}
          disabled={!writer}
          options={Object.entries(strings.styleNames).map(([value, label]) => ({ value: value as StyleId, label }))}
          bind:value={() => list.style, (v) => session.write((doc) => setProjectStyle(doc, v))}
        />
      </div>
      {#each MODES[list.style] as mode}
        {#if mode !== (list.isShort(source.id) ? 'noteFull' : 'noteShort')}
          <div class="q-cite-row" data-mode={mode}>
            <span class="q-cite-row__label">{mode === 'bibliography' && list.style === 'apa-7' ? strings.modeNames.reference : strings.modeNames[mode]}</span>
            <div class="q-cite">
              {#if list.rendered[source.id]?.[mode]}<SafeCitationHtml html={list.rendered[source.id]![mode]!.html} />{/if}
            </div>
            <Button size="sm" icon={list.copiedKey === `${source.id}:${mode}` ? 'check' : 'copy'} onclick={() => list.copy(source.id, mode, page.trim())}>
              {list.copiedKey === `${source.id}:${mode}` ? strings.copied : strings.copy}
            </Button>
          </div>
        {/if}
      {/each}
      <div class="locator">
        <label class="q-label" for="locator-{source.id}">{strings.locatorPage}</label>
        <div class="q-field"><input id="locator-{source.id}" inputmode="numeric" bind:value={page} /></div>
        {#if list.style === 'chicago-17-notes'}
          <label class="q-check">
            <input type="checkbox" bind:checked={() => list.isShort(source.id), (v) => list.setShort(source.id, v)} />{strings.modeNames.noteShort}
          </label>
        {/if}
      </div>
      <StaleCopies stale={list.stale[source.id] ?? []} recopy={list.recopy} />
    </section>

    <section class="q-details__section">
      <h3>{strings.details}</h3>
      <dl class="q-fields">
        {#each fields as f (f.key)}
          <dt>{f.name}</dt>
          <dd><span>{f.value}</span>{#if f.from}<span class="q-fields__from">{f.from}</span>{/if}</dd>
        {/each}
      </dl>
      <div class="head split">
        <Seg
          label={strings.role}
          disabled={!writer}
          options={[
            { value: 'primary', label: strings.roles.primary },
            { value: 'secondary', label: strings.roles.secondary },
          ]}
          bind:value={() => source.role ?? '', (v) => session.write((doc) => setSourceFields(doc, source.id, { role: v || undefined }))}
        />
        {#if isFormKind(source.csl.type)}
          <Button size="sm" variant="ghost" icon="pencil-simple" disabled={!writer} onclick={onedit}>{strings.editDetails}</Button>
        {/if}
      </div>
      {#if !isFormKind(source.csl.type)}<p class="q-details__hint">{strings.cantEditKind}</p>{/if}
    </section>
  {/if}

  <section class="q-details__section">
    <h3>{strings.files}</h3>
    <ul class="files">
      {#each Object.values(source.blobs) as b (b.sha256)}
        <li class="q-file">
          <Icon name="file-pdf" />
          <a class="q-file__name" href={readHref(b.sha256)}>{b.name}</a>
          <Button
            size="sm"
            icon="trash"
            label={strings.removeFile(b.name)}
            disabled={!writer}
            onclick={() => session.write((doc) => removeBlobRef(doc, source.id, b.sha256))}
          />
        </li>
      {:else}
        <li class="q-details__hint">{strings.noFile}</li>
      {/each}
    </ul>
    <label class={['q-btn q-btn--ghost q-btn--sm q-btn--flush q-upload', !writer && 'is-disabled']}>
      <Icon name="upload-simple" />{strings.attachPdf}
      <input
        type="file"
        accept="application/pdf"
        aria-label={strings.attachPdf}
        disabled={!writer}
        onchange={async (e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          noRoom = '';
          try {
            if (!file) return;
            await inLine(async () => {
              // The file's reference adds a little to the project data too.
              const { left } = await backupRoom(session);
              if (file.size + 4096 > left) noRoom = strings.noRoom(`${Math.max(0, left / 2 ** 20).toFixed(1)} MB`);
              else await attachBlob(session, source.id, file);
            });
          } finally {
            input.value = ''; // so picking the same file again after a refusal fires change
          }
        }}
      />
    </label>
    {#if noRoom}<p class="q-hint" role="alert">{noRoom}</p>{/if}
  </section>

  <section class="q-details__section">
    <div class="head">
      <h3>{strings.notes}</h3>
      {#each byQuestion as [colour, n] (colour ?? 0)}
        <Chip {colour}>{strings.chipCount(colour ? `Q${colour}` : strings.unsorted, n)}</Chip>
      {/each}
    </div>
    <ul class="notes">
      {#each allNotes ? notes : notes.slice(0, SHOWN) as n (n.id)}
        {@const long = (n.evidence?.quote.length ?? 0) > 200}
        <li class="q-mini-note" data-note={n.id}>
          {#if n.evidence}<q class={['q-mini-note__quote', long && !fullQuotes.has(n.id) && 'is-clamped']}>{readingText(n.evidence.quote)}</q>{/if}
          {#if long}
            <Button size="sm" variant="ghost" flush onclick={() => (fullQuotes.has(n.id) ? fullQuotes.delete(n.id) : fullQuotes.add(n.id))}>
              {fullQuotes.has(n.id) ? strings.showLessText : strings.showMoreText}
            </Button>
          {/if}
          {#if n.thinking?.text}<p class="q-mini-note__thought">{n.thinking.text}</p>{/if}
          <div class="q-mini-note__meta">
            {#if n.evidence?.locator}<span>{strings.page} {n.evidence.locator.value}</span>{/if}
            {#if n.speaker}<span>{strings.saidByName(unescapeText(n.speaker.name))}</span>{/if}
            <Button
              size="sm"
              variant="ghost"
              disabled={!done}
              onclick={() => list.copyNote(source.id, n.id, n.evidence?.quote ?? '')}
            >
              {list.copiedKey === `note:${n.id}` ? strings.copied : strings.copyNote}
            </Button>
            <Button size="sm" variant="ghost" disabled={!writer} onclick={() => session.write((doc) => tombstone(doc, 'note', n.id))}>
              {strings.deleteNote}
            </Button>
          </div>
          <Findings {session} findings={findingsOf(n.id)} checking={list.checking} />
        </li>
      {:else}
        <li class="q-details__hint">{strings.noNotes}</li>
      {/each}
    </ul>
    {#if notes.length > SHOWN}
      <div class="q-details__actions">
        <Button size="sm" variant="ghost" flush onclick={() => (allNotes = !allNotes)}>{allNotes ? strings.showFewerNotes : strings.showAllNotes(notes.length)}</Button>
        <a class="q-btn q-btn--ghost q-btn--sm" href="/p/notes/?id={session.projectId}&by=source&source={source.id}">{strings.openInNotes}</a>
      </div>
    {/if}
  </section>
</aside>

<style>
  .head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  .head h3 { flex: 1; }
  .split { justify-content: space-between; }
  .locator { display: grid; grid-template-columns: 120px auto; justify-content: start; gap: var(--space-1) var(--space-3); align-items: center; }
  .locator label:first-child { grid-column: 1 / -1; }
  .loading > :not(.q-details__head) { visibility: hidden; }
  .files, .notes { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
</style>
