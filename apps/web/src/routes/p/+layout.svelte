<script lang="ts">
import { MAX_QUESTIONS } from '@quotato/core/model/types';
import {
  addBlobRef,
  createNote,
  createQuestion,
  createSource,
  editAnnotation,
  filedUnder,
  fileNote,
  listNotes,
  listQuestions,
  listSources,
  moveNote,
  readNote,
  readSource,
  setBibliographyOptions,
  setPrimaryQuestion,
  setSourceFields,
  setSpeaker,
  tombstone,
  unfileNote,
} from '@quotato/core/model/ydoc';
import { untrack } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';
import { summaryOf } from '#lib/backup.ts';
import {
  brought,
  connectFolder,
  folder,
  folderChanged,
  folderState,
  openFromFolder,
  watchFolder,
} from '#lib/folder.svelte.ts';
import MergeSheet from '#lib/MergeSheet.svelte';
import ProjectSettingsSheet from '#lib/ProjectSettingsSheet.svelte';
import { listProjects, markOpened } from '#lib/projects.ts';
import QuestionSheet from '#lib/QuestionSheet.svelte';
import SaveStatus from '#lib/SaveStatus.svelte';
import StorageBadge, { backing, downloadCopy } from '#lib/StorageBadge.svelte';
import { askBeforeLeaving, provideSession } from '#lib/session.ts';
import { attachBlob } from '#lib/storage/files.ts';
import { chromeOS, ProjectSession, readSummary } from '#lib/storage/project.svelte.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import { themeItems } from '#lib/ui/appearance.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Finding from '#lib/ui/Finding.svelte';
import Icon from '#lib/ui/Icon.svelte';
import type { IconName } from '#lib/ui/icons.ts';
import Menu from '#lib/ui/Menu.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import { tooltip } from '#lib/ui/tooltip.ts';
import { hold } from '#lib/update.svelte.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';

let { children } = $props();
watchQuota();

const id = $derived(page.url.searchParams.get('id'));
let session: ProjectSession | undefined = $state();
let projects: { id: string; title: string }[] = $state([]);
let adding = $state(false);
let settings = $state(false);
let questionsHeading: HTMLElement | undefined = $state();
const asking = $derived(isOpen('sidebar', 'questions'));
let pinned = $state(false);
const narrow = new MediaQuery('width < 1440px');
// Read is the one screen that wants the width (ui-plan.md, The sidebar).
const rail = $derived(page.route.id === '/p/read' && narrow.current && !pinned);
const bare = $derived(page.route.id === '/p/print');

provideSession(() => session as ProjectSession);

// VD11, decision 0018: a handle has no path, so only the student can say the folder is in Drive. The answer is kept
// in this browser, for the folder.
const DRIVE_KEY = 'quotato:folder-in-drive';
let inDrive = $state(localStorage.getItem(DRIVE_KEY) === 'yes');
function confirmDrive() {
  localStorage.setItem(DRIVE_KEY, 'yes');
  inDrive = true;
}
// A failed save brings the warning back: the project is only in this browser again.
const driveSafe = $derived(
  !!session && folder.state !== 'none' && inDrive && folderState(session.projectId) !== 'failed',
);

// A merge that failed its checks: the folder's version opens as a copy, and this project stays as it is.
let copying = $state(false);
async function openCopy() {
  if (!session) return;
  copying = true;
  brought.why = '';
  try {
    const r = await hold(openFromFolder(session.projectId, true));
    if (!r.ok) {
      brought.why = strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '');
      return;
    }
    const { title } = await readSummary(r.value.projectId);
    backing.project = r.value.projectId;
    backing.failed = false;
    await goto(`/p/?id=${r.value.projectId}`);
    backing.message = strings.restored(title);
    if (r.value.missing) backing.message += ` ${strings.filesMissing(r.value.missing)}`;
  } catch (e) {
    brought.why = strings.folderNotRead(folder.name, (e as DOMException).name ?? String(e));
  } finally {
    copying = false;
  }
}

// Folder storage (decision 0018): what other browsers wrote, merged in by the tab that writes the project.
$effect(() => {
  const s = session;
  if (s?.mode === 'writer') return untrack(() => watchFolder(s));
});
$effect(() => {
  const s = session;
  if (s?.mode !== 'writer') return;
  s.version;
  untrack(() => folderChanged(s));
});

