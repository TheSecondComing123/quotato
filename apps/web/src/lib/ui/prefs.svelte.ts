import { SvelteMap } from 'svelte/reactivity';

// What the student chose for how screens look, kept in this browser (not in the project).

export type Density = 'comfortable' | 'compact';

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

export type Theme = 'system' | 'light' | 'dark' | 'contrast';

const DENSITY = 'quotato:density';
const THEME = 'quotato:theme';
const stored = read(THEME);
export const prefs = $state<{ density: Density; theme: Theme }>({
  density: read(DENSITY) === 'compact' ? 'compact' : 'comfortable',
  theme: stored === 'light' || stored === 'dark' || stored === 'contrast' ? stored : 'system',
});
export function setDensity(d: Density) {
  prefs.density = d;
  write(DENSITY, d);
}

// The same rule app.html applies before the first paint: a chosen theme, else the device's, more contrast over dark over light.
export function applyTheme() {
  const t = prefs.theme;
  document.documentElement.dataset.theme =
    t !== 'system'
      ? t
      : matchMedia('(prefers-contrast: more)').matches
        ? 'contrast'
        : matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
}
export function setTheme(t: Theme) {
  prefs.theme = t;
  write(THEME, t);
  applyTheme();
}

// Group folds: what the student opened or closed, by screen and group. Only their own choices are kept, so a
// group's default (a "Ready" group starts closed) can change without being overridden by an old visit.
const live = new SvelteMap<string, Record<string, boolean>>();
const saved = new Map<string, Record<string, boolean>>();
const choices = (key: string): Record<string, boolean> => {
  const now = live.get(key);
  if (now) return now;
  let c = saved.get(key);
  if (!c) {
    try {
      c = JSON.parse(read(`quotato:folds:${key}`) ?? '{}') as Record<string, boolean>;
    } catch {
      c = {};
    }
    saved.set(key, c);
  }
  return c;
};
export const isOpen = (key: string, id: string, open = true): boolean => choices(key)[id] ?? open;
export function setOpen(key: string, ids: string[], open: boolean) {
  const c = { ...choices(key), ...Object.fromEntries(ids.map((id) => [id, open])) };
  live.set(key, c);
  write(`quotato:folds:${key}`, JSON.stringify(c));
}
