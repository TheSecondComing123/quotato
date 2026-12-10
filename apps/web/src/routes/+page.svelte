<script lang="ts">
import { openBackup } from '#lib/backup.ts';
import { listProjects, newProject } from '#lib/projects.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { goto } from '$app/navigation';

// Start: projects, New project and Open a backup. Quick cite moves here in V1 (ui-plan.md, Build order 4).
watchQuota();
let projects: { id: string; title: string }[] | undefined = $state();
let title = $state('');
let opening = $state(false);
let picker: HTMLInputElement | undefined = $state();
let opened = $state<string[]>([]);

$effect(() => {
  listProjects().then((p) => (projects = p));
});

// R15: the way back for a wiped browser.
async function open(e: Event & { currentTarget: HTMLInputElement }) {
  const file = e.currentTarget.files?.[0];
  e.currentTarget.value = '';
  if (!file) return;
  opening = true;
  opened = [];
  const r = await openBackup(file);
  opening = false;
  if (!r.ok) {
    opened = [strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '')];
    return;
  }
  projects = await listProjects();
  const title = projects.find((p) => p.id === r.value.projectId)?.title ?? '';
  opened = [r.value.copy ? strings.openedAsCopy(title) : strings.restored(title)];
  if (r.value.missing) opened.push(strings.filesMissing(r.value.missing));
}

async function create(e: SubmitEvent) {
  e.preventDefault();
  goto(`/p/?id=${await newProject(title.trim() || strings.untitledProject)}`);
}
</script>

<main class="start">
  {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}
  <header class="brand">
    <span class="q-mark" aria-hidden="true">Q</span>
    <h1 class="title">{strings.appName}</h1>
  </header>

  <div class="q-card panel">
  <form class="new" onsubmit={create}>
    <Field label={strings.projectTitle} hideLabel placeholder={strings.projectTitle} bind:value={title} />
    <Button variant="primary" type="submit">{strings.newProject}</Button>
    <!-- R15: always shown, so a wiped browser has a way back. -->
    <Button disabled={opening} onclick={() => picker?.click()}>{opening ? strings.opening : strings.openBackup}</Button>
    <!-- No accept filter: Safari saves a second download of the same name as "x.quotato-2", which
         it would grey out. The importer checks every file. -->
    <input type="file" hidden bind:this={picker} onchange={open} />
  </form>
  {#each opened as line}<p role="status">{line}</p>{/each}

  <section class="section" aria-labelledby="projects">
    <h2 id="projects" class="heading">{strings.yourProjects}</h2>
    {#if projects?.length === 0}
      <p class="empty">{strings.noProjects}</p>
    {:else}
      <ul class="q-list">
        {#each projects ?? [] as p (p.id)}
          <li>
            <a class="q-row" href="/p/?id={p.id}">
              <span class="q-mark" aria-hidden="true">{p.title.trim().charAt(0).toUpperCase()}</span>
              <span class="q-row__title">{p.title}</span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
  </div>
  <p class="cite"><Icon name="quotes" /><a href="/cite/">{strings.quickCite}</a></p>
</main>

<style>
  .start { max-width: 640px; margin: 0 auto; padding: var(--space-12) var(--space-6); display: grid; gap: var(--space-4); }
  .brand { display: flex; align-items: center; gap: var(--space-2); }
  .title { margin: 0; font: var(--text-title); letter-spacing: var(--tracking-title); }
  .panel { display: grid; gap: var(--space-6); }
  .cite { margin: 0; display: flex; align-items: center; gap: var(--space-2); color: var(--ink-2); }
  .new { display: flex; gap: var(--space-2); align-items: center; }
  .new > :global(div:first-child) { flex: 1; }
  .section { display: grid; gap: var(--space-3); }
  .heading { margin: 0; font: var(--text-headline); }
  .empty { margin: 0; color: var(--ink-2); }
  .q-row { color: var(--ink-1); text-decoration: none; }
</style>
