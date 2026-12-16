import { uuidv7 } from '@quotato/core/model/id';
import type { BlobRef, CslItem, ID, Note, Origin } from '@quotato/core/model/types';
import {
  addBlobRef,
  climb,
  createNote,
  createProject,
  createQuestion,
  createSource,
  fileNote,
  type NewNote,
  setAnnotation,
  setNhd,
  setSourceFields,
} from '@quotato/core/model/ydoc';
import { selectorsAt } from '@quotato/core/reader/anchor';
import * as Y from 'yjs';
import { writeDoc } from './backup.ts';
import { listProjects } from './projects.ts';
import { forgetFiles, putBlob, putPageText, sha256 } from './storage/files.ts';
import { askPersist } from './storage/project.svelte.ts';
import { strings } from './strings.ts';

// The sample project (v1 plan V9 item 4), built here from the model's own functions so it moves with the schema.
// Its files are in static/sample (LICENSES.md there).
export const SAMPLE_KEY = 'quotato:sample';
const PDF = '/sample/brown-v-board.pdf';
const PAGES = '/sample/brown-v-board.pages.json';
const FILE = 'us-reports-347-483-brown-v-board.pdf';
// The text in PAGES was read by extractor 1. Later extractors re-anchor its notes when the file is first opened.
const EXTRACTOR = 1;
// The opinion starts at page 483 of 347 U.S.
const OFFSET = 482;

// Sources as the fixtures give them: the case from checks/q004.json with the reporter as 347 U.S. 483 prints it,
// the Archives page as /meta read it (urls/), the book from golden/notes.json.
const brown = {
  type: 'legal_case',
  title: 'Brown v. Board of Education',
  'container-title': 'U.S.',
  volume: '347',
  page: '483',
  issued: { 'date-parts': [[1954]] },
};
const archives = {
  type: 'webpage',
  abstract:
    'EnlargeDownload Link Citation: Brown v. Board of Education of Topeka, Opinion; May 17, 1954; Records of the Supreme Court of the United States; Record Group 267; National Archives. View All Pages in the National Archives Catalog View Transcript In this milestone decision, the Supreme Court ruled that separating children in public schools on the basis of race was unconstitutional. It signaled the end of legalized racial segregation in the schools of the United States, overruling the "separate but equal" principle set forth in the 1896 Plessy v. Ferguson case. On May 17, 1954, U.S.',
  'container-title': 'National Archives',
  language: 'en',
  title: 'Brown v. Board of Education (1954)',
  URL: 'https://www.archives.gov/milestone-documents/brown-v-board-of-education',
  accessed: { 'date-parts': [[2026, 12, 10]] },
  issued: { 'date-parts': [[2021, 9, 29]] },
};
const souls = {
  type: 'book',
  author: [{ family: 'Du Bois', given: 'W. E. B.' }],
  title: 'The Souls of Black Folk: Essays and Sketches',
  publisher: 'A. C. McClurg',
  'publisher-place': 'Chicago',
  issued: { 'date-parts': [[1903]] },
};

const from = (csl: object, origin: Origin) => Object.fromEntries(Object.keys(csl).map((k) => [k, origin]));

async function get(path: string) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`no ${path}`);
  return res;
}

// A highlight as capture writes it: the quote, where it sits in the stored page text, and its printed page.
function highlight(pages: string[], page: number, quote: string, blob: string): NonNullable<Note['evidence']> {
  const start = pages[page - 1]?.indexOf(quote) ?? -1;
  if (start < 0) throw new Error(`the sample's quote isn't on page ${page}`);
  const ranges = [{ start, end: start + quote.length }];
  return {
    quote,
    selectors: selectorsAt(pages, { how: 'exact', page, ranges }, EXTRACTOR),
    locator: { label: 'page', value: String(page + OFFSET) },
    blob,
  };
}

