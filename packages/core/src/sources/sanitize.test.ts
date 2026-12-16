import { describe, expect, it } from 'vitest';
import { sanitize } from './sanitize';

// R4 hostile corpus: after sanitize, the only '<' left in a string starts one of citeproc's tags.
const ALLOWED_TAG =
  /<(?:\/?(?:i|b|sup|sub)|\/span|span class="nocase"|span class="nodecor"|span style="font-variant:small-caps;")>/g;
const onlyAllowedTags = (s: string) => !s.replace(ALLOWED_TAG, '').includes('<');

describe('sanitize', () => {
  it.each([
    ['plain text', 'Land of Hope', 'Land of Hope'],
    [
      'allowed tags kept',
      'The <i>Titanic</i> and <b>H</b><sub>2</sub>O<sup>+</sup>',
      'The <i>Titanic</i> and <b>H</b><sub>2</sub>O<sup>+</sup>',
    ],
    ['nocase span', '<span class="nocase">iPhone</span> sales', '<span class="nocase">iPhone</span> sales'],
    ['nodecor span', '<span class="nodecor">x</span>', '<span class="nodecor">x</span>'],
    [
      'small caps span',
      '<span style="font-variant:small-caps;">bce</span>',
      '<span style="font-variant:small-caps;">bce</span>',
    ],
    ['img onerror', '<img src=x onerror=alert(1)>', ''],
    ['svg onload', '<svg onload=alert(1)><circle/></svg>', ''],
    ['script', '<script>alert(1)</script>', 'alert(1)'],
    ['already escaped', '&lt;script&gt;alert(1)&lt;/script&gt;', '&lt;script&gt;alert(1)&lt;/script&gt;'],
    ['double encoded', '&amp;lt;script&amp;gt;', '&amp;lt;script&amp;gt;'],
    ['numeric entities', '&#60;img src=x onerror=alert(1)&#62;', '&lt;img src=x onerror=alert(1)&gt;'],
    ['hex entities', '&#x3c;i&#x3E;x', '&lt;i&gt;x'],
    ['bad code points', '&#0;&#xD800;&#x110000;', '���'],
    ['unknown entity', 'a &bogus; b', 'a &amp;bogus; b'],
    ['entity named like an Object property', 'a &constructor; b', 'a &amp;constructor; b'],
    ['bare ampersand and brackets', 'p < 0.05 & q > 1', 'p &lt; 0.05 &amp; q &gt; 1'],
    ['unclosed tag', '<i>Night', '<i>Night</i>'],
    ['nested unclosed', '<b><i>x', '<b><i>x</i></b>'],
    ['stray close', 'x</i>', 'x'],
    ['misnested', '<i><b>x</i></b>', '<i><b>x</b></i>'],
    ['attribute on allowed tag', '<i onclick="alert(1)">x</i>', 'x'],
    ['class on b', '<b class="nocase">x</b>', 'x'],
    ['span with other style', '<span style="background:url(x)">x</span>', 'x'],
    ['uppercase tag', '<I>x</I>', 'x'],
    ['citeproc sc tag', '<sc>x</sc>', 'x'],
    ['tag split by another', '<i<b>>x', '&lt;i<b>&gt;x</b>'],
    ['unterminated', 'a <img src=x', 'a &lt;img src=x'],
    ['comment', '<!-- <i> -->x', '&lt;!-- <i> --&gt;x</i>'],
    [
      'MathML to text',
      'Water <mml:math xmlns:mml="http://www.w3.org/1998/Math/MathML"><mml:msub><mml:mi>H</mml:mi><mml:mn>2</mml:mn></mml:msub><mml:mi>O</mml:mi></mml:math> ice',
      'Water H2O ice',
    ],
    ['MathML with entities and script', '<math><mi>&lt;</mi><script>x</script><mi>&amp;</mi></math>', '&lt;x&amp;'],
    ['unclosed MathML', 'a <math><mi>x</mi>', 'a x'],
    ['JATS tag dropped, text kept', 'The <scp>dna</scp> of', 'The dna of'],
  ])('%s', (_, input, output) => {
    expect(sanitize(input)).toBe(output);
    expect(onlyAllowedTags(output)).toBe(true);
    expect(sanitize(output)).toBe(output);
  });
});

describe('sanitize, large input', () => {
  it('a long run of "<" is read in linear time', () => {
    const start = performance.now();
    expect(sanitize(`${'<'.repeat(1_000_000)}>`)).toBe(`${'&lt;'.repeat(1_000_000)}&gt;`);
    expect(performance.now() - start).toBeLessThan(8000);
  });
});

describe('sanitize, deep nesting', () => {
  it('thousands of unclosed <math> tags are read in a loop, not by recursion', () => {
    expect(sanitize(`${'<math>'.repeat(100_000)}x`)).toBe('x');
  });
});
