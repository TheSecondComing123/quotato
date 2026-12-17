<script module lang="ts">
// A locked file's password, kept for this tab's session only: never stored or synced.
const passwords = new Map<string, string>();
</script>

<script lang="ts">
import { type SpeakerForm, speakerForm, speakerFromForm } from '@quotato/core/model/forms';
import { type BlobRef, type ID, MAX_QUESTIONS, type Note, parenthetical, type Question, type Selector } from '@quotato/core/model/types';
import {
  addBlobRef,
  confirmPages,
  createNote,
  filedUnder,
  fileNote,
  listNotes,
  listQuestions,
  moveNote,
  readSource,
  replaceBlobRef,
  setPrimaryQuestion,
  setSpeaker,
  tombstone,
  unfileNote,
} from '@quotato/core/model/ydoc';
import { type Alignment, align } from '@quotato/core/reader/align';
import { unescapeText } from '@quotato/core/sources/sanitize';
import { anchorOf, reanchor, selectorsAt } from '@quotato/core/reader/anchor';
import { CONTEXT, EXTRACTOR } from '@quotato/core/reader/canonical';
import { checkSelection, type FromReader, type Highlight, type Tone } from '@quotato/core/reader/protocol';
import { tick } from 'svelte';
import { backupRoom, inLine } from '#lib/backup.ts';
import ClipImage from '#lib/ClipImage.svelte';
import { type Reader, startReader } from '#lib/reader.ts';
import { useSession } from '#lib/session.ts';
import SpeakerFields from '#lib/SpeakerFields.svelte';
import { heading, meta } from '#lib/sourceRow.ts';
import { named } from '#lib/scale.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { attachBlob, getBytes, getPageText, putBlob, putPageText, sha256 } from '#lib/storage/files.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
import { tooltip } from '#lib/ui/tooltip.ts';
import { page } from '$app/state';
import Highlights, { type Part } from './Highlights.svelte';

// Read (ui-plan.md, Read): the sandboxed reader in a well, a toolbar above it and "On this page" beside it.
// R7: a note is captured only from text that matches what was stored for the file.
type Selection = Extract<FromReader, { type: 'selection' }>;
const session = useSession();
const list = sourceList(() => session);
const projectId = session.projectId;
const sourceId = page.url.searchParams.get('source') ?? '';
// No file named: the source's first one.
const sha = page.url.searchParams.get('file') ?? Object.keys(readSource(session.doc, sourceId)?.blobs ?? {})[0] ?? '';

let host: HTMLElement | undefined = $state();
let reader: Reader | undefined = $state();
let pages: string[] | undefined = $state(); // stored canonical text, once the live text is mapped onto it
let aligned: Alignment | undefined; // live ↔ stored offsets
let off: 'fonts' | 'text' | 'changed' | 'readOnly' | undefined = $state();
let extracted: string[] | undefined = $state(); // the text as the reader found it, checked or not
let problem = $state('');
let moved = new Map<ID, Selector[]>(); // re-anchored this open, for a tab that can't write them
// This file's notes that re-anchoring couldn't find; one can be found again by selecting its passage.
let lost = $state<{ id: ID; quote: string; page: string | undefined }[]>([]);
let refinding: ID | undefined = $state();
let locked: { wrong: boolean } | undefined = $state();
let passwordField = $state('');
let unreadable = $state(false);
let why = $state(false);
let notice = $state(''); // a 2 s line over the page
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let typing = $state<number>(); // the scanned page a typed quote was started on
let typedQuote = $state('');
let clipping = $state(false); // the frame is waiting for a drag
// A crop the frame sent, its PNG kept here until the student has typed what it says and saved the note.
let clip = $state<{ page: number; rect: [number, number, number, number]; png: ArrayBuffer; url: string }>();
let clipText = $state('');
let clipProblem = $state('');
let labels: string[] | null = $state(null); // the PDF's own page labels, when it has them
let received = false; // one complete page-text result per open, claimed before any await
// A file chosen in place of one that won't open takes its notes once it opens; one that doesn't open changes nothing.
let replaces = page.url.searchParams.get('replaces') ?? undefined;
let total = $state(0);

let view = $state(1); // the physical page in the middle of the view
let pageField = $state('');
let editingPage = false;
// Zoom as the student sees it; 100% is the reader's 1.25 CSS pixels a PDF point. A file opens fitted to
// the well's width, which can fall between these steps.
const ZOOMS = [50, 75, 90, 100, 110, 125, 150, 200];
let zoom = $state(100);
let white = $state(localStorage.getItem('quotato.pageColours') === 'white');

let pen: ID | 'ask' | 'unsorted' = $state('ask');
let tab: 'page' | 'file' = $state('page'); // the rail's
let longQuotes: Record<ID, boolean> = $state({}); // cards showing a long quote in full
let pending: Selection | undefined = $state(); // the selection as the reader last sent it, checked
let menu: { s: Selection; x: number; y: number; below: boolean } | undefined = $state();
let menuEl: HTMLElement | undefined = $state();
let active: ID | undefined = $state(); // the note whose card is current
let saved: { id: ID; label: string } | undefined = $state(); // a pen save, undoable for 6 s
let who: { id: ID; form: SpeakerForm } | undefined = $state(); // the note whose speaker is being set (V6)

function saveWho(e: SubmitEvent) {
  e.preventDefault();
  if (!who || !canSave) return;
  const { id, form } = who;
  session.write((doc) => setSpeaker(doc, id, speakerFromForm(form)));
  who = undefined;
}
let savedTimer: ReturnType<typeof setTimeout> | undefined;
let changing = $state(false);
let typedPage = $state('');
let typedProblem = $state('');
let panelEl: HTMLElement | undefined = $state();

const ref = $derived(
  session.version >= 0 ? (readSource(session.doc, sourceId)?.blobs[sha] as BlobRef | undefined) : undefined,
);
const source = $derived(session.version >= 0 ? readSource(session.doc, sourceId) : undefined);
// Every question has a pen. Read once per version: asking readQuestion per note works out every colour again each time.
const questions = $derived<Question[]>(session.version >= 0 ? listQuestions(session.doc) : []);
const questionById = $derived(new Map(questions.map((q) => [q.id, q])));
const pens = $derived([...questions].sort((a, b) => a.colour - b.colour));
const questionLabel = (q: Question) => `Q${q.colour}`;
// A pen whose question was deleted, in another tab, goes back to asking.
const penQuestion = $derived(questionById.get(pen));
$effect(() => {
  if (pen !== 'ask' && pen !== 'unsorted' && questions.length && !penQuestion) pen = 'ask';
});
const penName = $derived(
  pen === 'unsorted' ? strings.unsorted : penQuestion ? questionLabel(penQuestion) : strings.askEachTime,
);
// Ask each time, every question with its number key, and Unsorted. Changing it only affects what is highlighted after.
const penItems = $derived<(MenuItem | 'separator')[]>([
  { label: strings.askEachTime, title: strings.askEachTimeTip, checked: pen === 'ask', onselect: () => (pen = 'ask') },
  'separator',
  ...pens.map((q) => ({
    label: q.text,
    chip: { text: questionLabel(q), colour: q.colour },
    title: q.text,
    kbd: String(q.colour),
    checked: pen === q.id,
    onselect: () => (pen = q.id),
  })),
  ...(pens.length ? (['separator'] as const) : []),
  { label: strings.unsorted, icon: 'tray', title: strings.unsortedPenTip, checked: pen === 'unsorted', onselect: () => (pen = 'unsorted') },
]);
const penTarget = () => (pen === 'unsorted' ? undefined : pen);

