import { expect, test } from 'vitest';
import { readCslJson } from '../sources/import';
import { cslJson, htmlFile, ris, rtf, rtfRuns } from './export';

const items = [
  {
    id: 'hale',
    type: 'book',
    title: 'Tom &amp; Jerry in <i>Salt</i>, the &lt;body&gt; tag, p &lt; 0.05, &amp;lt; and &amp;#169;',
    author: [{ family: 'Hale', given: 'Ruth' }],
    issued: { 'date-parts': [[2019]] },
  },
  {
    id: 'okafor',
    type: 'article-journal',
    title: 'Goiter',
    author: [{ family: 'Okafor' }],
    'container-title': 'J. Hist',
  },
];

test('CSL-JSON reads back into Quotato as the same sources, in plain text', () => {
  const json = cslJson(items);
  expect(json).toContain('"title": "Tom & Jerry in <i>Salt</i>, the &lt;body> tag, p < 0.05, &amp;lt; and &amp;#169;"');
  const back = readCslJson(json);
  if (!back.ok) throw new Error(back.error.code);
  expect(back.value.map((s) => s.csl.title)).toEqual([
    'Tom &amp; Jerry in <i>Salt</i>, the &lt;body&gt; tag, p &lt; 0.05, &amp;lt; and &amp;#169;',
    'Goiter',
  ]);
});

test('RIS has a record per source', () => {
  const out = ris(items);
  expect(out.match(/^TY {2}- /gm)).toEqual(['TY  - ', 'TY  - ']);
  expect(out).toContain('TI  - Tom & Jerry in Salt, the <body> tag, p < 0.05, &lt; and &#169;');
  expect(out).toContain('AU  - Hale, Ruth');
});

test('RTF: styling as groups, the hanging indent, and every character escaped', () => {
  expect(rtfRuns('<i>T<span class="csl-roman">x</span></i> &amp; é 😀 {a}\\ <sup>2</sup>')).toBe(
    '{\\i T{\\i0 x}} & \\u233? \\u-10179?\\u-8704? \\{a\\}\\\\ {\\super 2}',
  );
  const doc = rtf('Annotated Bibliography', [
    { heading: 'Primary Sources', entries: [{ id: 'a', html: '<i>A</i>.', text: 'A.', annotation: 'Used “here”.' }] },
  ]);
  expect(doc).toBe(
    '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\froman Times New Roman;}}\\f0\\fs24\n\\pard\\qc Annotated Bibliography\\par\n' +
      '\\pard{\\b Primary Sources}\\par\n\\pard\\li720\\fi-720 {\\i A}.\\par\n\\pard\\li720 Used \\u8220?here\\u8221?.\\par\n}\n',
  );
});

test('the HTML file is the paste as a page', () => {
  const page = htmlFile('Works Cited', [{ entries: [{ id: 'a', html: '<i>A</i>.', text: 'A.' }] }]);
  expect(page).toBe(
    '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>Works Cited</title></head><body>' +
      '<p style="text-align:center">Works Cited</p><p style="margin:0 0 0 0.5in;text-indent:-0.5in"><i>A</i>.</p></body></html>\n',
  );
});
