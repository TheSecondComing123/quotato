<script module lang="ts">
import { type Badge, badge } from '@quotato/core/file/badge';
import { backUp } from '#lib/backup.ts';
import { folder, folderState } from '#lib/folder.svelte.ts';
import { evictable, type ProjectSession } from '#lib/storage/project.svelte.ts';
import { quota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import type { IconName } from '#lib/ui/icons.ts';

// One download at a time, asked for from the project menu (Download a copy); its outcome shows under the badge of
// `project`, the project it was for. `failed`: the last one didn't pass its check.
export const backing = $state({ busy: false, message: '', failed: false, project: '' });

export async function downloadCopy(session: ProjectSession) {
  backing.busy = true;
  backing.message = '';
  backing.project = session.projectId;
  const r = await backUp(session).finally(() => (backing.busy = false));
  backing.failed = !r.ok && r.error.code !== 'F003';
  if (!r.ok && r.error.code === 'F003') backing.message = strings.overCap(r.error.detail ?? '');
  else if (!r.ok) backing.message = strings.backupCheckFailed(r.error.code);
  else if (r.value.missing) backing.message = strings.filesLeftOut(r.value.missing);
}

// Decision 0018, for one project, here and on Start.
export const levelOf = (projectId: string) =>
  badge({ folder: folderState(projectId), quotaError: quota.exceeded, evictable: evictable() });
export const badgeIcon = (l: Badge): IconName =>
  l === 'folder' ? 'check-circle' : l === 'folder-due' ? 'folder-open' : l === 'browser' ? 'hard-drives' : 'warning';
export const badgeTone = (l: Badge) =>
  l === 'folder' ? 'verified' : l === 'folder-failed' || l === 'at-risk' ? 'caution' : undefined;
</script>

<script lang="ts">
import { openBackup } from '#lib/backup.ts';
import { canUseFolder, connectFolder, reconnect, retryFolder, save } from '#lib/folder.svelte.ts';
import { readSummary } from '#lib/storage/project.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Popover from '#lib/ui/Popover.svelte';
import { hold } from '#lib/update.svelte.ts';
import { goto } from '$app/navigation';

let { session }: { session: ProjectSession } = $props();

const level = $derived.by(() => {
  save.state;
  folder.state;
  return levelOf(session.projectId);
});
const saving = $derived(save.projectId === session.projectId && save.state === 'saving');
// Work still being stored in this browser (a PDF), not each keystroke's write, outranks "saved" here, but never a warning.
const words = $derived(
  level === 'folder-due' && saving
    ? strings.storage.saving
    : (level === 'folder' || level === 'browser') && session.storing > 0
      ? strings.saving
      : strings.storage[level],
);
const why = $derived(
  level === 'folder'
    ? strings.storageWhy.folder(folder.name)
    : level === 'folder-due'
      ? folder.state === 'reconnect'
        ? strings.storageWhy.reconnect(folder.name)
        : strings.storageWhy.due(folder.name)
      : level === 'folder-failed'
        ? strings.storageWhy.failed(folder.name, save.why)
        : level === 'at-risk'
          ? quota.exceeded
            ? strings.storageWhy.quota
            : strings.storageWhy.safari
          : canUseFolder()
            ? strings.storageWhy.browserFolder
            : strings.storageWhy.browser,
);

// Open a backup from inside a project: a backup of a project that is here goes to its merge sheet (R13); any other
// restores, and the app goes to what opened.
let picker: HTMLInputElement | undefined = $state();
let opening = $state(false);
async function open(e: Event & { currentTarget: HTMLInputElement }) {
  const picked = e.currentTarget.files?.[0];
  e.currentTarget.value = '';
  if (!picked) return;
  opening = true;
  const r = await hold(openBackup(picked)).finally(() => (opening = false));
  if (!r.ok) {
    backing.project = session.projectId;
    backing.failed = false; // a restore's outcome, not a download's
    backing.message = strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '');
    return;
  }
  if (r.value.merge) return goto(`/p/?id=${r.value.projectId}`);
  const { title } = await readSummary(r.value.projectId);
  backing.project = r.value.projectId;
  backing.failed = false;
  await goto(`/p/?id=${r.value.projectId}`);
  backing.message = strings.restored(title);
  if (r.value.missing) backing.message += ` ${strings.filesMissing(r.value.missing)}`;
}
</script>

<Popover label={strings.storageStatus} side="top">
  {#snippet trigger(props)}
    <button {...props} class="q-backup" data-badge={level}>
      <Icon name={badgeIcon(level)} />
      <span class="q-backup__text">{words}</span>
    </button>
  {/snippet}
  <p class="q-backup__why">{why}</p>
  <div class="q-backup__actions">
    {#if level === 'folder-due' && folder.state === 'reconnect'}
      <Button variant="primary" size="sm" onclick={reconnect}>{strings.reconnect}</Button>
    {:else if level === 'folder-failed'}
      <Button variant="primary" size="sm" onclick={retryFolder}>{strings.tryAgain}</Button>
    {:else if canUseFolder() && folder.state === 'none'}
      <Button variant="primary" size="sm" icon="folder-open" onclick={connectFolder}>{strings.connectFolder}</Button>
    {/if}
    <Button variant="ghost" size="sm" icon="upload-simple" disabled={opening} onclick={() => picker?.click()}>
      {opening ? strings.opening : strings.openBackup}
    </Button>
    <!-- No accept filter, as on Start: Safari renames a second download to "x.quotato-2". -->
    <input type="file" hidden bind:this={picker} onchange={open} />
  </div>
</Popover>
{#if backing.message && backing.project === session.projectId}<p role="alert">{backing.message}</p>{/if}