const hashOf = (p: string[]) => sha256(new TextEncoder().encode(JSON.stringify(p)).buffer as ArrayBuffer);

// On every open the live text is hashed against the stored text (decision 0004). When they differ, the live text is
// mapped onto the stored text (design, Canonical page text), and only a text too far apart to map stops capture.
// A read-only tab still checks the text, so saved highlights draw; `off` only stops new notes.
async function onPages(live: string[], missing: 'fonts' | 'text' | null, pageLabels: string[] | null) {
  labels = pageLabels;
  total = live.length;
  extracted = live;
  const from = replaces;
  replaces = undefined;
  if (from && session.mode === 'writer' && readSource(session.doc, sourceId)?.blobs[from])
    session.write((doc) => replaceBlobRef(doc, sourceId, from, sha, pageLabels));
  if (received) return;
  // A page that failed to read and reads on Try again sends the whole text again.
  if (missing) {
    off = missing;
    return;
  }
  received = true;
  if (off === 'text') off = undefined;
  const stored = await getPageText(projectId, sha, EXTRACTOR);
  if (!stored) {
    if (session.mode !== 'writer') {
      off = 'readOnly';
      return;
    }
    await putPageText(projectId, sha, EXTRACTOR, live);
  }
  const text = stored ?? live;
  const textHash = await hashOf(text);
  if (textHash !== (await hashOf(live))) {
    aligned = align(live, text) ?? undefined;
    if (!aligned) {
      off = 'changed';
      return;
    }
  }
  // A file attached again after it was removed finds its text stored already; its reference gets it back.
  // After an extractor change the reference names the new text, which the notes re-anchored to it need in
  // a backup; an older tab leaves a newer one's text named.
  const current = readSource(session.doc, sourceId)?.blobs[sha];
  if (current && (current.pageText?.extractor ?? -1) < EXTRACTOR && session.mode === 'writer')
    session.write((doc) =>
      addBlobRef(doc, sourceId, { ...current, pageText: { extractor: EXTRACTOR, sha256: textHash } }),
    );
  pages = text;
  relocate(text);
  reader?.capture(); // a selection made while the text was being checked was dropped
}

// Notes whose words aren't at their stored place in this text, captured under an older extractor or from a file
// this one replaced, are found again in it (design, Re-anchor); a writer keeps where they landed. One that can't be
// found, or whose live words differ from the stored ones, keeps its quote and isn't drawn.
function relocate(text: string[]) {
  const found = new Map<ID, Selector[]>();
  const missing: typeof lost = [];
  for (const n of listNotes(session.doc, sourceId)) {
    const ev = n.evidence;
    const pageSel = ev?.selectors.find((x) => x.type === 'PageSelector');
    // A tab still on an older extractor leaves a newer one's notes as they are.
    if (!ev || ev.blob !== sha || pageSel?.type !== 'PageSelector' || pageSel.extractor > EXTRACTOR) continue;
    const anchor = anchorOf(ev.selectors);
    if (!anchor) continue; // typed from a scanned page: a page and no text
    const placed = reanchor(text, anchor);
    if (!placed || (aligned && placed.ranges.some((r) => !aligned?.toLive(placed.page, r))))
      missing.push({ id: n.id, quote: ev.quote, page: ev.locator?.label === 'page' ? ev.locator.value : undefined });
    else if (placed.how !== 'position' || pageSel.extractor < EXTRACTOR)
      found.set(n.id, selectorsAt(text, placed, EXTRACTOR));
  }
  moved = found;
  lost = missing;
  if (found.size && session.mode === 'writer')
    session.write((doc) => {
      for (const [id, selectors] of found) moveNote(doc, id, selectors, labels);
    });
}

// Where a note of this file sits now: its page and first offset, or nothing when it isn't drawn.
function placeOf(n: Note) {
  const selectors = moved.get(n.id) ?? n.evidence?.selectors ?? [];
  const pageSel = selectors.find((x) => x.type === 'PageSelector');
  if (n.evidence?.blob !== sha || pageSel?.type !== 'PageSelector' || pageSel.extractor !== EXTRACTOR) return;
  if (lost.some((l) => l.id === n.id)) return;
  const starts = selectors.flatMap((x) => (x.type === 'TextPositionSelector' ? [x.start] : []));
  return { page: pageSel.page, start: Math.min(...starts), selectors };
}

const toneOf = (n: Note): Tone => {
  const colour = n.primaryQuestionId && questionById.get(n.primaryQuestionId)?.colour;
  return colour ? (`q${colour}` as Tone) : 'unsorted';
};

const placed = $derived(
  session.version >= 0 && pages
    ? listNotes(session.doc, sourceId).flatMap((n) => {
        const at = placeOf(n);
        return at ? [{ note: n, ...at }] : [];
      })
    : [],
);
const inFile = $derived([...placed].sort((a, b) => a.page - b.page || a.start - b.start));
const onPage = $derived(inFile.filter((p) => p.page === view));

$effect(() => {
  if (!reader) return;
  const drawn: Highlight[] = placed.flatMap(({ note, page, selectors }) => {
    const tone = toneOf(note);
    // One position per range: a passage across a column break has several.
    // Stored offsets, drawn where the mapped live text has those words.
    return selectors.flatMap((x) => {
      const r = x.type === 'TextPositionSelector' && (aligned ? aligned.toLive(page, x) : x);
      return r ? [{ id: note.id, tone, page, start: r.start, end: r.end, ...(note.id === active && { active: true }) }] : [];
    });
  });
  reader.draw(drawn);
});

// The printed page for a physical one: the confirmed numbering, else the PDF's own label, else the number.
const offset = $derived(ref?.pageOffset);
const printedOf = (p: number) => (offset !== undefined ? String(p + offset) : labels?.[p - 1]?.trim() || String(p));

$effect(() => {
  if (!editingPage) pageField = printedOf(view);
});

// "47" is printed page 47; "pdf 52", or a number past the last printed page, is the physical page.
function gotoTyped() {
  const t = pageField.trim().toLowerCase();
  const pdf = /^pdf\s*(\d+)$/.exec(t);
  let n: number | undefined;
  if (pdf) n = Number(pdf[1]);
  else if (/^\d+$/.test(t)) {
    const v = Number(t);
    const byLabel = labels?.findIndex((l) => l.trim() === t);
    if (offset !== undefined && v - offset >= 1 && v - offset <= total) n = v - offset;
    else if (offset === undefined && byLabel !== undefined && byLabel >= 0) n = byLabel + 1;
    else n = v;
  } else {
    const byLabel = labels?.findIndex((l) => l.trim().toLowerCase() === t);
    if (byLabel !== undefined && byLabel >= 0) n = byLabel + 1;
  }
  if (n !== undefined && n >= 1 && n <= total) reader?.goto(n);
  pageField = printedOf(n && n <= total ? n : view);
}