function compose(id: ID, file: BlobRef, pages: string[]) {
  const doc = new Y.Doc();
  const t = strings.sample;
  createProject(doc, { id, title: t.title, style: 'chicago-17-notes' });
  setNhd(doc, { category: 'paper', requiredTerms: ['revolution', 'reaction', 'reform'] });
  const q = t.questions.map((text) => createQuestion(doc, text));

  const source = (csl: Omit<CslItem, 'id'>, origin: Origin, role: 'primary' | 'secondary', annotation: string) => {
    const lookedUp = origin === 'translator';
    const sourceId = createSource(doc, {
      csl,
      provenance: from(csl, origin),
      ...(lookedUp && { ids: { url: csl.URL as string }, lookup: 'done' as const }),
    });
    setSourceFields(doc, sourceId, { role });
    setAnnotation(doc, sourceId, annotation);
    return sourceId;
  };
  const opinion = source(brown, 'typed', 'primary', t.annotations.brown);
  const page = source(archives, 'translator', 'secondary', t.annotations.archives);
  const book = source(souls, 'typed', 'primary', t.annotations.souls);
  addBlobRef(doc, opinion, file);

  const at = (n: number, quote: string) => highlight(pages, n, quote, file.sha256);
  // The question each note is filed under (an index into `q`), if any.
  const notes: [number | undefined, NewNote][] = [
    [
      0,
      {
        sourceId: opinion,
        evidence: at(
          7,
          'This\ndiscussion and our own investigation convince us that,\nalthough these sources cast some light, it is not enough\nto resolve the problem with which we are faced. At best,\nthey are inconclusive.',
        ),
      },
    ],
    [
      0,
      {
        sourceId: opinion,
        evidence: at(10, 'We must look instead to the effect of segregation\nitself on public education.'),
      },
    ],
    [
      1,
      {
        sourceId: opinion,
        evidence: at(11, 'Today, education is perhaps the most important func-\ntion of state and local governments.'),
      },
    ],
    [
      1,
      {
        sourceId: opinion,
        evidence: at(
          12,
          'To separate them from others\nof similar age and qualifications solely because of their\nrace generates a feeling of inferiority as to their status\nin the community',
        ),
        thinking: { kind: 'paraphrase', text: t.thinking.inferiority, blind: false },
      },
    ],
    [
      1,
      {
        sourceId: opinion,
        evidence: at(
          13,
          'We conclude that in the field of public education the\ndoctrine of "separate but equal" has no place. Separate\neducational facilities are inherently unequal.',
        ),
        thinking: { kind: 'idea', text: t.thinking.unequal, blind: false },
      },
    ],
    [1, { sourceId: page, thinking: { kind: 'paraphrase', text: t.thinking.archives, blind: false } }],
    [
      2,
      {
        sourceId: opinion,
        evidence: at(
          13,
          'Because these are class actions, because of the wide\napplicability of this decision, and because of the great\nvariety of local conditions, the formulation of decrees in\nthese cases presents problems of considerable complexity.',
        ),
      },
    ],
    // From a book with no file here, so typed as a student would; it waits in Unsorted for a question.
    [
      undefined,
      {
        sourceId: book,
        evidence: {
          quote:
            'That one\nwise method of doing this lies in the closer knitting\nof the Negro to the great industrial possibilities of\nthe South is a great truth. And this the common\nschools and the manual training and trade schools\nare working to accomplish. But these alone are not\nenough.',
          selectors: [],
          locator: { label: 'page', value: '107' },
        },
        thinking: { kind: 'idea', text: t.thinking.souls, blind: false },
      },
    ],
  ];
  for (const [question, init] of notes) {
    const noteId = createNote(doc, init);
    if (question !== undefined) fileNote(doc, noteId, q[question] as ID);
  }

  climb(doc, { kind: 'thesis', ...t.thesis, reasons: [...t.thesis.reasons], final: false });
  return doc;
}

// The files didn't come over the network, as against the browser refusing to store them.
export class SampleFilesMissing extends Error {}

// A second open goes to the copy that's here: opening again never piles up copies, and what the student changed
// stays. Only when it's gone is it built again. The lock makes two tabs clicking at once build one.
export function openSample(): Promise<ID> {
  return navigator.locks.request(SAMPLE_KEY, build);
}

async function build(): Promise<ID> {
  const kept = localStorage.getItem(SAMPLE_KEY);
  if (kept && (await listProjects()).some((p) => p.id === kept)) return kept;
  const [pdf, pages] = await Promise.all([
    get(PDF).then((r) => r.arrayBuffer()),
    get(PAGES).then((r) => r.json() as Promise<string[]>),
  ]).catch(() => {
    throw new SampleFilesMissing();
  });
  const id = uuidv7();
  try {
    // Files go in before the document that refers to them, and come out again if it doesn't.
    const stored = await putBlob(id, pdf, 'application/pdf', FILE);
    await putPageText(id, stored.sha256, EXTRACTOR, pages);
    const textHash = await sha256(new TextEncoder().encode(JSON.stringify(pages)).buffer as ArrayBuffer);
    const file = { ...stored, pageOffset: OFFSET, pageText: { extractor: EXTRACTOR, sha256: textHash } };
    await writeDoc(id, compose(id, file, pages));
  } catch (e) {
    await forgetFiles(id).catch(() => undefined);
    throw e;
  }
  askPersist();
  try {
    localStorage.setItem(SAMPLE_KEY, id);
  } catch {}
  return id;
}
