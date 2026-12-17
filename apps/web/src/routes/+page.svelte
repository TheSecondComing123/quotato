<script lang="ts">
import { emptyForm, type FormFields, isFormKind, saveForm, sourceToForm } from '@quotato/core/model/forms';
import { uuidv7 } from '@quotato/core/model/id';
import { type ID, parenthetical, type Source, type StyleId } from '@quotato/core/model/types';
import { listSources, setProjectStyle, tombstone } from '@quotato/core/model/ydoc';
import type { Snippet } from 'svelte';
import { openBackup } from '#lib/backup.ts';
import Findings from '#lib/Findings.svelte';
import {
  canUseFolder,
  connectFolder,
  folder,
  folderProjects,
  install,
  installApp,
  loadFolder,
  openFromFolder,
  reconnect,
} from '#lib/folder.svelte.ts';
import { listProjects, newProject, type ProjectSummary, QUICK_CITE_KEY } from '#lib/projects.ts';
import { paste } from '#lib/quickcite.svelte.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import SaveStatus from '#lib/SaveStatus.svelte';
import SourceForm from '#lib/SourceForm.svelte';
import StaleCopies from '#lib/StaleCopies.svelte';
import { badgeIcon, badgeTone, levelOf } from '#lib/StorageBadge.svelte';
import { openSample, SampleFilesMissing } from '#lib/sample.ts';
import { askBeforeLeaving } from '#lib/session.ts';
import { kindOf } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { ProjectSession } from '#lib/storage/project.svelte.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import { themeItems } from '#lib/ui/appearance.ts';
import Badge from '#lib/ui/Badge.svelte';
import Button from '#lib/ui/Button.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Menu from '#lib/ui/Menu.svelte';
import Seg from '#lib/ui/Seg.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import ViewMenu from '#lib/ui/ViewMenu.svelte';
import { hold } from '#lib/update.svelte.ts';
import { goto } from '$app/navigation';

// Start (ui-plan.md, First run): Quick cite, then your projects, New project and Open a backup.
watchQuota();

// D11: Quick cite writes to one auto-created project that the project list leaves out. It opens only once
// its id is stored, so its citations can't land in a database Start won't find again. A full localStorage
// leaves the rest of Start working: Open a backup has to stay reachable (R15).
function storedQuickId() {
  try {
    if (!localStorage.getItem(QUICK_CITE_KEY)) localStorage.setItem(QUICK_CITE_KEY, uuidv7());
  } catch {}
  return localStorage.getItem(QUICK_CITE_KEY);
}
const quickId = storedQuickId();
const session = new ProjectSession(quickId ?? '', strings.quickCite);
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');

$effect(() => {
  if (quickId) session.open();
  Object.assign(window, { quotato: { session } });
  return () => session.close();
});
askBeforeLeaving(
  () => session,
  () => false,
);

let online = $state(navigator.onLine);
$effect(() => {
  const update = () => (online = navigator.onLine);
  addEventListener('online', update);
  addEventListener('offline', update);
  return () => {
    removeEventListener('online', update);
    removeEventListener('offline', update);
  };
});

let projects: ProjectSummary[] | undefined = $state();
// Projects in the folder (decision 0018) that this browser doesn't have yet.
let inFolder: Awaited<ReturnType<typeof folderProjects>> = $state([]);
async function refresh() {
  const [here, there] = await Promise.all([listProjects(), folderProjects()]);
  projects = here;
  inFolder = there.filter((p) => !here.some((h) => h.id === p.id));
}
const folderAction = (run: () => Promise<void>) => async () => {
  await run();
  await refresh();
};
$effect(() => {
  loadFolder().then(refresh);
});

// Paste --------------------------------------------------------------------------------------------
let pasted = $state('');
let notAnId = $state(false);
let existing: ID | undefined = $state();

function add(text: string) {
  const r = paste(session, text);
  notAnId = r.kind === 'none';
  if (r.kind === 'none') return;
  pasted = '';
  existing = r.kind === 'existing' ? r.id : undefined;
}

function onpaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain');
  if (!text) return;
  e.preventDefault();
  add(text);
}

const newest = $derived([...list.sources].reverse());
const label = (s: Source) => s.ids.doi ?? s.ids.isbn?.[0] ?? s.ids.url ?? '';
const how = (s: Source) =>
  s.lookup !== 'done'
    ? strings.filledByHand
    : s.ids.doi
      ? strings.lookedUpBy('DOI')
      : s.ids.isbn
        ? strings.lookedUpBy('ISBN')
        : strings.readFromPage;
