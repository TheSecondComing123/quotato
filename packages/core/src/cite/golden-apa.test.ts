import { expect, test } from 'vitest';
import apa from '../../../fixtures/golden/apa7.json';
import type { CslItem } from '../model/types';
import { createCiter } from './render';

// Golden plain text = golden HTML with tags stripped and entities decoded (as golden.test.ts).
const plain = (html: string) =>
  html.replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
const citer = createCiter('apa-7');

// Each case is its own project, so other cases can't trigger disambiguation.
test.each(apa.cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
  citer.setItems([c.input as CslItem]);
  expect(citer.render(c.input.id, 'bibliography')).toEqual({
    ok: true,
    value: { html: c.bibliography, text: plain(c.bibliography) },
  });
  const { locator, html } = c.inText as { locator?: { label: string; value: string }; html: string };
  expect(citer.render(c.input.id, 'intext', locator)).toEqual({ ok: true, value: { html, text: plain(html) } });
});
