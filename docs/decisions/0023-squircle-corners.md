# 0023 Squircle corners

Status: built 2026-12-16, as a progressive enhancement, with a wider pass on depth (below).

## Why

Cards and panels felt flat and a little missing. A circular corner at 10 px is the default of every app. A squircle (a superellipse) has a flatter run into the curve and looks more made.

## What the research found

- **Property:** `corner-shape` (CSS Borders 4, `squircle` = `superellipse(2)`). It only reshapes a corner that already has a `border-radius`; at radius 0 it does nothing.
- **Support:** Chrome and Edge 139+ (MDN browser-compat-data). Safari 27.3 per that data; the Playwright WebKit here is 27.2 and `CSS.supports('corner-shape','squircle')` is true on it, so Safari 26 is not the version (the data says 27.3, the build here says 27.2 works: exact release is unclear). Firefox: "preview" only. Playwright Firefox 159 returns false. Chromium 159 true.
- **What it shapes:** MDN says borders, outlines, shadows and background follow the shape. The spec says an outline's exact rendering is implementation-defined and that a box-shadow follows the shape inset by its spread, not the border path itself. Overflow clipping follows the shaped border. A probe in Chromium 159 and WebKit 27.2 (1px ring shadow, 2px outline with offset, `overflow: hidden` child) showed all three following the squircle in both engines, with no gap or square corner left under the ring.
- **Fallback:** a browser that does not know the property drops the declaration and keeps the plain radius. It sits inside `@supports`, so the radius tokens only change where the shape is drawn. Firefox is the fallback case here; its shots were taken before and after and should match.
- **Radius:** the squircle reads tighter than a circle of the same radius. A 14 px squircle looks close to a 10 to 12 px circle, so the two big tokens grow (md 10 to 14, lg 14 to 20). Small radii (4, 6) change nothing visible, so the rule is `*` and the small controls just share the shape.

## What changed

- `bundle.css`: one `@supports (corner-shape: squircle)` block, `:root` radii and `* { corner-shape: squircle }`. No 50% radius exists in the app, so nothing round turns square. The reader frame is a separate document and is left alone.
- Depth, so the shape sits on something: tinted layered shadows (`ring`, `popover`, a new `panel` for the content panel) and a `surface-raised` colour. Dark gets a lighter surface and a top highlight instead of drop shadows. The contrast theme keeps its 1 px dark edges unchanged.
- Findings in a list are plain rows with a separator, not tinted boxes.

## Not known

- Safari's shipped version and whether Firefox ships it this year.
- Exact outline curve in each engine (spec leaves it open); the focus ring was checked in Chromium and WebKit only.

## Sources

MDN `corner-shape` and its browser-compat-data (`css/properties/corner-shape.json`); CSS Borders and Box Decorations 4 (drafts.csswg.org/css-borders-4/), section 3.7 and Rendering corner-shape; Playwright engines in this repo (Chromium 159, Firefox 159, WebKit 27.2). caniuse and Chrome Platform Status were not readable from here.
