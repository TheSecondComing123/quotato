// The style gate (ui-plan.md, Keeping it consistent): every colour, type style, radius, shadow, duration
// and curve is a token, and spacing sits on the 4 px grid (1, 2 and 6 px allowed for hairlines and insets).
// Built-in rules only. The one escape hatch is a disable comment with a reason:
// /* stylelint-disable-next-line -- raw: <why> */
const VAR = /var\(--[\w-]+\)/;
const KEYWORD = /^(0|none|inherit|currentColor|transparent|50%)$/;
// A px length that is a multiple of 4, or 1, 2 or 6.
const PX = String.raw`-?(?:1|2|6|0|\d*[02468][048]|\d*[13579][26]|[48])px`;
const SPACE_TERM = String.raw`(?:${PX}|0|auto|var\(--[\w-]+\)|calc\([^;]*var\(--[\w-]+\)[^;]*\))`;
const SPACE = new RegExp(String.raw`^${SPACE_TERM}(?:\s+${SPACE_TERM})*$`);
const TRANSITION = /^(?:none|(?:[\w-]+ var\(--dur-[\w-]+\) var\(--ease-[\w-]+\)(?:,\s*|$))+)$/;

export default {
  reportDescriptionlessDisables: true,
  reportNeedlessDisables: true,
  ignoreFiles: ['apps/web/src/lib/styles/tokens.css'],
  overrides: [{ files: ['**/*.svelte'], customSyntax: 'postcss-html' }],
  rules: {
    'color-no-hex': true,
    'color-named': 'never',
    'declaration-property-value-allowed-list': {
      '/^(color|background|background-color|border|border-(top|right|bottom|left|color)|outline|outline-color|fill|stroke|caret-color|accent-color|text-decoration-color|box-shadow)$/':
        [VAR, KEYWORD],
      font: [/^var\(--text-[\w-]+\)$/, 'inherit'],
      'letter-spacing': [/^var\(--tracking-[\w-]+\)$/, '0', 'normal'],
      'font-weight': ['400', '500', '600'],
      '/^border-(.+-)?radius$/': [/^var\(--radius-[\w-]+\)$/, KEYWORD],
      '/^(transition|animation)-(duration|delay)$/': [/^var\(--dur-[\w-]+\)$/, '0s'],
      '/^(transition|animation)-timing-function$/': [/^var\(--ease-[\w-]+\)$/],
      transition: [TRANSITION],
      '/^(padding|margin|gap|row-gap|column-gap)(-.+)?$/': [SPACE],
    },
    'declaration-property-value-disallowed-list': {
      transition: [/\ball\b/],
      'font-size': [/.*/],
      'line-height': [/.*/],
    },
  },
};
