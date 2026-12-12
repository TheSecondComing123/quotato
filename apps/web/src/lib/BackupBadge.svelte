<script module lang="ts">
import { backUp } from '#lib/backup.ts';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';

// One backup at a time, asked for here or from Home's Next up; its outcome shows under the badge.
export const backing = $state({ busy: false, message: '' });
// A backup goes stale after 24 h even on an idle page; the badge keeps this current, Home reads it too.
export const clock = $state({ now: Date.now() });

export async function backUpNow(session: ProjectSession) {
  backing.busy = true;
  backing.message = '';
  const r = await backUp(session).finally(() => (backing.busy = false));
  if (!r.ok && r.error.code === 'F003') backing.message = strings.overCap(r.error.detail ?? '');
  else if (!r.ok) backing.message = strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '');
  else if (r.value.missing) backing.message = strings.filesLeftOut(r.value.missing);
}
</script>

<script lang="ts">
import { badge } from '@quotato/core/file/badge';
import { readBackup, readPersisted, storage } from '#lib/storage/project.svelte.ts';
import { quota } from '#lib/storage/quota.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';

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
const backup = $derived.by(() => {
  session.version;
  clock.now;
  backing.busy;
  return readBackup(session.projectId);
});
const level = $derived(badge({ persisted: storage.persisted, quotaError: quota.exceeded, backup, now: clock.now }));
</script>

<div class="q-backup" data-badge={level} role="status">
  <Icon name={level === 'backed-up' ? 'check-circle' : level === 'at-risk' ? 'warning' : 'hard-drives'} />
  <p class="q-backup__text">
    {level === 'backed-up' && backup
      ? strings.badge['backed-up'](new Date(backup.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
      : strings.badge[level]}
  </p>
  <Button size="sm" onclick={() => backUpNow(session)} disabled={backing.busy}>{backing.busy ? strings.backingUp : strings.backUp}</Button>
</div>
{#if backing.message}<p role="alert">{backing.message}</p>{/if}
