// R4: a CSL string keeps only citeproc's markup subset, byte for byte as citeproc spells it. Every other
// tag is dropped and its text kept (Crossref titles carry JATS tags like <scp>, which would otherwise show
// as literal text); a stray bracket becomes escaped text. Text is re-escaped after decoding entities, so
// the output is idempotent and no entity trick decodes into markup later.
const OPEN = new Map([
  ['<i>', 'i'],
  ['<b>', 'b'],
  ['<sup>', 'sup'],
  ['<sub>', 'sub'],
  ['<span class="nocase">', 'span'],
  ['<span class="nodecor">', 'span'],
  ['<span style="font-variant:small-caps;">', 'span'],
]);
const CLOSE = new Map([
  ['</i>', 'i'],
  ['</b>', 'b'],
  ['</sup>', 'sup'],
  ['</sub>', 'sub'],
  ['</span>', 'span'],
]);
const MATH_OPEN = /^<(?:mml:)?math[\s>/]/i;
const MATH_CLOSE = /<\/(?:mml:)?math\s*>/gi;

export function sanitize(input: string): string {
  return scan(input, false);
}

// textOnly drops every tag and keeps the text between them (MathML → its text).
function scan(input: string, textOnly: boolean): string {
  let out = '';
  const open: string[] = [];
  let i = 0;
  let gt = -2; // the next '>' once looked for, -1 when there is none
  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      out += text(input.slice(i));
      break;
    }
    out += text(input.slice(i, lt));
    // Looked for again only once passed: a long run of '<' would otherwise search to the end from each one.
    if (gt !== -1 && gt < lt) gt = input.indexOf('>', lt);
    const nextLt = input.indexOf('<', lt + 1);
    if (gt === -1 || (nextLt !== -1 && nextLt < gt)) {
      // A '<' that never closes before the next one is text.
      const end = nextLt === -1 ? input.length : nextLt;
      out += text(input.slice(lt, end));
      i = end;
      continue;
    }
    const tag = input.slice(lt, gt + 1);
    // As in HTML, a tag starts with a letter or '/'; "p < 0.05 & q > 1" is text.
    if (!/^<\/?[a-z]/i.test(tag)) {
      out += text(tag);
      i = gt + 1;
      continue;
    }
    i = gt + 1;
    if (textOnly) continue;
    if (MATH_OPEN.test(tag)) {
      // Inside MathML only its text is kept, so a <math> in it is one more dropped tag, not a level of recursion.
      if (textOnly) continue;
      MATH_CLOSE.lastIndex = i;
      const close = MATH_CLOSE.exec(input);
      const end = close ? close.index : input.length;
      out += scan(input.slice(i, end), true);
      i = close ? close.index + close[0].length : input.length;
      continue;
    }
    const opens = OPEN.get(tag);
    if (opens) {
      open.push(opens);
      out += tag;
    } else if (CLOSE.has(tag) && open.at(-1) === CLOSE.get(tag)) {
      open.pop();
      out += tag;
    }
  }
  for (let name = open.pop(); name; name = open.pop()) out += `</${name}>`;
  return out;
}

// For showing a stored string as plain text in a form: undoes the three escapes `text` makes.
export const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const unescapeText = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const NAMED = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
]);

// Each named or numeric entity as the character it stands for. One that names no character stays as written,
// and a number that is no code point becomes U+FFFD.
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return NAMED.get(name.toLowerCase()) ?? whole;
    const cp = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
    return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '�';
  });
}

function text(s: string): string {
  return decodeEntities(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