function step(by: number) {
  const n = Math.min(Math.max(view + by, 1), total);
  if (n !== view) reader?.goto(n);
}

function zoomBy(dir: number) {
  const z = dir > 0 ? ZOOMS.find((s) => s > zoom) : ZOOMS.findLast((s) => s < zoom);
  if (z === undefined) return;
  zoom = z;
  reader?.zoom((z / 100) * 1.25);
}

function zoomTo(z: number) {
  zoom = z;
  reader?.zoom((z / 100) * 1.25);
}

function setWhite(w: boolean) {
  white = w;
  localStorage.setItem('quotato.pageColours', w ? 'white' : 'match');
}

// Pages follow the app's theme (UI plan, Dark pages); the theme is `data-theme` on <html>.
$effect(() => {
  if (!reader) return;
  const r = reader;
  const w = white;
  const send = () => r.look(document.documentElement.dataset.theme === 'dark', w);
  send();
  const watch = new MutationObserver(send);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => watch.disconnect();
});

const canSave = $derived(session.mode === 'writer' && !!pages && !off);

// A selection in the live text, moved onto the stored words. Text only the live copy has can't be saved.
function toStored(s: Selection, stored: string[]): Selection | undefined {
  if (!aligned) return s;
  const ranges = s.ranges.flatMap((r) => aligned?.toStored(s.page, r) ?? []);
  const t = stored[s.page - 1] ?? '';
  const first = ranges[0];
  const last = ranges.at(-1);
  if (ranges.length !== s.ranges.length || !first || !last) return;
  return {
    ...s,
    ranges,
    exact: ranges.map((r) => t.slice(r.start, r.end)).join('\n'),
    prefix: t.slice(Math.max(0, first.start - CONTEXT), first.start),
    suffix: t.slice(last.end, last.end + CONTEXT),
  };
}

function onSelection(live: Selection) {
  // A selection that fails its checks replaces the last good one: Enter has nothing to save.
  pending = undefined;
  if (!pages || !extracted || off) return;
  // R7: the quote and its context must be exactly the live text at those offsets, and the stored text once mapped.
  if (!checkSelection(live, extracted)) return closeMenu();
  const s = toStored(live, pages);
  if (!s || !checkSelection(s, pages)) return closeMenu();
  pending = s;
  if (refinding) {
    if (s.point) refind(refinding, s);
    return;
  }
  // A keyboard selection waits for Enter; a double-clicked word is often a lookup.
  if (!s.point || s.word) return;
  if (pen !== 'ask' && canSave) save(s, penTarget(), true);
  else openMenu(s);
}

// Above the selection, centred on where the mouse let go, below it only when there's no room above. Kept
// in the frame: a keyboard selection can run past its edges.
function openMenu(s: Selection) {
  const frame = reader?.frame.getBoundingClientRect();
  if (!frame) return;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const x = clamp(frame.left + (s.point?.x ?? s.rect.x + s.rect.w / 2), frame.left + 160, frame.right - 160);
  const below = s.rect.y < 56;
  const y = below
    ? clamp(frame.top + s.rect.y + s.rect.h + 8, frame.top + 8, frame.bottom - 48)
    : clamp(frame.top + s.rect.y - 8, frame.top + 48, frame.bottom - 8);
  menu = { s, x, y, below };
  tick().then(fitMenu);
}

// Its width is known once it is drawn (a menu with eight questions is wider than one with three): kept in the frame.
function fitMenu() {
  const frame = reader?.frame.getBoundingClientRect();
  if (!menu || !menuEl || !frame) return;
  const half = menuEl.offsetWidth / 2 + 8;
  menu.x = Math.min(Math.max(menu.x, frame.left + half), frame.right - half);
}

function closeMenu() {
  menu = undefined;
}

// After the menu leaves: the reader gets focus back, its selection collapsed to the end.
function backToReader() {
  closeMenu();
  tick().then(() => reader?.focus());
}

const selectorsOf = (s: Selection): Selector[] => [
  { type: 'PageSelector', page: s.page, extractor: EXTRACTOR },
  ...s.ranges.map((r) => ({ type: 'TextPositionSelector' as const, start: r.start, end: r.end })),
  { type: 'TextQuoteSelector', exact: s.exact, prefix: s.prefix, suffix: s.suffix },
];

// A lost note takes the passage the student selected for it; its quote stays as they saved it.
function refind(id: ID, s: Selection) {
  if (!canSave) return;
  session.write((doc) => moveNote(doc, id, selectorsOf(s), labels));
  lost = lost.filter((l) => l.id !== id);
  refinding = undefined;
  pending = undefined;
  active = id;
  reader?.focus();
}

// Kept with its quote and page, no longer tied to a place in the file.
function keepAsNote(id: ID) {
  session.write((doc) => moveNote(doc, id, []));
  lost = lost.filter((l) => l.id !== id);
  if (refinding === id) refinding = undefined;
}

function show(line: string) {
  notice = line;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice = ''), 2000);
}

// A scanned page has no text to select, so its quote is typed; the page is filled in.
function saveTyped(e: SubmitEvent) {
  e.preventDefault();
  const quote = typedQuote.trim();
  if (!quote || session.mode !== 'writer') return;
  const p = typing ?? view;
  // Its page alone, so the page number follows a confirmed numbering as a highlight's does.
  const selectors: Selector[] = [{ type: 'PageSelector', page: p, extractor: EXTRACTOR }];
  session.write((doc) =>
    createNote(doc, {
      sourceId,
      evidence: { quote, selectors, locator: { label: 'page', value: printedOf(p) }, blob: sha },
    }),
  );
  typing = undefined;
  typedQuote = '';
  show(strings.savedTo(strings.unsorted));
}

// Down, so a clip refused for 1.0 MB never reads "1.0 MB left".
const megabytes = (left: number) => `${(Math.floor((Math.max(0, left) / 2 ** 20) * 10) / 10).toFixed(1)} MB`;

function startClip() {
  clipProblem = '';
  clipping = true;
  reader?.clip(true);
}

function stopClip() {
  clipping = false;
  reader?.clip(false);
}

function dropClip() {
  if (clip) URL.revokeObjectURL(clip.url);
  clip = undefined;
  clipText = '';
}

// A crop arrives from the frame, which has left clipping. It goes no further when the backup has no room for it.
async function onClipped(p: number, rect: [number, number, number, number], png: ArrayBuffer) {
  if (!clipping || p > total) return; // not asked for, or a page the file doesn't have
  clipping = false;
  dropClip();
  return inLine(async () => {
    const { left } = await backupRoom(session);
    // The reference adds a little to the project data too.
    if (png.byteLength + 4096 > left) return void (clipProblem = strings.noRoomClip(megabytes(left)));
    clip = { page: p, rect, png, url: URL.createObjectURL(new Blob([png], { type: 'image/png' })) };
  });
}

