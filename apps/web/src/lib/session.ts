import { getContext, setContext } from 'svelte';
import { beforeNavigate, type NavigationTarget } from '$app/navigation';
import { flushFolder, folderDue } from './folder.svelte.ts';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';

// The project layout owns the session and remounts its page when the project changes, so a page reads it
// once, at init.
const KEY = Symbol('session');
export const provideSession = (get: () => ProjectSession) => setContext(KEY, get);
export const useSession = () => getContext<() => ProjectSession>(KEY)();

// Leaving with a change the browser hasn't stored drops it, so closing the tab or navigating out asks
// first. `stays` names the in-app destinations that keep the session open.
export function askBeforeLeaving(
  get: () => ProjectSession | undefined,
  stays: (to: NavigationTarget | null) => boolean,
) {
  beforeNavigate((nav) => {
    const s = get();
    if (!s || (!nav.willUnload && stays(nav.to))) return;
    // Out of the project in the app, its folder write goes out now; closing the tab would drop it.
    if (!nav.willUnload) flushFolder(s);
    if (!(s.saving > 0 || s.unsaved || (nav.willUnload && folderDue(s)))) return;
    // On unload, cancel() shows the browser's own leave prompt.
    if (nav.willUnload || !confirm(strings.leaveUnsaved)) nav.cancel();
  });
}