const pages: Record<ID, string> = $state({});
const copied = (id: ID, mode: string) => list.copiedKey === `${id}:${mode}`;
// One accent on the list: the source a repeat paste found, else the newest one with something to tap (a pending
// lookup has nothing yet).
const lead = $derived(existing ?? newest.find((s) => s.lookup !== 'pending')?.id);

// "Keep these together?" shows from the second citation; Not now hides it until the fifth.
const NOT_NOW = 'quotato:quick-cite:not-now';
let notNow = $state(Number(localStorage.getItem(NOT_NOW)));
const count = $derived(list.sources.length);
const offerProject = $derived(count >= 2 && (!notNow || (notNow < 5 && count >= 5)));
function dismissOffer() {
  notNow = count;
  try {
    localStorage.setItem(NOT_NOW, String(count));
  } catch {}
}

// Sheets -------------------------------------------------------------------------------------------
type SheetState =
  | { kind: 'form'; id?: ID; form: FormFields }
  | { kind: 'project'; move: boolean; title: string; style: StyleId; busy: boolean; error: string };
let sheet: SheetState | undefined = $state();

const fillIn = (s?: Source) =>
  (sheet = { kind: 'form', ...(s && { id: s.id }), form: s ? sourceToForm(s) : emptyForm('book') });
const projectSheet = (move: boolean) =>
  (sheet = { kind: 'project', move, title: '', style: list.style, busy: false, error: '' });

function saveSource(f: FormFields) {
  if (sheet?.kind !== 'form') return;
  const { id, form: opened } = sheet;
  session.write((doc) => saveForm(doc, f, id, opened));
  sheet = undefined;
}

// D11: the new project is committed before Quick cite lets go of anything, so a refused write leaves
// every citation here to try again.
async function createProject(e: SubmitEvent) {
  e.preventDefault();
  if (sheet?.kind !== 'project' || sheet.busy) return;
  const s = sheet;
  s.busy = true;
  s.error = '';
  const sources = s.move ? listSources(session.doc) : [];
  let id: string;
  try {
    id = await hold(newProject(s.title.trim() || strings.untitledProject, { sources, style: s.style }));
  } catch {
    s.busy = false;
    s.error = strings.projectNotStored;
    return;
  }
  // Another tab that took Quick cite over keeps its copies; the project already has them.
  if (s.move && session.mode === 'writer') {
    session.write((doc) => {
      for (const x of sources) tombstone(doc, 'source', x.id);
    });
    localStorage.removeItem(NOT_NOW);
    await session.settled();
  }
  goto(`/p/?id=${id}`);
}

// Open a backup (R15: always here, so a wiped browser has a way back) ------------------------------
let opening = $state(false);
let picker: HTMLInputElement | undefined = $state();
let opened = $state<string[]>([]);

async function open(e: Event & { currentTarget: HTMLInputElement }) {
  const file = e.currentTarget.files?.[0];
  e.currentTarget.value = '';
  if (!file) return;
  opening = true;
  opened = [];
  const r = await hold(openBackup(file));
  opening = false;
  if (!r.ok) {
    opened = [strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '')];
    return;
  }
  if (r.value.merge) return goto(`/p/?id=${r.value.projectId}`);
  await refresh();
  const title = projects?.find((p) => p.id === r.value.projectId)?.title ?? '';
  opened = [strings.restored(title)];
  if (r.value.missing) opened.push(strings.filesMissing(r.value.missing));
}

let sampling = $state(false);
async function exploreSample() {
  sampling = true;
  opened = [];
  try {
    goto(`/p/?id=${await hold(openSample())}`);
  } catch (e) {
    opened = [e instanceof SampleFilesMissing ? strings.sampleFailed : strings.sampleNotStored];
  }
  sampling = false;
}

async function openFolderProject(id: string) {
  opening = true;
  opened = [];
  const r = await hold(openFromFolder(id));
  opening = false;
  if (!r.ok) {
    opened = [strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '')];
    return;
  }
  goto(`/p/?id=${id}`);
}

const styles = Object.entries(strings.styleNames).map(([value, label]) => ({ value: value as StyleId, label }));

