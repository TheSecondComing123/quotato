<script lang="ts">
import { badge } from '@quotato/core/file/badge';
import { backUp } from '#lib/backup.ts';
import { type ProjectSession, readBackup } from '#lib/storage/project.svelte.ts';
import { quota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';

let { session }: { session: ProjectSession } = $props();
let persisted: boolean | undefined = $state();
let now = $state(Date.now());
let busy = $state(false);
let message = $state('');

$effect(() => {
  navigator.storage?.persisted?.().then((p) => (persisted = p));
  // A backup goes stale after 24 h even on an idle page.
  const tick = setInterval(() => (now = Date.now()), 60_000);
  const focus = () => (now = Date.now());
  addEventListener('focus', focus);
  return () => {
    clearInterval(tick);
    removeEventListener('focus', focus);
  };
});

// Re-read after every edit, every minute and every backup.
const backup = $derived.by(() => {
  session.version;
  now;
  busy;
  return readBackup(session.projectId);
});
const level = $derived(badge({ persisted, quotaError: quota.exceeded, backup, now }));

async function run() {
  busy = true;
  message = '';
  const r = await backUp(session);
  busy = false;
  now = Date.now();
  if (!r.ok) message = strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '');
  else if (r.value.missing) message = strings.filesLeftOut(r.value.missing);
}
</script>

<p data-badge={level} role="status">
  {level === 'backed-up' && backup
    ? strings.badge['backed-up'](new Date(backup.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
    : strings.badge[level]}
  <button onclick={run} disabled={busy}>{busy ? strings.backingUp : strings.backUp}</button>
</p>
{#if message}<p role="alert">{message}</p>{/if}