// The picture is stored before the note that refers to it. The quote is what the student typed the clip says, so copies
// and the bibliography use it as for any note.
function saveClip(e: SubmitEvent) {
  e.preventDefault();
  const c = clip;
  const quote = clipText.trim();
  if (!c || !quote || session.mode !== 'writer') return;
  return inLine(async () => {
    const { left } = await backupRoom(session);
    if (c.png.byteLength + new TextEncoder().encode(quote).length + 4096 > left) {
      dropClip();
      return void (clipProblem = strings.noRoomClip(megabytes(left)));
    }
    await session.track(async () => {
      const image = await putBlob(projectId, c.png, 'image/png', strings.clipFile(printedOf(c.page)));
      // Left the project mid-store: the bytes stay, unreferenced, and nothing is written.
      if (session.closed) return;
      session.write((doc) =>
        createNote(doc, {
          sourceId,
          evidence: {
            quote,
            selectors: [{ type: 'PageSelector', page: c.page, extractor: EXTRACTOR }],
            locator: { label: 'page', value: printedOf(c.page) },
            blob: sha,
            clip: { page: c.page, rect: c.rect, image },
          },
        }),
      );
    });
    dropClip();
    show(strings.savedTo(strings.unsorted));
  });
}

function unlock(e: SubmitEvent) {
  e.preventDefault();
  if (!passwordField) return;
  passwords.set(sha, passwordField);
  reader?.password(passwordField);
  locked = undefined;
  passwordField = '';
}

// The new file is read in place of the damaged one, which goes once it has opened. Notes and the source stay.
async function replace(e: Event & { currentTarget: HTMLInputElement }) {
  const file = e.currentTarget.files?.[0];
  if (!file || session.mode !== 'writer') return;
  // The file's reference adds a little to the project data too.
  const { left } = await backupRoom(session);
  if (file.size + 4096 > left) {
    problem = strings.noRoom(`${Math.max(0, left / 2 ** 20).toFixed(1)} MB`);
    return;
  }
  const added = await attachBlob(session, sourceId, file);
  // The page reads its file once, so a new one is a new page.
  const then = added.sha256 === sha ? '' : `&replaces=${sha}`;
  location.assign(`/p/read/?id=${projectId}&source=${sourceId}&file=${added.sha256}${then}`);
}

function save(s: Selection, questionId: ID | undefined, fromPen = false) {
  const current = ref;
  if (!current || !pages || !canSave) return;
  // Until the numbering is confirmed, a note takes the PDF's label for its page ("xii" too).
  const value = printedOf(s.page);
  let id = '';
  session.write((doc) => {
    id = createNote(doc, {
      sourceId,
      evidence: {
        quote: s.exact,
        selectors: selectorsOf(s),
        locator: { label: 'page', value },
        blob: sha,
      },
    });
    if (questionId) fileNote(doc, id, questionId);
  });
  pending = undefined;
  active = id;
  if (fromPen) {
    const q = questionId ? questionById.get(questionId) : undefined;
    clearTimeout(savedTimer);
    saved = { id, label: q ? questionLabel(q) : strings.unsorted };
    savedTimer = setTimeout(() => (saved = undefined), 6000);
  }
  backToReader();
}

function undo(id: ID) {
  session.write((doc) => tombstone(doc, 'note', id));
  saved = undefined;
  if (active === id) active = undefined;
}

// Filed under that question only, or under none for Unsorted.
function moveTo(n: Note, questionId: ID | undefined) {
  session.write((doc) => {
    if (questionId) {
      fileNote(doc, n.id, questionId);
      setPrimaryQuestion(doc, n.id, questionId);
    }
    for (const q of filedUnder(doc, n)) if (q !== questionId) unfileNote(doc, n.id, q);
  });
}


function onKey(key: string) {
  if (key === 'Enter') {
    if (!pending) return;
    if (refinding) return refind(refinding, pending);
    if (pen !== 'ask' && canSave) return save(pending, penTarget(), true);
    openMenu(pending);
    tick().then(() => menuEl?.querySelector<HTMLElement>('button')?.focus());
  } else if (key === 'Escape') {
    if (clipping) stopClip();
    else if (menu) backToReader();
    else if (refinding) refinding = undefined;
    else pen = 'ask';
  } else {
    const q = pens.find((p) => p.colour === Number(key));
    if (!q) return;
    if (menu) save(menu.s, q.id);
    else pen = q.id;
  }
}

function showNote(n: Note, p: number) {
  active = n.id;
  reader?.goto(p, n.id);
}

// The previous or next highlight in the file from the current one, or from the page in view.
function stepHighlight(dir: number) {
  const i = inFile.findIndex((p) => p.note.id === active);
  const from =
    i >= 0 ? i : dir > 0 ? inFile.findIndex((p) => p.page > view) - 1 : inFile.findIndex((p) => p.page >= view);
  const to = inFile[i >= 0 ? i + dir : dir > 0 ? from + 1 : (from < 0 ? inFile.length : from) - 1];
  if (to) showNote(to.note, to.page);
}

// The first capture in a file asks once whether its page numbering is right (ui-plan.md, Capture).
const asking = $derived(
  offset === undefined && canSave
    ? [...placed].sort((a, b) => (a.note.createdAt < b.note.createdAt ? 1 : -1))[0]
    : undefined,
);

function confirmNumbering(physical: number, printed: number) {
  session.write((doc) => confirmPages(doc, sourceId, sha, printed - physical, labels));
  changing = false;
}

function confirmTyped(physical: number) {
  const t = typedPage.trim();
  if (!/^\d+$/.test(t) || !Number.isSafeInteger(Number(t))) {
    typedProblem = strings.confirmWholeNumber;
    return;
  }
  typedProblem = '';
  confirmNumbering(physical, Number(t));
}

// Taking the project over from another tab: start over, so the text check runs as the writer.
let wasReader = session.mode === 'reader';
$effect(() => {
  if (session.mode === 'writer' && wasReader) location.reload();
  wasReader = session.mode === 'reader';
});

// Apart from the reader below, so losing the lock to another tab turns capture off without reloading the file.
$effect(() => {
  if (session.mode === 'reader') off = 'readOnly';
});

// The menu closes on a click anywhere outside it; one inside the frame comes as `clear` from the reader.
$effect(() => {
  if (!menu) return;
  const outside = (e: PointerEvent) => {
    if (!menuEl?.contains(e.target as Node)) closeMenu();
  };
  addEventListener('pointerdown', outside);
  return () => removeEventListener('pointerdown', outside);
});

