<script lang="ts">
import { emptyForm, type FormFields, isFormKind, saveForm, sourceToForm } from '@quotato/core/model/forms';
import type { ID, Source, StyleId } from '@quotato/core/model/types';
import { setProjectStyle } from '@quotato/core/model/ydoc';
import { MODES } from '#lib/cite.ts';
import Findings from '#lib/Findings.svelte';
import { type PasteResult, paste } from '#lib/quickcite.svelte.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import SourceForm from '#lib/SourceForm.svelte';
import { heading } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';

// Quick cite's source list. Throwaway PoC markup: V1 rebuilds Quick cite (ui-plan.md, Build order 4).
let { session }: { session: ProjectSession } = $props();

const list = sourceList(() => session);
let input = $state('');
let last: PasteResult | undefined = $state();
let pages: Record<ID, string> = $state({});
let editing: { id?: ID; form: FormFields } | undefined = $state();

const writer = $derived(session.mode === 'writer');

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

function save(f: FormFields) {
  const id = editing?.id;
  const opened = editing?.form;
  session.write((doc) => saveForm(doc, f, id, opened));
  editing = undefined;
}

const label = (s: Source) => s.ids.doi ?? s.ids.isbn?.[0] ?? '';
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
      value={list.style}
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
  <SourceForm initial={editing.form} disabled={!writer} onsave={save} oncancel={() => (editing = undefined)} />
{/if}
{#if list.sources.length === 0}<p>{strings.noSources}</p>{/if}

<ul>
  {#each list.sources as s (s.id)}
    <li data-source={s.id} class:highlight={last?.kind === 'existing' && last.id === s.id}>
      {#if last?.kind === 'existing' && last.id === s.id}<strong>{strings.alreadyHere}</strong>{/if}
      <h3>{heading(s)}</h3>
      {#if editing?.id === s.id}
        <SourceForm initial={editing.form} disabled={!writer} onsave={save} oncancel={() => (editing = undefined)} />
      {:else if s.lookup === 'pending'}
        <p>{strings.lookingUp(label(s))}</p>
      {:else if s.lookup === 'failed'}
        <p>
          {strings.lookupFailed(label(s))}
          <button disabled={!writer} onclick={() => (editing = { id: s.id, form: sourceToForm(s) })}>{strings.editManually}</button>
        </p>
      {:else}
        {#each MODES[list.style] as mode}
          {#if mode !== (list.short[s.id] ? 'noteFull' : 'noteShort')}
            <div data-mode={mode}>
              <span>{strings.modeNames[mode]}:</span>
              {#if list.rendered[s.id]?.[mode]}<SafeCitationHtml html={list.rendered[s.id]![mode]!.html} />{/if}
              <button onclick={() => list.copy(s.id, mode, pages[s.id]?.trim())}>
                {list.copiedKey === `${s.id}:${mode}` ? strings.copied : strings.copy}
              </button>
            </div>
          {/if}
        {/each}
        {#if list.style === 'chicago-17-notes'}
          <label><input type="checkbox" bind:checked={list.short[s.id]} /> {strings.modeNames.noteShort}</label>
        {/if}
        <label>{strings.page} <input size="6" bind:value={pages[s.id]} /></label>
        {#if isFormKind(s.csl.type)}
          <button disabled={!writer} onclick={() => (editing = { id: s.id, form: sourceToForm(s) })}>{strings.edit}</button>
        {/if}
        <Findings {session} findings={list.findings.filter((f) => f.targetId === s.id)} />
      {/if}
    </li>
  {/each}
</ul>
