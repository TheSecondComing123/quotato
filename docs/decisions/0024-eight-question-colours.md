# 0024 Eight question colours

Status: built 2026-12-16.

## Why

A project can have eight questions (`MAX_QUESTIONS`) and only the first three had a colour. Questions four to eight read as neutral, so on a large project five of eight looked the same on a chip, a bar segment or a highlight.

## What changed

- `tokens.json`: question slots 4 to 8 get a tint and an ink in light, dark and contrast, generated into `tokens.css`, the top of `bundle.css` and `reader.css` by `scripts/gen-tokens.mjs`. New hues: green, violet, orange, cyan, plum.
- `Chip`, `Dot` and the reader's `Tone` take every slot; slot 0 (overflow) stays neutral.
- Chips and bars carry the number ("Q4") so the colour is never the only cue.

## What holds, what does not

- Holds: ink on surface 4.5:1, ink on its own tint 3:1, text on a highlight tint 14:1 in light, in all three themes (`tokens.test.ts`). The eight inks are at least ΔE 21.9 apart for normal vision.
- Does not hold: the old rule that every ink stays ΔE 35 apart under all three colour-vision simulations. Eight hues cannot do that; a greedy search found no set better than about ΔE 9 to 14 for the new slots. The number in the chip is the primary cue and the colour the second, so a student who cannot tell Q4 from Q7 by colour still can by label.
