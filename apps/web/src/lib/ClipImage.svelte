<script lang="ts">
import { getBytes } from '#lib/storage/files.ts';
import { strings } from '#lib/strings.ts';

// A scan clip's picture (V9), read from this browser's files and shown through a blob URL, which the app's policy
// allows for images. The bytes passed the PNG check on the way in.
let { projectId, sha, alt }: { projectId: string; sha: string; alt: string } = $props();
let url = $state<string>();
let missing = $state(false);

$effect(() => {
  let made: string | undefined;
  let stale = false;
  missing = false;
  getBytes(projectId, sha).then((bytes) => {
    if (stale) return;
    if (!bytes) {
      missing = true;
      return;
    }
    made = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    url = made;
  });
  return () => {
    stale = true;
    if (made) URL.revokeObjectURL(made);
    url = undefined;
  };
});
</script>

{#if url}
  <img src={url} {alt} draggable="false" />
{:else if missing}
  <p>{strings.clipMissing}</p>
{/if}

<style>
  img { display: block; max-width: 100%; max-height: 160px; justify-self: start; background: var(--paper); border-radius: var(--radius-xs); box-shadow: var(--ring); }
  p { margin: 0; font: var(--text-caption); color: var(--ink-2); }
</style>
