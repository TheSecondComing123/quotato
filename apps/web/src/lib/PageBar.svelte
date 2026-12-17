<script lang="ts">
import type { Snippet } from 'svelte';
import { useSession } from './session.ts';

// The top of every project screen: the project, the screen, and the screen's own actions on the right.
// Home leaves out `title`: the project is the screen. `screen` is the level above `title` when the screen has a zoom
// (Notes, then one question): its link goes back up.
let {
  title,
  screen,
  children,
}: { title?: string; screen?: { label: string; href: string } | undefined; children?: Snippet } = $props();
const session = useSession();
</script>

<header class="q-topbar">
  <div class="q-topbar__crumbs">
    {#if title !== undefined}
      <a href={`/p/?id=${session.projectId}`}>{session.title}</a>
      <span class="q-topbar__sep" aria-hidden="true">/</span>
      {#if screen}
        <a href={screen.href}>{screen.label}</a>
        <span class="q-topbar__sep" aria-hidden="true">/</span>
      {/if}
    {/if}
    <h1 class="q-topbar__title">{title ?? session.title}</h1>
  </div>
  {@render children?.()}
</header>