$effect(() => {
  if (!host) return;
  const el = host;
  let stopped = false;
  (async () => {
    // Test hook: e2e reads capture state through this, beside the layout's.
    Object.assign((window as unknown as { quotato: object }).quotato, {
      state: () => ({ pages: pages?.length, off }),
    });
    const bytes = await getBytes(projectId, sha);
    if (!bytes) {
      problem = strings.fileMissing;
      return;
    }
    const fail = (e: unknown) => (problem = e instanceof Error ? e.message : String(e));
    const r = await startReader(el, {
      pages: (live, missing, labels) => void onPages(live, missing, labels).catch(fail),
      selection: onSelection,
      clear: () => {
        pending = undefined;
        closeMenu();
      },
      view: (p) => (view = p),
      scale: (s) => (zoom = Math.round((s / 1.25) * 100)),
      highlight: (id) => {
        active = id;
        tick().then(() =>
          panelEl?.querySelector(`[data-note="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }),
        );
      },
      key: onKey,
      password: (wrong) => {
        const known = passwords.get(sha);
        if (known !== undefined && !wrong) return reader?.password(known);
        passwords.delete(sha);
        locked = { wrong };
      },
      unreadable: () => (unreadable = true),
      notice: (kind, p) => {
        if (kind === 'clip') clipping = false; // the frame leaves clipping when a crop fails
        show(kind === 'long' ? strings.longQuote : kind === 'clip' ? strings.clipFailed : strings.stoppedAt(printedOf(p)));
      },
      clipped: (p, rect, png) => void onClipped(p, rect, png).catch((e: unknown) => (problem = e instanceof Error ? e.message : String(e))),
      error: (m) => {
        clipping = false; // a clip the app refused leaves the frame waiting for none
        problem = m;
      },
    });
    if (stopped) return r.destroy();
    reader = r;
    r.open(bytes);
  })().catch((e: unknown) => (problem = e instanceof Error ? e.message : String(e)));
  return () => {
    stopped = true;
    dropClip();
    reader?.destroy();
    delete (window as unknown as { quotato: { state?: unknown } }).quotato.state;
  };
});

const questionOf = (n: Note) => (n.primaryQuestionId ? questionById.get(n.primaryQuestionId) : undefined);

// A card names its own question, so this line is only for a busy page: the biggest few, the rest counted.
const onPageParts = $derived(
  named(
    [...pens, undefined].map((q) => ({
      key: q?.id ?? 'unsorted',
      label: q ? questionLabel(q) : strings.unsorted,
      colour: q?.colour,
      count: onPage.filter((p) => questionOf(p.note) === q).length,
    })),
    4,
  ),
);

// The file's highlights by question, Unsorted first as in the sidebar; only built while the rail shows them.
const fileParts = $derived.by<Part[]>(() => {
  if (tab !== 'file') return [];
  const by = new Map<string, typeof inFile>();
  for (const e of inFile) {
    const key = questionOf(e.note)?.id ?? 'unsorted';
    by.set(key, [...(by.get(key) ?? []), e]);
  }
  const unsorted = by.get('unsorted');
  return [
    ...(unsorted ? [{ key: 'unsorted', colour: undefined, label: strings.unsorted, entries: unsorted }] : []),
    ...pens.flatMap((q) => {
      const entries = by.get(q.id);
      return entries ? [{ key: q.id, colour: q.colour, label: q.text, entries }] : [];
    }),
  ];
});

const printed = $derived(printedOf(view));
// The field shows the book's own page when the file has numbering; the file's own count goes beside it.
const numbered = $derived(printed !== String(view));
const pageTip = $derived(numbered ? strings.pageTipBoth(printed, view) : strings.pageTipFile(view, total));

// The board's line under the title: who, what kind, when, and the file.
const byline = $derived(source ? (ref ? strings.readByline(meta(source), ref.name) : meta(source)) : '');
</script>

<svelte:head><title>{strings.screenTitle(strings.read)}</title></svelte:head>

<div class="rd">
  <div class="tb">
    <a class="q-btn q-btn--ghost q-btn--icon" href={`/p/sources/?id=${projectId}`} aria-label={strings.backToSources} {@attach tooltip(strings.backToSources)}>
      <Icon name="caret-left" />
    </a>
    <div class="tb-title">
      <h1>{source ? heading(source) : strings.pickFile}</h1>
      {#if byline}<span>{byline}</span>{/if}
    </div>
    {#if total}
      <div class="pg" role="group" aria-label={strings.pageGroup}>
        <Button size="sm" variant="ghost" icon="caret-up" label={strings.previousPage} disabled={view <= 1} onclick={() => step(-1)} />
        <span class="pg-at" {@attach tooltip(pageTip)}>
          <input
            aria-label={strings.pageField}
            bind:value={pageField}
            onfocus={() => (editingPage = true)}
            onblur={() => {
              editingPage = false;
              pageField = printedOf(view);
            }}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                gotoTyped();
                (e.currentTarget as HTMLInputElement).select();
              }
            }}
          />
          <span class="cap">{numbered ? strings.pdfPageOf(view, total) : strings.ofTotal(total)}</span>
        </span>
        <Button size="sm" variant="ghost" icon="caret-down" label={strings.nextPage} disabled={view >= total} onclick={() => step(1)} />
      </div>
      <Menu
        label={strings.zoomLevel(zoom)}
        align="end"
        items={[
          { label: strings.zoomIn, icon: 'plus', disabled: zoom >= (ZOOMS.at(-1) ?? 0), onselect: () => zoomBy(1) },
          { label: strings.zoomOut, icon: 'minus', disabled: zoom <= (ZOOMS[0] ?? 0), onselect: () => zoomBy(-1) },
          'separator',
          { label: strings.actualSize, checked: zoom === 100, onselect: () => zoomTo(100) },
        ]}
      >
        {#snippet trigger(props)}
          <button {...props} type="button" class="q-btn q-btn--ghost q-btn--sm zoom" aria-label={strings.zoomLevel(zoom)}>
            <span aria-live="polite">{zoom}%</span><Icon name="caret-down" />
          </button>
        {/snippet}
      </Menu>
    {/if}
    <Menu label={strings.highlightInto(penName)} align="end" items={penItems}>
      {#snippet trigger(props)}
        <button {...props} type="button" class="q-btn q-btn--secondary pen" aria-label={strings.highlightInto(penName)} {@attach penQuestion ? tooltip(penQuestion.text) : null}>
          <Icon name="highlighter" />
          {#if penQuestion}<Chip colour={penQuestion.colour}>{questionLabel(penQuestion)}</Chip>{:else}<span>{penName}</span>{/if}
          <Icon name="caret-down" />
        </button>
      {/snippet}
    </Menu>
    <Menu
      label={strings.pageColours}
      align="end"
      items={[
        { label: strings.pagesMatchTheme, ...(!white && { icon: 'check' as const }), onselect: () => setWhite(false) },
        { label: strings.pagesWhite, ...(white && { icon: 'check' as const }), onselect: () => setWhite(true) },
      ]}
    >
      {#snippet trigger(props)}
        <Button {...props} variant="ghost" icon="dots-three" label={strings.pageColours} />
      {/snippet}
    </Menu>
  </div>

  <div class="body">
    <div class="well">
      {#if problem}<p class="banner" role="alert">{problem}</p>{/if}
      {#if off === 'changed' || off === 'fonts' || off === 'text'}
        <div class="bar" role="status">
          <Icon name="warning" />
          <span>{strings.captureOff[off]}</span>
          {#if off === 'changed'}
            <Button size="sm" variant="ghost" aria-expanded={why} onclick={() => (why = !why)}>{strings.why}</Button>
          {/if}
        </div>
        {#if why && off === 'changed'}<p class="why">{strings.whyChanged}</p>{/if}
      {:else if extracted && !extracted[view - 1]?.trim()}
        <div class="bar" role="status">
          <Icon name="image" />
          <span>{strings.scanned}</span>
          {#if session.mode === 'writer' && !typing && !clipping && !clip}
            <Button size="sm" variant="secondary" onclick={startClip}>{strings.clipRegion}</Button>
            <Button size="sm" variant="secondary" onclick={() => (typing = view)}>{strings.typeNote}</Button>
          {/if}
        </div>
        {#if typing}
          <form class="typed-note" onsubmit={saveTyped}>
            <!-- svelte-ignore a11y_autofocus -->
            <textarea rows="3" aria-label={strings.typedQuote} placeholder={strings.typedQuote} bind:value={typedQuote} autofocus required></textarea>
            <div class="row">
              <span class="cap">p. {printedOf(typing)}</span>
              <Button variant="ghost" size="sm" onclick={() => (typing = undefined)}>{strings.cancel}</Button>
              <Button size="sm" type="submit">{strings.saveTyped}</Button>
            </div>
          </form>
        {/if}
      {/if}
      {#if clipping}
        <div class="bar" role="status">
          <Icon name="image" />
          <span>{strings.clipHelp}</span>
          <Button size="sm" variant="ghost" onclick={stopClip}>{strings.cancel}</Button>
        </div>
      {/if}
      {#if clipProblem}<p class="banner" role="alert">{clipProblem}</p>{/if}
      {#if clip}
        <form class="typed-note" onsubmit={saveClip}>
          <img class="preview" src={clip.url} alt={strings.clipAlt(printedOf(clip.page))} />
          <!-- svelte-ignore a11y_autofocus -->
          <textarea rows="3" aria-label={strings.typedQuote} placeholder={strings.typedQuote} bind:value={clipText} autofocus required></textarea>
          <div class="row">
            <span class="cap">p. {printedOf(clip.page)}</span>
            <Button variant="ghost" size="sm" onclick={dropClip}>{strings.cancel}</Button>
            <Button size="sm" type="submit">{strings.saveTyped}</Button>
          </div>
        </form>
      {/if}
      <div class="stage">
        {#if ref}<div class="reader-host" bind:this={host}></div>{/if}
        {#if locked}
          <form class="msg" onsubmit={unlock}>
            <Icon name="lock" />
            <b>{strings.locked}</b>
            <p>{strings.lockedHelp}</p>
            <!-- svelte-ignore a11y_autofocus -->
            <Field label={strings.password} hideLabel type="password" placeholder="Password" bind:value={passwordField} autofocus />
            {#if locked.wrong}<p class="q-hint" role="alert">{strings.wrongPassword}</p>{/if}
            <div class="row">
              <Button size="sm" variant="primary" type="submit">{strings.open}</Button>
              <a class="q-btn q-btn--ghost q-btn--sm" href={`/p/sources/?id=${projectId}`}>{strings.backToSources}</a>
            </div>
          </form>
        {:else if unreadable}
          <div class="msg" role="alert">
            <Icon name="file-x" />
            <b>{strings.unreadable}</b>
            <p>{strings.unreadableHelp}</p>
            <div class="row">
              {#if session.mode === 'writer'}
                <label class="q-btn q-btn--secondary q-btn--sm q-upload">
                  {strings.replaceFile}
                  <input type="file" accept="application/pdf,.pdf" aria-label={strings.replaceFile} onchange={replace} />
                </label>
              {/if}
              <a class="q-btn q-btn--ghost q-btn--sm" href={`/p/sources/?id=${projectId}`}>{strings.backToSources}</a>
            </div>
          </div>
        {/if}
        <div class="notes">
          {#if notice}<p class="notice q-enter" role="status">{notice}</p>{/if}
          {#if saved}
            <p class="toast q-enter" role="status">
              {strings.savedTo(saved.label)}
              <Button size="sm" variant="ghost" onclick={() => saved && undo(saved.id)}>{strings.undo}</Button>
            </p>
          {/if}
        </div>
      </div>
    </div>

    <aside class="side" aria-label={strings.readRail} bind:this={panelEl}>
      <div class="side-head">
        <div class="tabs" role="tablist" aria-label={strings.readRail}>
          {#each [['page', strings.onThisPage, onPage.length], ['file', strings.inFileTab, inFile.length]] as const as [id, name, n] (id)}
            <button
              type="button"
              role="tab"
              id="rail-tab-{id}"
              aria-selected={tab === id}
              aria-controls="rail-panel"
              tabindex={tab === id ? 0 : -1}
              onclick={() => (tab = id)}
              onkeydown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  tab = id === 'page' ? 'file' : 'page';
                  tick().then(() => document.getElementById(`rail-tab-${tab}`)?.focus());
                }
              }}
            >
              {name}{#if n}<span class="n">{n}</span>{/if}
            </button>
          {/each}
        </div>
        <Button size="sm" variant="ghost" icon="caret-up" label={strings.previousHighlight} disabled={!inFile.length} onclick={() => stepHighlight(-1)} />
        <Button size="sm" variant="ghost" icon="caret-down" label={strings.nextHighlight} disabled={!inFile.length} onclick={() => stepHighlight(1)} />
      </div>
      <div class="side-list" id="rail-panel" role="tabpanel" aria-labelledby="rail-tab-{tab}">
        {#if lost.length}
          <section class="lost" aria-label={strings.notesLost(lost.length)}>
            <span class="cap">{strings.notesLost(lost.length)}</span>
            {#each lost as l (l.id)}
              <blockquote>“{l.quote.length > 140 ? `${l.quote.slice(0, 140)}…` : l.quote}”{#if l.page}{' '}<span class="cap">{strings.pageLabel(l.page)}</span>{/if}</blockquote>
              {#if refinding === l.id}
                <div class="row">
                  <span class="cap grow" role="status">{strings.findAgainHelp}</span>
                  <Button size="sm" variant="ghost" onclick={() => (refinding = undefined)}>{strings.cancel}</Button>
                </div>
              {:else}
                <div class="row">
                  <Button size="sm" variant="secondary" disabled={!canSave} onclick={() => (refinding = l.id)}>{strings.findAgain}</Button>
                  <Button size="sm" variant="ghost" disabled={session.mode !== 'writer'} onclick={() => keepAsNote(l.id)}>{strings.keepAsNote}</Button>
                </div>
              {/if}
            {/each}
          </section>
        {/if}
        {#if asking}
          {@const p = asking.page}
          {@const suggestion = printedOf(p)}
          {@const labelled = !!labels?.[p - 1]?.trim()}
          <div class="confirm">
            <b>{strings.confirmPage(suggestion)}</b>
            <span class="cap">{labelled ? strings.confirmPageLabelled(p, suggestion) : strings.confirmPagePlain}</span>
            {#if changing}
              <form
                class="row"
                onsubmit={(e) => {
                  e.preventDefault();
                  confirmTyped(p);
                }}
              >
                <!-- svelte-ignore a11y_autofocus -->
                <input class="typed" aria-label={strings.printedPage} bind:value={typedPage} autofocus />
                <Button size="sm" variant="secondary" type="submit">{strings.confirm}</Button>
              </form>
              {#if typedProblem}<span class="cap" role="alert">{typedProblem}</span>{/if}
            {:else}
              <div class="row">
                {#if /^\d+$/.test(suggestion)}
                  <Button size="sm" variant="secondary" onclick={() => confirmNumbering(p, Number(suggestion))}>
                    {strings.yesPage(suggestion)}
                  </Button>
                {/if}
                <Button
                  size="sm"
                  variant="ghost"
                  onclick={() => {
                    typedPage = /^\d+$/.test(suggestion) ? suggestion : '';
                    changing = true;
                  }}>{strings.changePage}</Button
                >
              </div>
            {/if}
          </div>
        {/if}
        {#if tab === 'file'}
          {#if inFile.length}
            <Highlights parts={fileParts} {active} printed={printedOf} onshow={(e) => showNote(e.note, e.page)} />
          {:else if pages}
            <p class="cap empty">{strings.noneInFile}</p>
          {/if}
        {:else}
          {#if onPage.length > 3 && onPageParts.named.length > 1}
            <div class="counts">
              {#each onPageParts.named as part (part.key)}
                <Chip colour={part.colour}>{strings.chipCount(part.label, part.count)}</Chip>
              {/each}
              {#if onPageParts.more}<span class="cap">{strings.moreParts(onPageParts.more)}</span>{/if}
            </div>
          {/if}
          {#each onPage as { note: n, page: p } (n.id)}
            {@const q = questionOf(n)}
            {@const long = (n.evidence?.quote.length ?? 0) > 200}
            <article class="hcard" data-note={n.id} aria-current={active === n.id}>
              <div class="top">
                <span class="who" {@attach q ? tooltip(q.text) : null}><Chip colour={q?.colour}>{q ? questionLabel(q) : strings.unsorted}</Chip></span>
                <Menu
                  label={strings.noteActions}
                  align="end"
                  items={[
                    ...[undefined, ...pens].map((t) => ({
                      label: strings.moveTo(t ? `${questionLabel(t)}: ${t.text}` : strings.unsorted),
                      disabled: !canSave || (t ? filedUnder(session.doc, n).length === 1 && n.primaryQuestionId === t.id : !filedUnder(session.doc, n).length),
                      onselect: () => moveTo(n, t?.id),
                    })),
                    'separator' as const,
                    { label: strings.whoSaidIt, disabled: !canSave, onselect: () => (who = { id: n.id, form: speakerForm(n.speaker) }) },
                    // Chicago offers both notes on every copy (V6); MLA and APA have one citation.
                    ...(parenthetical(list.style) ? [undefined] : [true, false]).map((full) => ({
                      label: full === undefined ? strings.copyWithCitation : full ? strings.copyFullNote : strings.copyShortNote,
                      icon: 'copy' as const,
                      onselect: () =>
                        list.copyNote(sourceId, n.id, n.evidence?.quote ?? '', { full }),
                    })),
                    { label: strings.deleteNote, icon: 'trash' as const, disabled: !canSave, onselect: () => undo(n.id) },
                  ]}
                >
                  {#snippet trigger(props)}
                    <Button {...props} size="sm" variant="ghost" icon="dots-three" label={strings.noteActions} />
                  {/snippet}
                </Menu>
              </div>
              {#if n.evidence?.clip}
                <ClipImage projectId={projectId} sha={n.evidence.clip.image.sha256} alt={strings.clipAlt(n.evidence.locator?.value ?? String(p))} />
              {/if}
              <button type="button" class={['quote', long && !longQuotes[n.id] && 'clamped']} title={strings.showOnPage} onclick={() => showNote(n, p)}>
                “{n.evidence?.quote}”
              </button>
              {#if long}
                <Button size="sm" variant="ghost" flush aria-expanded={!!longQuotes[n.id]} onclick={() => (longQuotes[n.id] = !longQuotes[n.id])}>
                  {longQuotes[n.id] ? strings.showLess : strings.showMoreQuote}
                </Button>
              {/if}
              {#if who?.id === n.id}
                <form class="q-form" onsubmit={saveWho}>
                  <SpeakerFields bind:value={who.form} />
                  <div class="q-form__actions">
                    <Button size="sm" variant="ghost" onclick={() => (who = undefined)}>{strings.cancel}</Button>
                    <Button size="sm" variant="primary" type="submit">{strings.save}</Button>
                  </div>
                </form>
              {:else if n.speaker}
                <p class="cap">{strings.saidByName(unescapeText(n.speaker.name))}</p>
              {/if}
              {#if n.thinking?.text}<p class="q-mini-note__thought">{n.thinking.text}</p>{/if}
            </article>
          {:else}
            {#if pages}
              <div class="quiet">
                <p class="cap">{strings.noneOnPage}</p>
                {#if inFile.length}
                  <Button size="sm" variant="ghost" flush icon="caret-right" onclick={() => (tab = 'file')}>{strings.inThisFile(inFile.length)}</Button>
                {/if}
              </div>
            {/if}
          {/each}
        {/if}
      </div>
      {#if tab === 'file' && inFile.length}
        <div class="side-foot">
          <a class="q-btn q-btn--ghost q-btn--sm" href={`/p/notes/?id=${projectId}&by=source&source=${sourceId}`}>{strings.openInNotes}</a>
        </div>
      {/if}
    </aside>
  </div>
</div>

{#if menu}
  <div
    class="q-selmenu selmenu"
    class:below={menu.below}
    role="menu"
    aria-label={strings.saveSelection}
    tabindex="-1"
    style:left="{menu.x}px"
    style:top="{menu.y}px"
    bind:this={menuEl}
    onkeydown={(e) => {
      const all = [...(menuEl?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        backToReader();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        all[(i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length]?.focus();
      } else if (/^[1-8]$/.test(e.key) && Number(e.key) <= MAX_QUESTIONS) onKey(e.key);
    }}
  >
    <button type="button" role="menuitem" disabled={!canSave} onclick={() => menu && save(menu.s, undefined)}>
      <Icon name="tray" />{strings.unsorted}
    </button>
    {#if pens.length}
      <span class="q-selmenu__sep"></span>
      <div class="q-selmenu__qs">
        {#each pens as q (q.id)}
          <button
            type="button"
            role="menuitem"
            title={strings.saveUnder(`${questionLabel(q)}: ${q.text}`, q.colour)}
            disabled={!canSave}
            onclick={() => menu && save(menu.s, q.id)}
          >
            <Chip colour={q.colour}>{questionLabel(q)}</Chip>
          </button>
        {/each}
      </div>
    {/if}
    <span class="q-selmenu__sep"></span>
    <div class="q-selmenu__copy">
      {#each parenthetical(list.style) ? [undefined] : [true, false] as full (String(full))}
        <button
          type="button"
          role="menuitem"
          onclick={() => {
            if (!menu) return;
            list.copyNote(sourceId, 'selection', menu.s.exact, { locator: { label: 'page', value: printedOf(menu.s.page) }, full });
            backToReader();
          }}
        >
          <Icon name="copy" />{full === undefined ? strings.copy : full ? strings.copyFullNote : strings.copyShortNote}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .rd { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .tb { display: flex; align-items: center; gap: var(--space-3); height: var(--toolbar-h); padding: 0 var(--space-3) 0 var(--space-4); border-bottom: 1px solid var(--separator); flex: none; }
  .tb-title { flex: 1; min-width: 0; }
  .tb-title h1 { margin: 0; font: var(--text-heading); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tb-title span { display: block; font: var(--text-caption); color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cap { font: var(--text-caption); color: var(--ink-2); }
  .pg { display: flex; align-items: center; gap: 2px; height: var(--control-h); padding: 0 var(--space-1); border-radius: var(--radius-sm); box-shadow: inset 0 0 0 1px var(--separator); }
  .pg-at { display: inline-flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-1); white-space: nowrap; }
  .pg input { all: unset; width: 40px; height: 24px; text-align: center; border-radius: var(--radius-xs); background: var(--field); box-shadow: inset 0 0 0 1px var(--border-control); font: var(--text-label); }
  .pg input:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .zoom { gap: 2px; }
  .pen { gap: var(--space-2); }
  .body { flex: 1; display: flex; min-height: 0; }
  .well { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--surface-sunken); border-bottom-left-radius: var(--radius-md); overflow: hidden; }
  .banner { margin: 0; padding: var(--space-2) var(--space-4); font: var(--text-body); background: var(--finding-bg); color: var(--finding); border-bottom: 1px solid var(--separator); }
  .stage { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .reader-host { flex: 1; min-height: 0; }
  .bar { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); background: var(--surface); box-shadow: 0 1px 0 var(--separator); font: var(--text-label); color: var(--ink-1); z-index: 1; }
  .bar > span { flex: 1; min-width: 0; }
  .bar > :global(.q-icon) { color: var(--finding); }
  .why { margin: 0; padding: 0 var(--space-3) var(--space-3); background: var(--surface); font: var(--text-small); color: var(--ink-2); border-bottom: 1px solid var(--separator); }
  .typed-note { display: grid; gap: var(--space-2); padding: var(--space-3); background: var(--surface); border-bottom: 1px solid var(--separator); }
  .typed-note .preview { display: block; max-width: 100%; max-height: 160px; justify-self: start; background: var(--paper); border-radius: var(--radius-xs); box-shadow: var(--ring); }
  .typed-note .row, .msg .row, .lost .row { display: flex; align-items: center; gap: var(--space-2); }
  .typed-note .cap { flex: 1; }
  .msg { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 280px; background: var(--surface-raised); border-radius: var(--radius-md); box-shadow: var(--ring); padding: var(--space-4); display: grid; gap: var(--space-2); }
  .msg b { font: var(--text-headline); color: var(--ink-1); }
  .msg p { margin: 0; font: var(--text-small); color: var(--ink-2); }
  .msg > :global(.q-icon) { color: var(--ink-2); }
  .notes { position: absolute; left: 50%; bottom: var(--space-4); transform: translateX(-50%); display: grid; justify-items: center; gap: var(--space-2); pointer-events: none; }
  .notice, .toast { margin: 0; padding: var(--space-2) var(--space-3); background: var(--ink-1); color: var(--surface); font: var(--text-label); border-radius: var(--radius-sm); white-space: nowrap; box-shadow: var(--popover); }
  .toast { display: flex; align-items: center; gap: var(--space-2); padding-inline-end: var(--space-1); pointer-events: auto; }
  .toast :global(.q-btn) { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
  .toast :global(.q-btn:hover) { background: none; }
  .lost, .confirm { background: var(--surface-sunken); border-radius: var(--radius-md); padding: var(--space-3); display: grid; gap: var(--space-2); }
  .lost blockquote { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); background: var(--surface); font: var(--text-quote-compact); color: var(--ink-1); }
  .reader-host :global(.reader-frame) { display: block; width: 100%; height: 100%; border: 0; background: transparent; color-scheme: normal; }
  .side { --stick: 0; flex: none; width: var(--panel-w); border-left: 1px solid var(--separator); display: flex; flex-direction: column; min-height: 0; }
  .side-head { display: flex; align-items: center; gap: var(--space-1); flex: none; padding: 0 var(--space-2) 0 var(--space-4); border-bottom: 1px solid var(--separator); }
  .tabs { display: flex; gap: var(--space-4); flex: 1; min-width: 0; }
  .tabs button { all: unset; box-sizing: border-box; position: relative; display: inline-flex; align-items: center; gap: var(--space-1); height: var(--hit); font: var(--text-label); color: var(--ink-2); white-space: nowrap; cursor: pointer; }
  .tabs button:hover { color: var(--ink-1); }
  .tabs button[aria-selected='true'] { color: var(--ink-1); }
  .tabs button[aria-selected='true']::after { content: ''; position: absolute; inset: auto 0 -1px; height: 2px; background: var(--primary); }
  .tabs button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; border-radius: var(--radius-xs); }
  .tabs .n { font: var(--text-locator); color: var(--ink-3); }
  .counts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .side-list { --gap-group: 0; flex: 1; overflow-y: auto; padding: var(--space-3) var(--space-4) var(--space-4); display: flex; flex-direction: column; gap: var(--space-2); }
  .empty, .quiet .cap { margin: 0; text-wrap: pretty; }
  .quiet { display: grid; justify-items: start; gap: var(--space-2); }
  .hcard { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); padding: var(--space-3); margin: 0 calc(-1 * var(--space-3)); border-top: 1px solid var(--separator); }
  .hcard:first-of-type { border-top-color: transparent; }
  @media (forced-colors: active) { .pg, .pg input, .msg, .typed, .lost, .confirm { outline: 1px solid CanvasText; outline-offset: -1px; } }
  .hcard[aria-current='true'], .hcard[aria-current='true'] + .hcard { border-top-color: transparent; }
  .hcard[aria-current='true'] { border-radius: var(--radius-md); box-shadow: 0 0 0 2px var(--primary); background: var(--surface-raised); }
  .who { flex: 1; min-width: 0; }
  .hcard > :global(.q-btn) { justify-self: start; }
  .hcard .top { display: flex; align-items: center; gap: var(--space-2); min-height: var(--control-h-sm); }
  .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .quote { all: unset; cursor: pointer; font: var(--text-quote-compact); text-wrap: pretty; color: var(--ink-1); overflow-wrap: anywhere; }
  .quote.clamped { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; line-clamp: 5; overflow: hidden; }
  .quote:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: var(--radius-xs); }
  .confirm b { font: var(--text-label); }
  .confirm .row { display: flex; gap: var(--space-2); align-items: center; }
  .typed { all: unset; width: 56px; height: 28px; padding: 0 var(--space-2); border-radius: var(--radius-xs); background: var(--field); box-shadow: inset 0 0 0 1px var(--border-control); font: var(--text-label); }
  .typed:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .side-foot { border-top: 1px solid var(--separator); padding: var(--space-2) var(--space-3); display: flex; justify-content: flex-end; flex: none; }
  .selmenu { position: fixed; z-index: 10; transform: translate(-50%, -100%); animation: menu-in var(--dur-menu) var(--ease-out); }
  .selmenu.below { transform: translate(-50%, 0); }
  .selmenu :global(.q-chip) { height: 22px; }
  @keyframes menu-in { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .selmenu { animation: none; } }
</style>
