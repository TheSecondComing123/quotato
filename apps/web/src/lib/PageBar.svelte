<script lang="ts">
import type { Snippet } from 'svelte';
import { useSession } from './session.ts';

// The top of every project screen: the project, the screen, and the screen's own actions on the right.
// Home leaves out `title`: the project is the screen.
let { title, children }: { title?: string; children?: Snippet } = $props();
const session = useSession();
</script>

<header class="q-topbar">
  <div class="q-topbar__crumbs">
    {#if title !== undefined}
      <a href={`/p/?id=${session.projectId}`}>{session.title}</a>
      <span class="q-topbar__sep" aria-hidden="true">/</span>
    {/if}
    <h1 class="q-topbar__title">{title ?? session.title}</h1>
  </div>
  {@render children?.()}
</header>
