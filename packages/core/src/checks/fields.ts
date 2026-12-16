import type { CslItem, StyleId } from '../model/types';

// Plan M4 step 2: the fields Q001 flags when absent, per CSL type, for MLA 9 and Chicago 17 (D15).
// A Need is met by any one of its fields; the finding names the first. A type not listed needs a title.
export interface Need {
  fields: string[];
  unless?: (c: CslItem) => boolean;
}

const need = (...fields: string[]): Need => ({ fields });

// A work with no title gets a description instead ("Preface", "Review of …"): MLA core element 2,
// https://style.mla.org/works-cited/works-cited-a-quick-guide/. Golden: none, derived.
const TITLE = need('title', 'genre', 'reviewed-title');

// MLA and CMOS both let a book printed before 1900 give the city alone. Derived from the rule; the
// holdout's Shang and Nelson lists show it.
const PRE_1900_PLACE: Need['unless'] = (c) => {
  const year = (c.issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts']?.[0]?.[0];
  return typeof year === 'number' && year < 1900 && typeof c['publisher-place'] === 'string';
};
const PUBLISHER: Need = { fields: ['publisher'], unless: PRE_1900_PLACE };

// Pages, or the DOI / URL that locates an online article instead (MLA core element 9, location).
const LOCATION = need('page', 'DOI', 'URL');

// An image, map or artifact needs somewhere to find it: the holding archive, a URL or the site it's on
// (checks/q001-v1.json); the finding names the archive.
const FOUND_AT = need('archive', 'URL', 'container-title');

type Table = Record<string, { needs: Need[]; cites: string }>;

// Plan I0.4: the same needs in MLA 9 and Chicago 17 for the v1 kinds (checks/q001-v1.json).
const V1: Table = {
  graphic: { needs: [TITLE, FOUND_AT], cites: 'golden mla-cameron-photograph-museum, chi-lunch-counter-artifact' },
  map: { needs: [TITLE, FOUND_AT], cites: 'golden chi-argentina-map' },
  speech: { needs: [need('author'), need('issued')], cites: 'golden chi-johnson-speech-video' },
  // A film's genre ("Music video") is no stand-in for its title (q001v1-31). A video first put online is
  // dated by its posting (chi-history-youtube-video); a film with a studio has a release date of its own,
  // even when uploaded later (q001v1-16). MLA prints the posting with the URL, so it needs both.
  motion_picture: {
    needs: [need('title'), { fields: ['issued'], unless: (c) => !!c['available-date'] && !!c.URL && !c.publisher }],
    cites: 'golden mla-red-menace-film (Kumar p. 9), chi-history-youtube-video',
  },
};

const MLA: Table = {
  ...V1,
  book: {
    needs: [TITLE, PUBLISHER, need('issued')],
    cites: 'golden mla-ball-book (Kumar, Works Cited p. 9), mla-spencer-multivolume (Mao p. 12)',
  },
  chapter: {
    needs: [TITLE, need('container-title'), PUBLISHER, need('issued'), need('page')],
    cites: 'derived: core elements, a work in an anthology; derived rec-burns-chapter',
  },
  'article-journal': {
    needs: [TITLE, need('container-title'), need('issued'), LOCATION],
    cites: 'golden mla-frost-journal-season, mla-schrecker-journal-page-range (Kumar p. 9)',
  },
  'article-magazine': {
    needs: [TITLE, need('container-title'), need('issued'), LOCATION],
    cites: 'derived: core elements, as a journal article',
  },
  'article-newspaper': {
    needs: [TITLE, need('container-title'), need('issued'), LOCATION],
    cites: 'derived: core elements, as a journal article',
  },
  webpage: {
    needs: [TITLE, need('container-title'), need('URL')],
    cites: 'golden mla-cartwright-web-article, mla-guilford-web-article (Mao p. 11); the date is optional',
  },
  post: { needs: [TITLE, need('container-title'), need('URL')], cites: 'derived: as a web page' },
  'post-weblog': { needs: [TITLE, need('container-title'), need('URL')], cites: 'derived: as a web page' },
  interview: { needs: [need('author'), need('issued')], cites: 'derived: core elements; the title is optional' },
  personal_communication: { needs: [need('author'), need('issued')], cites: 'derived: as an interview' },
};

// NHD's Annotated Bibliography Booklet (golden/chicago17.json), printed pages.
const CHICAGO: Table = {
  ...V1,
  book: {
    needs: [TITLE, PUBLISHER, need('publisher-place'), need('issued')],
    cites: 'golden chi-kershaw-book-one-author (p. 20), chi-klingaman-book-two-authors (p. 21)',
  },
  chapter: {
    needs: [TITLE, need('container-title'), PUBLISHER, need('publisher-place'), need('issued'), need('page')],
    cites: 'derived: as a book, with the chapter pages; derived rec-burns-chapter',
  },
  'article-journal': {
    needs: [TITLE, need('container-title'), need('volume'), need('issued'), LOCATION],
    cites: 'golden chi-ballek-journal-jstor, chi-wolkinson-journal-print (p. 16)',
  },
  // CMOS leaves out newspaper pages; the booklet's newspaper and magazine examples have none.
  'article-magazine': {
    needs: [TITLE, need('container-title'), need('issued')],
    cites: 'golden chi-zacharia-magazine-print (p. 28)',
  },
  'article-newspaper': {
    needs: [TITLE, need('container-title'), need('issued')],
    cites: 'golden chi-gadoua-newspaper-database, chi-lusitania-newspaper-no-author (p. 33)',
  },
  webpage: { needs: [TITLE, need('container-title'), need('URL')], cites: 'golden chi-dyson-website (p. 35)' },
  post: { needs: [TITLE, need('container-title'), need('URL')], cites: 'derived: as a web page' },
  'post-weblog': { needs: [TITLE, need('container-title'), need('URL')], cites: 'derived: as a web page' },
  interview: {
    needs: [need('author'), need('issued')],
    cites: 'golden chi-johnson-telephone-interview (p. 26), chi-williams-in-person-interview (p. 27)',
  },
  personal_communication: { needs: [need('author'), need('issued')], cites: 'derived: as an interview' },
};

// APA 7's reference elements are author, date, title and source (apastyle.apa.org/style-grammar-guidelines/references
// /elements-list-entry). Derived, not copied from a page (V9; the site answers scripts with a CAPTCHA): no place of
// publication, and a web page gives its website's name only when it isn't also the author, so it can't be required.
const APA: Table = {
  ...V1,
  book: { needs: [TITLE, PUBLISHER, need('issued')], cites: 'derived: APA 7 book reference, publisher and year' },
  chapter: {
    needs: [TITLE, need('container-title'), PUBLISHER, need('issued'), need('page')],
    cites: 'derived: APA 7 chapter in an edited book',
  },
  'article-journal': {
    needs: [TITLE, need('container-title'), need('volume'), need('issued'), LOCATION],
    cites: 'derived: APA 7 journal article, volume and pages or DOI',
  },
  'article-magazine': {
    needs: [TITLE, need('container-title'), need('issued')],
    cites: 'derived: APA 7 magazine article',
  },
  'article-newspaper': {
    needs: [TITLE, need('container-title'), need('issued')],
    cites: 'derived: APA 7 newspaper article',
  },
  webpage: { needs: [TITLE, need('URL')], cites: 'derived: APA 7 web page; the date may be n.d.' },
  post: { needs: [TITLE, need('URL')], cites: 'derived: as a web page' },
  'post-weblog': { needs: [TITLE, need('URL')], cites: 'derived: as a web page' },
  // One the student did is a personal communication, in text only; one someone else did is a source, and APA
  // prints nothing for it without a program, site or archive to point to.
  interview: {
    needs: [
      need('author'),
      need('issued'),
      {
        fields: ['container-title', 'URL', 'archive'],
        unless: (c) =>
          (c.interviewer as { literal?: string }[] | undefined)?.some((n) => n.literal === 'author') === true,
      },
    ],
    cites: 'derived: a personal communication is cited in text only; a published interview is a source',
  },
  personal_communication: { needs: [need('author'), need('issued')], cites: 'derived: as an interview' },
};

const TABLES: Record<StyleId, Table> = { 'mla-9': MLA, 'chicago-17-notes': CHICAGO, 'apa-7': APA };

export const required = (type: string, style: StyleId): Need[] => TABLES[style][type]?.needs ?? [TITLE];