// The list: a search past 6 projects, a sort past 12 (never groups). Projects in the folder that this browser doesn't have
// yet are listed after the ones here, and found the same way.
const SEARCH_AT = 6;
const SORT_AT = 12;
let find = $state('');
let order: 'recent' | 'name' = $state('recent');
const total = $derived((projects?.length ?? 0) + inFolder.length);
const matching = (title: string) => !find.trim() || title.toLowerCase().includes(find.trim().toLowerCase());
const byName = <T extends { title: string }>(xs: T[]) =>
  order === 'name' ? [...xs].sort((a, b) => a.title.localeCompare(b.title)) : xs;
const here = $derived(byName((projects ?? []).filter((p) => matching(p.title))));
const there = $derived(byName(inFolder.filter((p) => matching(p.title))));

const midnight = (ms: number) => new Date(new Date(ms).toDateString()).getTime();
const since = (ms: number) =>
  strings.openedWhen(
    Math.round((midnight(Date.now()) - midnight(ms)) / 864e5),
    new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  );
</script>

<svelte:head><title>{strings.appName}</title></svelte:head>

{#snippet row(title: string, counts: string, aside: Snippet)}
  <span class="prow__main">
    <span class="prow__title">{title}</span>
    {#if counts}<span class="prow__meta">{counts}</span>{/if}
  </span>
  <span class="prow__end">{@render aside()}</span>
{/snippet}

<div class="start">
  <header class="top">
    <span class="q-mark" aria-hidden="true">Q</span>
    <span class="word">{strings.appName}</span>
    <div class="q-caption"><SaveStatus {session} /></div>
    <Button size="sm" variant="secondary" icon="upload-simple" disabled={opening} onclick={() => picker?.click()}>
      {opening ? strings.opening : strings.openBackup}
    </Button>
    <!-- No accept filter: Safari saves a second download of the same name as "x.quotato-2", which
         it would grey out. The importer checks every file. -->
    <input type="file" hidden bind:this={picker} onchange={open} />
    <Menu label={strings.startMenu} align="end" items={themeItems()}>
      {#snippet trigger(props)}
        <Button {...props} size="sm" icon="gear" label={strings.startMenu} />
      {/snippet}
    </Menu>
  </header>

  <div class="body">
    <main class="projects">
      {#if quota.exceeded}<p class="q-hint" role="alert">{strings.quotaExceeded}</p>{/if}
      {#each opened as line}<p class="q-hint" role="status">{line}</p>{/each}

      <section class="panel" aria-labelledby="your-projects">
        <div class="panel__head">
          <h1 id="your-projects" class="heading">{strings.yourProjects}</h1>
          {#if projects && total}
            <span class="n">{total}</span>
            <div class="tools">
              {#if total > SEARCH_AT}
                <Field class="find" label={strings.searchProjects} hideLabel icon="magnifying-glass" placeholder={strings.searchProjects} bind:value={find} />
              {/if}
              {#if total > SORT_AT}
                <ViewMenu
                  sort={{
                    options: [
                      { value: 'recent', label: strings.recent },
                      { value: 'name', label: strings.name },
                    ],
                    value: order,
                    onpick: (v) => (order = v),
                  }}
                />
              {/if}
              <Button variant="primary" icon="plus" onclick={() => projectSheet(false)}>{strings.newProject}</Button>
            </div>
          {/if}
        </div>
        {#if projects && total}
          {#if here.length || there.length}
            <ul class="plist">
              {#each here as p (p.id)}
                <li>
                  <a class="prow" href="/p/?id={p.id}">
                    {#snippet aside()}
                      {@const level = levelOf(p.id)}
                      {#if !p.unreadable && level !== 'browser'}
                        <span data-badge={level}>
                          <Badge tone={badgeTone(level)} icon={badgeIcon(level)}>{strings.storage[level]}</Badge>
                        </span>
                      {/if}
                      <span class="when">{since(p.opened)}</span>
                    {/snippet}
                    {@render row(p.title, p.unreadable ? '' : strings.projectCounts(p.sources, p.notes, p.questions), aside)}
                  </a>
                </li>
              {/each}
              {#each there as p (p.id)}
                <li>
                  <button class="prow" disabled={opening} onclick={() => openFolderProject(p.id)}>
                    {#snippet aside()}
                      <Badge icon="folder-open">{strings.inYourFolder}</Badge>
                    {/snippet}
                    {@render row(p.title, strings.projectCounts(p.sources, p.notes, p.questions), aside)}
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="none">{strings.noProjectsMatch}</p>
          {/if}
        {:else if projects}
          <div class="first">
            <Empty icon="books" text={strings.noProjects} />
            <p class="q-caption">{strings.noProjectsWhy}</p>
            <Button variant="primary" icon="plus" onclick={() => projectSheet(false)}>{strings.newProject}</Button>
          </div>
        {/if}
        <div class="foot">
          <Button variant="ghost" size="sm" icon="book-open-text" flush disabled={sampling || !projects} onclick={exploreSample}>{strings.exploreSample}</Button>
          {#if canUseFolder()}
            <div class="folder" aria-label={strings.yourFolder} role="group">
              {#if folder.state === 'ready'}
                <p class="q-caption keep"><Icon name="folder-open" />{strings.folderIs(folder.name)}</p>
                <Button size="sm" variant="ghost" onclick={folderAction(connectFolder)}>{strings.chooseFolder}</Button>
              {:else if folder.state === 'reconnect'}
                <p class="q-caption keep"><Icon name="folder-open" />{strings.folderNeedsOk(folder.name)}</p>
                <Button size="sm" onclick={folderAction(reconnect)}>{strings.reconnect}</Button>
              {:else}
                <p class="q-caption keep"><Icon name="folder-open" />{strings.folderOffer}</p>
                <Button size="sm" onclick={folderAction(connectFolder)}>{strings.connectFolder}</Button>
              {/if}
              {#if folder.why}<p class="q-hint" role="alert">{folder.why}</p>{/if}
              {#if folder.unreadable.length}<p class="q-hint">{strings.unreadableFiles(folder.unreadable)}</p>{/if}
              {#if install.prompt && folder.state !== 'none'}
                <p class="q-caption">{strings.installWhy}</p>
                <Button size="sm" variant="ghost" onclick={installApp}>{strings.installApp}</Button>
              {/if}
            </div>
          {:else}
            <p class="q-caption keep"><Icon name="hard-drives" />{strings.savedHere}</p>
          {/if}
        </div>
      </section>
    </main>

    <aside class="cite" aria-label={strings.quickCite}>
      {#if !quickId}<p class="q-hint" role="alert">{strings.quickCiteNoSpace}</p>{/if}
      <h2 class="heading">{strings.citeASource}</h2>
      <p class="lede">{strings.citeLede}</p>

      {#if session.mode === 'reader'}
        <p class="q-hint" role="status">
          {strings.otherTab} <Button size="sm" onclick={() => session.takeOver()}>{strings.useHere}</Button>
        </p>
      {/if}

      <form
        onsubmit={(e) => {
          e.preventDefault();
          add(pasted);
        }}
      >
        <Field
          label={strings.pasteHere}
          hideLabel
          size="lg"
          icon="magnifying-glass"
          placeholder={strings.pasteHere}
          bind:value={pasted}
          {onpaste}
          disabled={!writer}
          {@attach (el: HTMLElement) => {
            if (writer) el.focus();
          }}
        />
      </form>
      <div class="nope">
        {#if notAnId}<span role="alert">{strings.notAnIdentifier}</span>{/if}
        <Button variant="ghost" size="sm" icon="pencil-simple" flush disabled={!writer} onclick={() => fillIn()}>{strings.fillByHand}</Button>
        {#if count >= 2 && !offerProject}
          <Button variant="ghost" size="sm" flush disabled={!writer} onclick={() => projectSheet(true)}>{strings.saveAsProject}</Button>
        {/if}
        <Seg
          label={strings.styleLabel}
          disabled={!writer}
          options={styles}
          bind:value={() => list.style, (v) => session.write((doc) => setProjectStyle(doc, v))}
        />
      </div>
      {#if count}
        <div class="q-card results">
          {#if offerProject}
            <section class="offer" aria-label={strings.keepTogether}>
              <div class="grow">
                <b>{strings.keepTogether}</b>
                <span class="q-caption">{strings.keepTogetherWhy(count)}</span>
              </div>
              <div class="acts">
                <Button variant="ghost" size="sm" onclick={dismissOffer}>{strings.notNow}</Button>
                <Button size="sm" disabled={!writer} onclick={() => projectSheet(true)}>{strings.saveAsProject}</Button>
              </div>
            </section>
          {/if}
          <ul>
            {#each newest as s (s.id)}
              {@const main = list.style === 'mla-9' ? 'entry' : 'bibliography'}
              {@const second = parenthetical(list.style) ? 'intext' : list.isShort(s.id) ? 'noteShort' : 'noteFull'}
              <!-- A Full note's copy flips the button to Short, so either note counts as just copied. -->
              {@const secondCopied = parenthetical(list.style) ? copied(s.id, 'intext') : copied(s.id, 'noteFull') || copied(s.id, 'noteShort')}
              <li class="result" data-source={s.id}>
                {#if s.lookup === 'pending'}
                  <div class="src">
                    <span class="q-kind"><Icon name={kindOf(s).icon} /></span>
                    <div class="grow">
                      <b class="pid">{label(s)}</b>
                      <span class="q-caption" aria-live="polite">{online ? strings.lookingItUp : strings.offlinePending}</span>
                    </div>
                  </div>
                {:else if s.lookup === 'failed'}
                  <div class="src">
                    <span class="q-kind"><Icon name="warning" /></span>
                    <div class="grow">
                      <b class="pid">{strings.notFound}</b>
                      <span class="q-caption">{strings.notFoundWhy(label(s))}</span>
                    </div>
                    <Button variant={s.id === lead ? 'primary' : 'secondary'} size="sm" disabled={!writer} onclick={() => fillIn(s)}>{strings.fillByHand}</Button>
                  </div>
                {:else}
                  <div class="src">
                    <span class="q-kind"><Icon name={kindOf(s).icon} /></span>
                    <span class="q-caption">{strings.kindHow(kindOf(s).label, how(s))}</span>
                    {#if existing === s.id}<span class="q-caption here" role="status">{strings.alreadyHave}</span>{/if}
                  </div>
                  <p class="q-cite cite-text" data-mode={main}>
                    {#if list.rendered[s.id]?.[main]}<SafeCitationHtml html={list.rendered[s.id]![main]!.html} />{/if}
                  </p>
                  <Findings {session} findings={list.findings.filter((f) => f.targetId === s.id).slice(0, 2)} checking={list.checking} />
                  <StaleCopies stale={list.stale[s.id] ?? []} recopy={list.recopy} />
                  <div class="acts">
                    <Button variant={s.id === lead ? 'primary' : 'secondary'} icon={copied(s.id, main) ? 'check' : 'copy'} data-copy={main} onclick={() => list.copy(s.id, main)}>
                      {copied(s.id, main) ? strings.copied : strings.copyCitation}
                    </Button>
                    <Button icon={secondCopied ? 'check' : 'copy'} data-copy={second} onclick={() => list.copy(s.id, second, pages[s.id]?.trim())}>
                      {secondCopied ? strings.copied : parenthetical(list.style) ? strings.copyInText : strings.copyFootnote}
                    </Button>
                    {#if list.style === 'chicago-17-notes'}
                      <Seg
                        label={strings.noteLength}
                        options={[
                          { value: 'full', label: strings.full },
                          { value: 'short', label: strings.short },
                        ]}
                        bind:value={() => (list.isShort(s.id) ? 'short' : 'full'), (v) => list.setShort(s.id, v === 'short')}
                      />
                    {/if}
                    <label class="page">
                      <span class="q-caption">{strings.page}</span>
                      <span class="q-field"><input inputmode="numeric" bind:value={pages[s.id]} /></span>
                    </label>
                    {#if isFormKind(s.csl.type)}
                      <Button variant="ghost" icon="pencil-simple" disabled={!writer} onclick={() => fillIn(s)}>{strings.edit}</Button>
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </aside>
  </div>
</div>

<Sheet
  bind:open={() => sheet !== undefined, (open) => !open && (sheet = undefined)}
  title={sheet?.kind === 'form' ? (sheet.id ? strings.editDetails : strings.fillByHand) : sheet?.move ? strings.saveAsProject : strings.newProject}
>
  {#if sheet?.kind === 'form'}
    {#if !writer}<p class="q-hint" role="status">{strings.sheetReadOnly}</p>{/if}
    <SourceForm initial={sheet.form} disabled={!writer} onsave={saveSource} oncancel={() => (sheet = undefined)} />
  {:else if sheet?.kind === 'project'}
    <form class="q-form" onsubmit={createProject}>
      <label>{strings.projectTitle}<input bind:value={sheet.title} placeholder={strings.projectPlaceholder} /></label>
      <div>
        <span class="q-label">{strings.styleLabel}</span>
        <Seg label={strings.styleLabel} options={styles} bind:value={sheet.style} />
      </div>
      {#if sheet.error}<p class="q-hint" role="alert">{sheet.error}</p>{/if}
      <div class="q-form__actions">
        <Button variant="ghost" onclick={() => (sheet = undefined)}>{strings.cancel}</Button>
        <Button variant="primary" type="submit" disabled={sheet.busy || (sheet.move && !writer)}>
          {sheet.move ? strings.save : strings.createProject}
        </Button>
      </div>
    </form>
  {/if}
</Sheet>

<style>
  .top, .body { max-width: 1120px; margin-inline: auto; }
  .top { display: flex; align-items: center; gap: var(--space-2); height: 56px; padding: 0 var(--space-6); }
  .word { flex: 1; font: var(--text-headline); color: var(--ink-1); }
  .top :global(p) { margin: 0; }
  .body { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--space-8); align-items: start; padding: var(--space-4) var(--space-6) var(--space-12); }
  @media (max-width: 1000px) { .body { grid-template-columns: minmax(0, 1fr); } }
  .heading { margin: 0; font: var(--text-heading); color: var(--ink-1); }

  /* Your projects is the page; it sits on the white panel, as the project screens do. */
  .projects { display: grid; gap: var(--space-3); min-width: 0; }
  .projects > :global(p) { margin: 0; }
  .panel { background: var(--surface); border-radius: var(--radius-md); box-shadow: var(--panel); }
  .panel__head { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-4) var(--space-6) var(--space-2); }
  .panel__head .heading { font: var(--text-title); letter-spacing: var(--tracking-title); }
  .n { font: var(--text-locator); color: var(--ink-3); }
  .tools { display: flex; align-items: center; gap: var(--space-2); margin-inline-start: auto; }
  .tools :global(.find) { width: 200px; }
  .plist { list-style: none; margin: 0; padding: var(--space-1) var(--space-4) var(--space-2); }
  /* A project is one row, all of it the link. */
  .prow {
    all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: var(--space-4);
    min-height: var(--row-2); padding: var(--space-2) var(--space-2); border-radius: var(--radius-md-inner);
    color: var(--ink-1); cursor: pointer;
  }
  .prow:hover { background: var(--row-hover); }
  .prow:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .prow[disabled] { opacity: .45; cursor: default; }
  .prow__main { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .prow__title { font: var(--text-headline); overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .prow__meta { font: var(--text-caption); color: var(--ink-2); }
  .prow__end { flex: none; display: flex; align-items: center; gap: var(--space-3); }
  .when { font: var(--text-caption); color: var(--ink-3); white-space: nowrap; }
  .none { margin: 0; padding: var(--space-4) var(--space-6) var(--space-6); color: var(--ink-2); }
  .first { display: grid; justify-items: start; gap: var(--space-3); padding: var(--space-6); }
  .first :global(.q-empty) { padding: 0; }
  .first p { margin: 0; max-width: var(--measure); }
  .foot { display: grid; gap: var(--space-2); justify-items: start; padding: var(--space-3) var(--space-6) var(--space-4); border-top: 1px solid var(--separator); }
  .folder { display: grid; gap: var(--space-2); justify-items: start; }
  .keep { display: flex; gap: var(--space-2); }
  .keep :global(.q-icon) { flex: none; margin-top: 2px; color: var(--ink-3); }

  /* Quick cite is the side panel: flat on the page, its results the only raised thing. */
  .cite { display: grid; gap: var(--space-3); align-content: start; min-width: 0; padding-top: 20px; }
  .cite > :global(p) { margin: 0; }
  .lede { margin: calc(-1 * var(--space-2)) 0 0; font: var(--text-small); color: var(--ink-2); text-wrap: pretty; }
  .nope { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); font: var(--text-small); color: var(--ink-2); }
  /* The page is --bg, where the Seg's --control track alone doesn't show. */
  .nope :global(.q-seg) { box-shadow: var(--ring); }
  .results { margin-top: var(--space-2); padding: 0; }
  .results ul { list-style: none; margin: 0; padding: 0; }
  .offer { display: grid; gap: var(--space-3); padding: var(--space-4); border-bottom: 1px solid var(--separator); }
  .offer b { display: block; font: var(--text-headline); color: var(--ink-1); }
  .grow { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .result { display: grid; gap: var(--space-3); padding: var(--space-4); }
  .result + .result { border-top: 1px solid var(--separator); }
  .src { display: flex; align-items: center; gap: var(--space-3); }
  .here { margin-left: auto; color: var(--ink-1); }
  .pid { font: var(--text-body-medium); color: var(--ink-1); overflow-wrap: anywhere; }
  .cite-text { margin: 0; font: var(--text-note); overflow-wrap: anywhere; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .page { display: inline-flex; align-items: center; gap: var(--space-2); margin-left: auto; }
  .page .q-field { width: 72px; }
</style>
