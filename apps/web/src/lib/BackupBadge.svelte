<script module lang="ts">
import { type Badge, badge } from '@quotato/core/file/badge';
import { backUp } from '#lib/backup.ts';
import { evictable, type ProjectSession, readBackup, storage } from '#lib/storage/project.svelte.ts';
import { quota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import type { IconName } from '#lib/ui/icons.ts';

// One backup at a time, asked for here or from Home's Next up; its outcome shows under the badge. `failed`: the
// last one didn't pass its check, so the next is a Try again.
export const backing = $state({ busy: false, message: '', failed: false });
// A backup goes stale after 24 h even on an idle page; the badge keeps this current, Home reads it too.
export const clock = $state({ now: Date.now() });

export async function backUpNow(session: ProjectSession) {
  backing.busy = true;
  backing.message = '';
  const r = await backUp(session).finally(() => (backing.busy = false));
  backing.failed = !r.ok && r.error.code !== 'F003';
  if (!r.ok && r.error.code === 'F003') backing.message = strings.overCap(r.error.detail ?? '');
  else if (!r.ok) backing.message = strings.backupCheckFailed(r.error.code);
  else if (r.value.missing) backing.message = strings.filesLeftOut(r.value.missing);
}

// R14 for one project, here and on Start.
export const levelOf = (projectId: string, now: number) =>
  badge({
    persisted: storage.persisted,
    quotaError: quota.exceeded,
    backup: readBackup(projectId),
    now,
    evictable: evictable(),
  });
export const badgeIcon = (l: Badge): IconName =>
  l === 'backed-up' ? 'check-circle' : l === 'at-risk' ? 'warning' : 'hard-drives';
export const badgeWords = (l: Badge, projectId: string) => {
  const at = readBackup(projectId)?.at;
  return l === 'backed-up' && at
    ? strings.badge['backed-up'](new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' }))
    : strings.badge[l === 'backed-up' ? 'device-only' : l];
};
</script>

<script lang="ts">
import { openBackup } from '#lib/backup.ts';
import { readPersisted, readSummary } from '#lib/storage/project.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Popover from '#lib/ui/Popover.svelte';
import { hold } from '#lib/update.svelte.ts';
import { goto } from '$app/navigation';

let { session }: { session: ProjectSession } = $props();
$effect(() => {
  readPersisted();
  clock.now = Date.now();
  const tick = setInterval(() => (clock.now = Date.now()), 60_000);
  const focus = () => (clock.now = Date.now());
  addEventListener('focus', focus);
  return () => {
    clearInterval(tick);
    removeEventListener('focus', focus);
  };
});

// Re-read after every edit, every minute and every backup.
const level = $derived.by(() => {
  session.version;
  backing.busy;
  return levelOf(session.projectId, clock.now);
});
const why = $derived.by(() => {
  backing.busy;
  const at = readBackup(session.projectId)?.at;
  if (level === 'backed-up' && at)
    return strings.badgeWhy['backed-up'](new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
  if (level !== 'at-risk') return strings.badgeWhy['device-only'];
  return quota.exceeded ? strings.badgeWhy.quota : evictable() ? strings.badgeWhy.safari : strings.badgeWhy['at-risk'];
});

// Open a backup from inside a project: a backup of this one opens as a copy (R13), and the app goes to what opened.
let picker: HTMLInputElement | undefined = $state();
let opening = $state(false);
async function open(e: Event & { currentTarget: HTMLInputElement }) {
  const file = e.currentTarget.files?.[0];
  e.currentTarget.value = '';
  if (!file) return;
  opening = true;
  const r = await hold(openBackup(file)).finally(() => (opening = false));
  if (!r.ok) {
    backing.message = strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '');
    return;
  }
  const { title } = await readSummary(r.value.projectId);
  await goto(`/p/?id=${r.value.projectId}`);
  backing.message = r.value.copy ? strings.openedAsCopy(title) : strings.restored(title);
  if (r.value.missing) backing.message += ` ${strings.filesMissing(r.value.missing)}`;
}
</script>

<Popover label={strings.backupStatus} side="top">
  {#snippet trigger(props)}
    <button {...props} class="q-backup" data-badge={level}>
      <Icon name={badgeIcon(level)} />
      <span class="q-backup__text">{badgeWords(level, session.projectId)}</span>
    </button>
  {/snippet}
  <p class="q-backup__why">{why}</p>
  <div class="q-backup__actions">
    <Button variant="primary" size="sm" disabled={backing.busy} onclick={() => backUpNow(session)}>
      {backing.busy ? strings.checkingBackup : backing.failed ? strings.tryAgain : strings.backUpNow}
    </Button>
    <Button variant="ghost" size="sm" icon="upload-simple" disabled={opening} onclick={() => picker?.click()}>
      {opening ? strings.opening : strings.openBackup}
    </Button>
    <!-- No accept filter, as on Start: Safari renames a second download to "x.quotato-2". -->
    <input type="file" hidden bind:this={picker} onchange={open} />
  </div>
</Popover>
{#if backing.message}<p role="alert">{backing.message}</p>{/if}
