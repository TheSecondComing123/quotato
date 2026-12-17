import { noteCopy } from '@quotato/core/cite/note';
import { type ID, parenthetical } from '@quotato/core/model/types';
import { listSources, readNote, readProject, rememberCopy, withCollections } from '@quotato/core/model/ydoc';
import { type Mode, render, setItems } from './cite.ts';
import { copyCitation } from './copy.ts';
import type { ProjectSession } from './storage/project.svelte.ts';

// A note copied with its quote and its citation: the in-text citation (MLA, APA) or a Full or Short note (Chicago).
// `sourceList` does the same for the Sources screen, but it also renders every source and runs the checks on every
// change; a screen that only copies a note shouldn't pay for that on entry, so this registers the sources when it is asked.
export function copyNoteWithCitation(session: ProjectSession, noteId: ID, full: boolean | undefined) {
  const doc = session.doc;
  const note = readNote(doc, noteId);
  if (!note || note.deletedAt || !note.evidence) return;
  const style = readProject(doc).style;
  const mode: Mode = parenthetical(style) ? 'intext' : full === false ? 'noteShort' : 'noteFull';
  // Every source, so a year suffix ("Hale 2019a") is the same as the Sources screen's.
  const items = withCollections(listSources(doc))
    .filter((s) => s.lookup !== 'pending' && s.lookup !== 'failed')
    .map((s) => s.csl);
  const { locator, speaker } = { locator: note.evidence.locator, speaker: note.speaker };
  const quote = note.evidence.quote;
  const cite = setItems(style, items).then(() => render(style, note.sourceId, mode, locator, speaker));
  // The clipboard write starts inside the click, with the citation still to come (Safari keeps the click's permission).
  copyCitation(cite.then((c) => noteCopy(style, quote, c))).then((b) => {
    Object.assign(window, { quotato: { ...(window as unknown as { quotato?: object }).quotato, lastCopy: b } });
    if (session.mode !== 'writer') return;
    cite.then((c) =>
      session.write((d) =>
        rememberCopy(d, {
          sourceId: note.sourceId,
          style,
          mode,
          ...(locator && { locator }),
          via: note.id,
          text: c.text,
        }),
      ),
    );
  });
}
