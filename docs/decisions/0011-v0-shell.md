# 0011 V0 shell: routes, tokens and new packages

Status: accepted

## Routes survive a reload with ids in the query string (VD14)

Ids are made in the browser, so no page exists for `/p/<id>` at build time, and the PoC prerenders every page with `adapter-static` and no fallback. v1 keeps that and puts ids in the query string: `/p/?id=…`, `/p/sources/?id=…`, `/p/read/?id=…&source=…`, and so on. Every path is a prerendered page, so a hard reload or a pasted link works on any static host with no rewrite rule.

Every page is a folder with an `index.html` (`trailingSlash = 'always'`). Pages named `p.html` and `p/sources.html` would clash with the `p/` folder on GitHub Pages, and a static host serves a folder's `index.html` for `/p/` and redirects `/p` to it with the query kept. The e2e suite checks reload and direct open against `python3 -m http.server` on the build, which does no more than that.

The other option was one fallback page served for every path. It needs a rewrite on the host, and the host isn't chosen yet (VD12): Cloudflare Pages and Netlify each configure it their own way, and GitHub Pages can only do it through `404.html`, which answers with a 404 status. Query ids also give V8's service worker a fixed list of pages to precache. The cost is a less tidy URL.

## Tokens and fonts

- `apps/web/src/lib/styles/tokens.json` is the design system's (v2, 2026-12-10) plus two groups the design system kept elsewhere: `motion` (its generator wrote the durations and curves in by hand) and `type.fallbacks`.
- `type.fallbacks` are metric-matched local faces, so the swap from Arimo or Tinos (Chromebooks' Arial and Times) to the bundled font doesn't move lines: Hanken Grotesk over Arimo is `size-adjust` 99.13%, Literata over Tinos 111.26%. Measured with fonttools from the shipped woff2 files and Arial and Times New Roman (metric-compatible with Arimo and Tinos): mean advance width over a pangram and digits, then the OS/2 typo metrics divided by it.
- `scripts/gen-tokens.mjs` writes `tokens.css` and the type and motion block at the top of `bundle.css`. Both are checked in and rebuilt by `pnpm check` and `pnpm build`.
- The light highlighter values that scans keep in dark mode (`.q-paper--white`) were hex in the design system's `bundle.css`. They are now generated from `tokens.json`, so no hand-written CSS holds a colour.
- The four woff2 files are the design system's (sha256 checked against the artifact). Their OFL texts ship beside them in `static/fonts/`.
- Light is the only theme set without `data-theme`; dark and contrast apply with `data-theme` on `<html>`. Following the system setting is V10's theme pass, so the token layer and `bundle.css`'s `[data-theme="dark"]` rules can't disagree before then.

## The style gate

`stylelint.config.mjs` uses built-in rules only (ui-plan.md, Keeping it consistent). The escape hatch is `/* stylelint-disable-next-line -- raw: <why> */`: one comment exempts the next line from every rule, and `reportDescriptionlessDisables` fails a disable with no reason. `tokens.test.ts` lints a broken sample for each rule, so a loosened rule fails a test, and checks every contrast pair in ui-plan.md's Highlighter palette against `tokens.json`. The generated `tokens.css` is the one file the gate skips, and Biome skips both CSS files (it would reflow `bundle.css` out of the design system's layout).

## Shell, questions and checks

- The project route's layout (`routes/p/+layout.svelte`) owns the `ProjectSession` and hands it to pages through context, so one tab holds one Web Lock however many pages it visits. The R9 banner lives there too.
- Questions are a `questions` map in the doc, at most 8. Each takes the lowest colour slot (1 to 8) no live question holds; slots 1 to 3 have the design system's tints and 4 to 8 are neutral until it gives them colours.
- A note's `questions` map holds `{ order, filedAt }` per question, and `primaryQuestionId` names one of them. Backup import checks that every filed question exists, but not that the primary is one of the filed: two devices merging can leave it pointing at a question the other unfiled. Nothing shows the primary yet; V5's question rules settle that case.
- `order` on notes, sources and questions is read as the id when absent, so PoC docs need no migration.
- Checks run in `checks.worker` through the same `rpc` as the other workers.
- The design system's Card is a class, not a component. The project menu lists projects and "All projects" only; settings and the project search wait for the palette.

## New packages (approved 2026-12-10)

| Package | Version | Licence | For |
| --- | --- | --- | --- |
| stylelint | ^18.2.0 (dev) | MIT | The style gate |
| postcss-html | ^2.0.1 (dev) | MIT | Lets stylelint read `<style>` blocks in `.svelte` files |
| @phosphor-icons/core | 2.1.1 | MIT | Icons (duotone), imported as SVG |
| Literata, Hanken Grotesk | design system v2 subsets | OFL 1.1, no Reserved Font Name | Fonts |
