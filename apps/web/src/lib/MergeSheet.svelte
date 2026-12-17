<script lang="ts">
import { goto } from '$app/navigation';
import { commitMerge, fileName, type Prepared, prepareMerge, restore } from './backup.ts';
import { handoff } from './handoff.svelte.ts';
import { backing } from './StorageBadge.svelte';
import { fold } from './scale.ts';
import { type ProjectSession, readSummary } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import Group from './ui/Group.svelte';
import More from './ui/More.svelte';
import Sheet from './ui/Sheet.svelte';
import { hold } from './update.svelte.ts';

// R13 / plan V8 step 7: a backup of this project, handed over by Open a backup, merges here in the writer tab or
// opens as a copy. A tab that only reads the project can still open it as a copy.
let { session }: { session: ProjectSession } = $props();
const pending = $derived(handoff.merge?.projectId === session.projectId ? handoff.merge : undefined);
let open = $state(false);
let shown = false;
let step = $state<'choose' | 'checking' | 'preview' | 'done'>('choose');
// The preview belongs to one handed-over backup: a check that finishes after another arrives is dropped.
let prepared = $state.raw<Prepared & { for: typeof pending }>();
let message = $state('');

$effect(() => {
  if (pending && session.mode !== 'loading') {
    step = 'choose';
    message = '';
    prepared = undefined;
    open = shown = true;
  }
});
$effect(() => {
  if (!open && shown) {
    shown = false;
    handoff.merge = undefined;
  }
});

// What a merge adds or removes: the names of sources, questions and files as lists that fold past a screenful, and
// notes and edits as counts.
type Changes = { sources: string[]; notes: number; questions: string[]; files: string[] };
const kinds = (c: Changes) => [
  { key: 'sources', label: strings.sources, names: c.sources.map((t) => t || strings.untitledSource) },
  { key: 'questions', label: strings.questions, names: c.questions },
  { key: 'files', label: strings.files, names: c.files },
];
let opened = $state<Record<string, number>>({});
let folded = $state<Record<string, boolean>>({});

const failed = (code: string) => strings.backupFailed(code, strings.backupErrors[code] ?? '');

async function check() {
  const mine = pending;
  if (!mine) return;
  step = 'checking';
  const r = await hold(prepareMerge(session, mine.incoming));
  if (handoff.merge !== mine) return;
  if (!r.ok) {
    message = failed(r.error.code);
    step = 'choose';
    return;
  }
  prepared = { ...r.value, for: mine };
  step = 'preview';
}

async function merge() {
  const mine = prepared?.for;
  if (!prepared || !mine || mine !== pending) return;
  step = 'checking';
  const r = await hold(commitMerge(session, mine.incoming, prepared));
  if (handoff.merge !== mine) return;
  if (r.ok) {
    message = strings.merged(r.value);
    step = 'done';
  } else if (r.error.code === 'F016') {
    await check();
    message = strings.mergeChanged;
  } else {
    message = failed(r.error.code);
    step = 'preview';
  }
}

// After each wait, only the sheet's own backup acts on it: one closed meanwhile leaves its copy in the project list.
async function copy() {
  const mine = pending;
  if (!mine) return;
  step = 'checking';
  const r = await hold(restore(mine.incoming, true));
  if (handoff.merge !== mine) return;
  if (!r.ok) {
    message = failed(r.error.code);
    step = 'choose';
    return;
  }
  const { title } = await readSummary(r.value.projectId);
  if (handoff.merge !== mine) return;
  open = false;
  backing.project = r.value.projectId;
  backing.failed = false;
  await goto(`/p/?id=${r.value.projectId}`);
  backing.message = strings.restored(title);
  if (r.value.missing) backing.message += ` ${strings.filesMissing(r.value.missing)}`;
}
</script>

<Sheet bind:open title={strings.backupOf}>
<div class="q-form">
  {#if message}<p class="q-hint" role={step === 'done' ? 'status' : 'alert'}>{message}</p>{/if}
  {#if step === 'choose' && pending}
    <p>{strings.backupHere(pending.incoming.manifest.title)}</p>
    {#if session.mode !== 'writer'}
      <p class="q-caption">{session.mode === 'reader' ? strings.mergeElsewhere : strings.mergeUnreadable}</p>
    {/if}
    <div class="q-form__actions">
      <Button onclick={copy}>{strings.openAsCopy}</Button>
      <Button variant="primary" onclick={check} disabled={session.mode !== 'writer'}>{strings.mergeInto}</Button>
    </div>
  {:else if step === 'checking'}
    <p role="status">{strings.checkingMerge}</p>
  {:else if step === 'preview' && prepared}
    {@const { adds, removes, edited, same } = prepared.preview}
    {#if same}
      <p>{strings.mergeSame}</p>
      <div class="q-form__actions"><Button onclick={() => (open = false)}>{strings.close}</Button></div>
    {:else}
      {#each [[strings.mergeAdds, adds], [strings.mergeRemoves, removes]] as const as [label, c]}
        {#if c.sources.length || c.notes || c.questions.length || c.files.length}
          <section aria-label={label} class="changes">
            <h3 class="q-label">{label}</h3>
            {#each kinds(c) as k (k.key)}
              {#if k.names.length}
                {@const id = `${label}-${k.key}`}
                {@const shown = fold(k.names.length, opened[id] ?? 0).shown}
                <Group level={4} label={k.label} count={k.names.length} open={!folded[id]} ontoggle={(o) => (folded[id] = !o)}>
                  <ul>
                    {#each k.names.slice(0, shown) as name, i (i)}<li>{name}</li>{/each}
                  </ul>
                  {#if shown < k.names.length}<More left={k.names.length - shown} onmore={() => (opened[id] = (opened[id] ?? 0) + 1)} />{/if}
                </Group>
              {/if}
            {/each}
            {#if c.notes}<ul><li>{strings.mergeNotes(c.notes)}</li></ul>{/if}
          </section>
        {/if}
      {/each}
      {#if edited}<p>{strings.mergeEdits(edited)}</p>{/if}
      <p class="q-caption">{strings.mergeSafety(fileName(`${session.title} before merge`, 'quotato'))}</p>
      <div class="q-form__actions">
        <Button variant="ghost" onclick={() => (open = false)}>{strings.cancel}</Button>
        <Button variant="primary" onclick={merge}>{strings.merge}</Button>
      </div>
    {/if}
  {:else if step === 'done'}
    <div class="q-form__actions"><Button onclick={() => (open = false)}>{strings.close}</Button></div>
  {/if}
</div>
</Sheet>

<style>
  ul { margin: 0; padding-left: var(--space-4); }
  .changes { display: grid; gap: var(--space-2); }
  p { margin: 0; }
</style>