$effect(() => {
  if (!id) {
    goto('/', { replaceState: true });
    return;
  }
  const s = new ProjectSession(id);
  session = s;
  s.open();
  markOpened(id);
  listProjects().then((p) => (projects = p));
  // Test hook: e2e drives storage directly through this.
  Object.assign(window, {
    quotato: {
      session: s,
      attachBlob,
      createSource,
      createNote,
      createQuestion,
      listQuestions,
      fileNote,
      unfileNote,
      setPrimaryQuestion,
      listNotes,
      listSources,
      moveNote,
      readNote,
      readSource,
      addBlobRef,
      editAnnotation,
      setBibliographyOptions,
      setSourceFields,
      setSpeaker,
      tombstone,
      summary: () => summaryOf(s),
    },
  });
  return () => s.close();
});

askBeforeLeaving(
  () => session,
  (to) => !!to?.route.id?.startsWith('/p') && to.url.searchParams.get('id') === id,
);

const href = (path: string, query = '') => `${path}?id=${id}${query}`;

// Counts leave out notes whose source was deleted, as the checks' snapshot does.
const counts = $derived.by(() => {
  if (!session || session.mode === 'loading' || session.version < 0) return undefined;
  const doc = session.doc;
  const sources = listSources(doc);
  const live = new Set(sources.map((s) => s.id));
  const filed = listNotes(doc)
    .filter((n) => live.has(n.sourceId))
    .map((n) => filedUnder(doc, n));
  return {
    sources: sources.length,
    notes: filed.length,
    unsorted: filed.filter((f) => f.length === 0).length,
    questions: listQuestions(doc).map((q) => ({ ...q, count: filed.filter((f) => f.includes(q.id)).length })),
  };
});

const reading = $derived.by(() => {
  if (page.route.id !== '/p/read' || !session || session.version < 0) return undefined;
  const source = readSource(session.doc, page.url.searchParams.get('source') ?? '');
  const file = page.url.searchParams.get('file');
  return Object.values(source?.blobs ?? {}).find((b) => !file || b.sha256 === file)?.name;
});

const nav = $derived<{ route: string; path: string; label: string; icon: IconName; count?: number | undefined }[]>([
  { route: '/p', path: '/p/', label: strings.home, icon: 'house' },
  { route: '/p/sources', path: '/p/sources/', label: strings.sources, icon: 'books', count: counts?.sources },
  { route: '/p/notes', path: '/p/notes/', label: strings.notes, icon: 'note', count: counts?.notes },
  { route: '/p/bibliography', path: '/p/bibliography/', label: strings.bibliography, icon: 'book-bookmark' },
]);
const here = (route: string, q?: string) =>
  page.route.id === route && (q === undefined || page.url.searchParams.get('q') === q) ? 'page' : undefined;
</script>

