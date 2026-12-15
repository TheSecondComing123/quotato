import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  addBlobRef,
  createNote,
  createProject,
  createQuestion,
  createSource,
  fileNote,
  readNote,
  readSource,
  setCsl,
  tombstone,
} from '../model/ydoc';
import { mergePreview } from './merge';

function base() {
  const doc = new Y.Doc();
  createProject(doc, { id: 'p', title: 'Project', style: 'mla-9' });
  const s = [
    createSource(doc, { csl: { type: 'book', title: 'First' } }),
    createSource(doc, { csl: { type: 'book', title: 'Second' } }),
  ];
  const n = s.map((sourceId) => createNote(doc, { sourceId }));
  const q = [createQuestion(doc, 'Why?'), createQuestion(doc, 'How?')];
  fileNote(doc, n[0] as string, q[0] as string);
  return { update: Y.encodeStateAsUpdate(doc), sources: s, notes: n, questions: q };
}
const copy = (update: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc;
};
const reopen = (doc: Y.Doc) => copy(Y.encodeStateAsUpdate(doc));
const ref = (sha: string) => ({ sha256: sha, mime: 'application/pdf', bytes: 1, name: `${sha}.pdf` });

const op = fc.oneof(
  fc.record({ t: fc.constant('addSource'), title: fc.string() }),
  fc.record({ t: fc.constant('title'), i: fc.nat(), title: fc.string() }),
  fc.record({ t: fc.constant('delSource'), i: fc.nat() }),
  fc.record({ t: fc.constant('addNote'), i: fc.nat() }),
  fc.record({ t: fc.constant('delNote'), i: fc.nat() }),
  fc.record({ t: fc.constant('addQuestion'), title: fc.string() }),
  fc.record({ t: fc.constant('file'), i: fc.nat(), j: fc.nat() }),
  fc.record({ t: fc.constant('attach'), i: fc.nat(), sha: fc.constantFrom('aa', 'bb', 'cc') }),
);
type Op = { t: string; i?: number; j?: number; title?: string; sha?: string };

// Runs one side's edits on its copy and says what each should do to the merge.
function edit(doc: Y.Doc, b: ReturnType<typeof base>, ops: Op[]) {
  const sources = [...b.sources];
  const notes = [...b.notes];
  const questions = [...b.questions];
  const out = {
    created: new Set<string>(),
    deleted: new Set<string>(),
    titles: new Map<string, string>(),
    filed: [] as [string, string][],
    attached: [] as [string, string][],
  };
  const pick = <T>(list: T[], i = 0) => list[i % list.length] as T;
  for (const o of ops) {
    if (o.t === 'addSource') {
      const id = createSource(doc, { csl: { type: 'book', title: o.title } });
      sources.push(id);
      out.created.add(id);
    } else if (o.t === 'title') {
      const id = pick(sources, o.i);
      setCsl(doc, id, 'title', o.title, 'typed');
      out.titles.set(id, o.title as string);
    } else if (o.t === 'delSource') {
      const id = pick(sources, o.i);
      tombstone(doc, 'source', id);
      out.deleted.add(id);
    } else if (o.t === 'addNote') {
      const id = createNote(doc, { sourceId: pick(sources, o.i) });
      notes.push(id);
      out.created.add(id);
    } else if (o.t === 'delNote') {
      const id = pick(notes, o.i);
      tombstone(doc, 'note', id);
      out.deleted.add(id);
    } else if (o.t === 'addQuestion') {
      if (questions.length >= 4) continue; // two sides' worth stays within eight
      const id = createQuestion(doc, o.title as string);
      questions.push(id);
      out.created.add(id);
    } else if (o.t === 'file') {
      const [n, q] = [pick(notes, o.i), pick(questions, o.j)];
      fileNote(doc, n, q);
      out.filed.push([n, q]);
    } else if (o.t === 'attach') {
      const id = pick(sources, o.i);
      addBlobRef(doc, id, ref(o.sha as string));
      out.attached.push([id, o.sha as string]);
    }
  }
  return out;
}

const state = (doc: Y.Doc) =>
  JSON.stringify(['meta', 'sources', 'notes', 'questions', 'orders'].map((k) => doc.getMap(k).toJSON()));
const deletedAt = (doc: Y.Doc, id: string) =>
  (['sources', 'notes', 'questions'] as const)
    .map((k) => doc.getMap<Y.Map<unknown>>(k).get(id))
    .find(Boolean)
    ?.get('deletedAt');

describe('mergePreview', () => {
  it('two copies edited apart merge to the same doc in either order, keeping every live record and edit', () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 12 }), fc.array(op, { maxLength: 12 }), (opsA, opsB) => {
        const b = base();
        const [a, bb] = [copy(b.update), copy(b.update)];
        const ea = edit(a, b, opsA as Op[]);
        const eb = edit(bb, b, opsB as Op[]);
        const ab = reopen(mergePreview(a, bb).merged);
        const ba = reopen(mergePreview(bb, a).merged);
        expect(state(ab)).toBe(state(ba));

        const deleted = new Set([...ea.deleted, ...eb.deleted]);
        const all = [...b.sources, ...b.notes, ...b.questions, ...ea.created, ...eb.created];
        for (const id of all) expect(deletedAt(ab, id) !== undefined).toBe(deleted.has(id));
        for (const [mine, theirs] of [
          [ea, eb],
          [eb, ea],
        ] as const) {
          for (const [id, title] of mine.titles)
            if (!theirs.titles.has(id)) expect(readSource(ab, id)?.csl.title).toBe(title);
          for (const [n, q] of mine.filed) expect(readNote(ab, n)?.questions[q]).toBeDefined();
          for (const [id, sha] of mine.attached) expect(readSource(ab, id)?.blobs[sha]?.sha256).toBe(sha);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('a field both sides changed takes one value, the same in either order', () => {
    const b = base();
    const [a, bb] = [copy(b.update), copy(b.update)];
    const id = b.sources[0] as string;
    setCsl(a, id, 'title', 'From A', 'typed');
    setCsl(bb, id, 'title', 'From B', 'typed');
    const ab = mergePreview(a, bb).merged;
    expect(readSource(ab, id)?.csl.title).toBe(readSource(mergePreview(bb, a).merged, id)?.csl.title);
    expect(['From A', 'From B']).toContain(readSource(ab, id)?.csl.title);
  });

  it('says what the backup adds, removes and edits', () => {
    const b = base();
    const [current, incoming] = [copy(b.update), copy(b.update)];
    expect(mergePreview(current, incoming).same).toBe(true);
    createSource(incoming, { csl: { type: 'book', title: 'New' } });
    tombstone(incoming, 'source', b.sources[1] as string);
    tombstone(incoming, 'note', b.notes[0] as string);
    createQuestion(incoming, 'What then?');
    addBlobRef(incoming, b.sources[0] as string, ref('aa'));
    const p = mergePreview(current, incoming);
    expect(p.same).toBe(false);
    expect(p.adds).toEqual({ sources: ['New'], notes: 0, questions: ['What then?'], files: ['aa.pdf'] });
    expect(p.removes).toEqual({ sources: ['Second'], notes: 1, questions: [], files: [] });
    expect(p.edited).toBe(1); // First gained a file
    Y.applyUpdate(current, p.update);
    expect(state(current)).toBe(state(p.merged));
  });
});
