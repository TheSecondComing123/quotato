// The style gate (ui-plan.md, Keeping it consistent): every colour, type style, radius, shadow, duration
// and curve is a token, and spacing sits on the 4 px grid (1, 2 and 6 px allowed for hairlines and insets).
// Built-in rules only. The one escape hatch is a disable comment with a reason:
// /* stylelint-disable-next-line -- raw: <why> */
// A colour token, or a CSS system colour: forced colours' palette, which the system sets, not us.
const COLOUR = String.raw`(?:var\(--[\w-]+\)|Canvas|CanvasText|Mark|MarkText|Highlight|HighlightText|ButtonText|ButtonFace|ButtonBorder|LinkText|GrayText|Field|FieldText)`;
const VAR = new RegExp(`^${COLOUR}$`);
const KEYWORD = /^(0|none|inherit|currentColor|transparent|50%)$/;
// Border and outline shorthands: a width, a style and a colour.
const LINE = new RegExp(String.raw`^(?:\d+px\s+)?(?:solid|dashed|dotted)\s+${COLOUR}$`);
// A shadow token, or offsets with a colour, comma-separated.
const SHADOW_TERM = String.raw`(?:var\(--[\w-]+\)|(?:inset\s+)?(?:-?\d+(?:px)?\s+){2,4}${COLOUR})`;
const SHADOW = new RegExp(String.raw`^${SHADOW_TERM}(?:,\s*${SHADOW_TERM})*$`);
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
      '/^(color|background|background-color|border(-(top|right|bottom|left|inline|block)(-(start|end))?)?-color|outline-color|fill|stroke|caret-color|accent-color|text-decoration-color)$/':
        [VAR, KEYWORD],
      '/^(border(-(top|right|bottom|left|inline|block)(-(start|end))?)?|outline)$/': [LINE, KEYWORD],
      '/^(box-shadow|text-shadow)$/': [SHADOW, KEYWORD],
      'background-image': [/^var\(--[\w-]+\)$/, KEYWORD],
      font: [/^var\(--text-[\w-]+\)$/, 'inherit'],
      'letter-spacing': [/^var\(--tracking-[\w-]+\)$/, '0', 'normal'],
      'font-weight': ['400', '500', '600'],
      '/^border-(.+-)?radius$/': [/^var\(--radius-[\w-]+\)$/, KEYWORD],
      '/^(transition|animation)-(duration|delay)$/': [/^var\(--dur-[\w-]+\)$/, '0s'],
      '/^(transition|animation)-timing-function$/': [/^var\(--ease-[\w-]+\)$/],
      transition: [TRANSITION],
      animation: [
        /^(?:none|[\w-]+ var\(--dur-[\w-]+\) var\(--ease-[\w-]+\)(?: (?:infinite|\d+|normal|reverse|alternate|alternate-reverse|forwards|backwards|both|running|paused))*)$/,
      ],
      '/^(padding|margin|gap|row-gap|column-gap)(-.+)?$/': [SPACE],
    },
    'declaration-property-value-disallowed-list': {
      transition: [/\ball\b/],
      'font-size': [/.*/],
      'line-height': [/.*/],
    },
  },
};
