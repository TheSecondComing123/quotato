<script lang="ts">
import { goto } from '$app/navigation';
import { backing } from './BackupBadge.svelte';
import { commitMerge, fileName, type Prepared, prepareMerge, restore } from './backup.ts';
import { handoff } from './handoff.svelte.ts';
import { type ProjectSession, readSummary } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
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
<div class="body">
  {#if message}<p class="q-hint" role={step === 'done' ? 'status' : 'alert'}>{message}</p>{/if}
  {#if step === 'choose' && pending}
    <p>{strings.backupHere(pending.incoming.manifest.title)}</p>
    {#if session.mode !== 'writer'}
      <p class="q-caption">{session.mode === 'reader' ? strings.mergeElsewhere : strings.mergeUnreadable}</p>
    {/if}
    <div class="actions">
      <Button variant="primary" onclick={check} disabled={session.mode !== 'writer'}>{strings.mergeInto}</Button>
      <Button onclick={copy}>{strings.openAsCopy}</Button>
    </div>
  {:else if step === 'checking'}
    <p role="status">{strings.checkingMerge}</p>
  {:else if step === 'preview' && prepared}
    {@const { adds, removes, edited, same } = prepared.preview}
    {#if same}
      <p>{strings.mergeSame}</p>
      <div class="actions"><Button onclick={() => (open = false)}>{strings.close}</Button></div>
    {:else}
      {#each [[strings.mergeAdds, adds], [strings.mergeRemoves, removes]] as const as [label, c]}
        {#if c.sources.length || c.notes || c.questions.length || c.files.length}
          <section aria-label={label}>
            <h3 class="q-label">{label}</h3>
            <ul>
              {#if c.sources.length}<li>{strings.mergeSources(c.sources.map((t) => t || strings.untitledSource))}</li>{/if}
              {#if c.notes}<li>{strings.mergeNotes(c.notes)}</li>{/if}
              {#if c.questions.length}<li>{strings.mergeQuestions(c.questions)}</li>{/if}
              {#if c.files.length}<li>{strings.mergeFiles(c.files)}</li>{/if}
            </ul>
          </section>
        {/if}
      {/each}
      {#if edited}<p>{strings.mergeEdits(edited)}</p>{/if}
      <p class="q-caption">{strings.mergeSafety(fileName(`${session.title} before merge`, 'quotato'))}</p>
      <div class="actions">
        <Button variant="primary" onclick={merge}>{strings.merge}</Button>
        <Button onclick={() => (open = false)}>{strings.cancel}</Button>
      </div>
    {/if}
  {:else if step === 'done'}
    <div class="actions"><Button onclick={() => (open = false)}>{strings.close}</Button></div>
  {/if}
</div>
</Sheet>

<style>
  .body { display: grid; gap: var(--space-4); }
  .actions { display: flex; justify-content: end; gap: var(--space-2); }
  ul { margin: 0; padding-left: var(--space-4); }
  p { margin: 0; }
</style>