<div class={['shell', rail && 'shell--rail', bare && 'shell--bare']}>
  {#if !bare}
    <nav class="sidebar" aria-label={session?.title ?? strings.appName}>
      {#if rail}
        <Button icon="sidebar-simple" label={strings.pinSidebar} tooltipSide="right" onclick={() => (pinned = true)} />
        {#each nav as item (item.route)}
          <a
            class="item"
            href={href(item.path)}
            aria-current={here(item.route)}
            aria-label={item.label}
            {@attach tooltip(item.label, 'right')}
          >
            <Icon name={item.icon} />
          </a>
        {/each}
      {:else}
        <div class="project">
          <Menu
            label={strings.projectMenu}
            items={[
              ...projects.map((p) => ({ label: p.title, onselect: () => goto(`/p/?id=${p.id}`) })),
              'separator' as const,
              ...themeItems(),
              'separator' as const,
              { label: strings.projectSettings, icon: 'gear' as const, onselect: () => (settings = true) },
              ...(session?.mode === 'writer'
                ? [{ label: strings.downloadCopy, icon: 'download-simple' as const, onselect: () => session && downloadCopy(session) }]
                : []),
              { label: strings.allProjects, icon: 'house' as const, onselect: () => goto('/') },
            ]}
          >
            {#snippet trigger(props)}
              <Button {...props} variant="ghost">
                <span class="q-mark" aria-hidden="true">{session?.title?.trim().charAt(0).toUpperCase()}</span>
                <span class="project-title">{session?.title ?? ''}</span>
                <Icon name="caret-down" />
              </Button>
            {/snippet}
          </Menu>
          {#if page.route.id === '/p/read' && narrow.current}
            <Button icon="sidebar-simple" label={strings.unpinSidebar} size="sm" onclick={() => (pinned = false)} />
          {/if}
        </div>

        <ul class="nav">
          {#each nav as item (item.route)}
            <li>
              <a class="item" href={href(item.path)} aria-current={here(item.route)}>
                <Icon name={item.icon} />
                <span class="label">{item.label}</span>
                {#if item.count !== undefined}<span class="count">{item.count}</span>{/if}
              </a>
              {#if item.route === '/p/sources' && reading}
                <a class="item item--sub" href={page.url.pathname + page.url.search} aria-current="page">
                  <Icon name="file-pdf" />
                  <span class="label">{reading}</span>
                </a>
              {/if}
            </li>
          {/each}
        </ul>

        <h2 class="group">
          <button type="button" aria-expanded={asking} aria-controls="questions-list" bind:this={questionsHeading} onclick={() => setOpen('sidebar', ['questions'], !asking)}>
            <Icon name="caret-right" />{strings.questions}
            <span class="count">{counts?.questions.length ?? ''}</span>
          </button>
        </h2>
        {#if asking}
          <ul class="nav" id="questions-list">
            <li>
              <a class="item" href={href('/p/notes/', '&q=unsorted')} aria-current={here('/p/notes', 'unsorted')}>
                <Icon name="tray" />
                <span class="label">{strings.unsorted}</span>
                <span class={['count', counts?.unsorted && 'count--due']}>{counts?.unsorted ?? ''}</span>
              </a>
            </li>
            {#each counts?.questions ?? [] as q (q.id)}
              <li>
                <a class="item item--q" href={href('/p/notes/', `&q=${q.id}`)} aria-current={here('/p/notes', q.id)} {@attach tooltip(q.text, 'right')}>
                  <Chip colour={q.colour}>Q{q.colour}</Chip>
                  <span class="label">{q.text}</span>
                  <span class="count">{q.count}</span>
                </a>
              </li>
            {/each}
          </ul>
        {/if}
        {#if (counts?.questions.length ?? 0) < MAX_QUESTIONS}
          <Button
            variant="ghost"
            size="sm"
            icon="plus"
            disabled={session?.mode !== 'writer'}
            onclick={() => (adding = true)}
          >
            {strings.addQuestion}
          </Button>
        {/if}

        {#if session && session.mode !== 'loading'}
          <div class="foot">
            <SaveStatus {session} quiet />
            {#if session.mode === 'writer'}<StorageBadge {session} />{/if}
          </div>
        {/if}
      {/if}
    </nav>
  {/if}

  <main class={['q-content', page.route.id === '/p/read' && 'q-content--fill']}>
    {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}
    {#if !session || session.mode === 'loading'}
      <p class="loading">{strings.loading}</p>
    {:else if session.mode === 'failed'}
      <!-- Start always has Open a backup (R15); a file picker can't open itself after a navigation. -->
      <div class="banner" role="alert">
        <Finding title={strings.couldNotOpen}>
          {#snippet actions()}
            <a class="q-btn q-btn--primary q-btn--sm" href="/">{strings.openBackup}</a>
          {/snippet}
        </Finding>
      </div>
    {:else}
      {#if session.mode === 'reader'}
        <!-- R9: one writer per project; this tab shows the last saved state and can take over. -->
        <div class="banner" role="status">
          <Finding title={strings.otherTab}>
            {#snippet actions()}
              <Button size="sm" onclick={() => session?.takeOver()}>{strings.useHere}</Button>
            {/snippet}
          </Finding>
        </div>
      {/if}
      {#if chromeOS() && !driveSafe}
        <!-- VD11: a managed sign-out can't be detected and can clear Downloads too. The warning stays until the project
             is in a folder the student says is in Drive. -->
        <div class="banner" role="status">
          {#if folder.state === 'none'}
            <Finding title={strings.chromebookWarning} why={strings.chromebookWhy}>
              {#snippet actions()}
                <Button size="sm" icon="folder-open" onclick={connectFolder}>{strings.connectFolder}</Button>
              {/snippet}
            </Finding>
          {:else if !inDrive}
            <Finding title={strings.chromebookWarning} why={strings.chromebookConfirm}>
              {#snippet actions()}
                <label class="q-check"><input type="checkbox" onchange={confirmDrive} />{strings.folderInDrive}</label>
              {/snippet}
            </Finding>
          {:else}
            <Finding title={strings.chromebookWarning} why={strings.chromebookNotSaved} />
          {/if}
        </div>
      {/if}
      {#if brought.text && brought.projectId === session.projectId}
        <div class="banner" role="status">
          <Finding title={brought.text} why={brought.why}>
            {#snippet actions()}
              {#if brought.copy}
                <Button size="sm" disabled={copying} onclick={openCopy}>{strings.openAsCopy}</Button>
              {/if}
              <Button size="sm" onclick={() => (brought.text = '')}>{strings.gotIt}</Button>
            {/snippet}
          </Finding>
        </div>
      {/if}
      <!-- The rail has no room for words: "Saved" is announced, not shown; "Not saved" shows above the screen. -->
      {#if rail}<div class="rail-save"><SaveStatus {session} quiet /></div>{/if}
      {#key session}{@render children()}{/key}
      <QuestionSheet {session} bind:open={adding} fallback={questionsHeading} />
    {/if}
    <!-- Here too when the project can't be read: its backup can still open as a copy. -->
    {#if session}<MergeSheet {session} /><ProjectSettingsSheet {session} bind:open={settings} />{/if}
  </main>
</div>

<style>
  .shell { display: grid; grid-template-columns: var(--sidebar-w) minmax(0, 1fr); min-height: 100dvh; }
  .shell--rail { grid-template-columns: var(--rail-w) minmax(0, 1fr); }
  .shell--bare { display: block; }
  @media print { .banner, .rail-save { display: none; } }
  .sidebar {
    position: sticky; top: 0; height: 100dvh; overflow-y: auto;
    display: flex; flex-direction: column; gap: 2px;
    padding: var(--space-3) var(--space-2);
  }
  .shell--rail .sidebar { align-items: center; padding: var(--space-2); }
  .sidebar > :global(.q-btn) { align-self: start; gap: var(--space-2); }
  .shell--rail :global(.q-icon) { width: 18px; height: 18px; }
  .project { display: flex; align-items: center; gap: var(--space-1); margin-bottom: var(--space-2); }
  /* A project's name is long and says which project this is: two lines, not one cut short. */
  .project :global(.q-btn--ghost) { flex: 1; min-width: 0; height: auto; min-height: var(--control-h); padding: var(--space-1) var(--space-2); color: var(--ink-1); white-space: normal; }
  .project-title { flex: 1; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; text-align: start; font: var(--text-headline); }
  .nav { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .item {
    display: flex; align-items: center; gap: var(--space-2);
    min-height: var(--row-h); padding: 0 var(--space-2); border-radius: var(--radius-sm);
    font: var(--text-small); color: var(--ink-1); text-decoration: none;
  }
  .item :global(.q-icon) { color: var(--ink-2); }
  .shell--rail .item { width: var(--hit); height: var(--hit); padding: 0; justify-content: center; }
  .item:hover { background: var(--control-hover); }
  .item[aria-current='page'] { background: var(--surface-raised); box-shadow: var(--ring); font: var(--text-label); }
  .item[aria-current='page'] :global(.q-icon) { color: var(--primary); }
  .item--sub { padding-left: var(--space-8); }
  .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* A question is one line, its number leading: its first words are often alike, so the full words show on hover. */
  .item--q :global(.q-chip) { flex: none; }
  .count { font: var(--text-locator); color: var(--ink-3); }
  /* Notes waiting to be filed are the one count that asks for something. */
  .count--due { color: var(--ink-1); font-weight: 600; }
  .group { margin: var(--space-4) 0 var(--space-1); font: inherit; }
  .group button {
    all: unset; box-sizing: border-box; display: flex; align-items: center; gap: var(--space-1);
    width: 100%; height: var(--control-h-sm); padding: 0 var(--space-2); border-radius: var(--radius-sm);
    font: var(--text-locator); color: var(--ink-2); cursor: pointer;
  }
  .group button:hover { background: var(--control-hover); }
  .group button :global(.q-icon) { width: 12px; height: 12px; transition: transform var(--dur-hover) var(--ease-out); }
  .group button[aria-expanded='true'] :global(.q-icon) { transform: rotate(90deg); }
  .group .count { margin-inline-start: auto; }
  @media (prefers-reduced-motion: reduce) { .group button :global(.q-icon) { transition: none; } }
  .rail-save :global(p[role='alert']) { margin: 0; padding: var(--space-2) var(--space-6); border-bottom: 1px solid var(--separator); font: var(--text-small); color: var(--finding); }
  .foot { margin-top: auto; padding-top: var(--space-4); display: grid; gap: var(--space-2); font: var(--text-caption); color: var(--ink-2); }
  .foot > :global(p) { margin: 0; padding-inline: var(--space-2); }
  .loading { color: var(--ink-2); }
</style>
