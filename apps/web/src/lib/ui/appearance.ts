import { strings } from '../strings.ts';
import type { MenuItem } from './Menu.svelte';
import { prefs, setTheme, type Theme } from './prefs.svelte.ts';

// The Theme choice for a menu (the project menu, Start's): Match my device, Light, Dark, More contrast.
export function themeItems(): (MenuItem | { heading: string })[] {
  const options: [Theme, string][] = [
    ['system', strings.themeSystem],
    ['light', strings.themeLight],
    ['dark', strings.themeDark],
    ['contrast', strings.themeContrast],
  ];
  return [
    { heading: strings.theme },
    ...options.map(([value, label]) => ({ label, checked: prefs.theme === value, onselect: () => setTheme(value) })),
  ];
}
