import { getContext, setContext } from 'svelte';
import type { ProjectSession } from './storage/project.svelte.ts';

// The project layout owns the session and remounts its page when the project changes, so a page reads it
// once, at init.
const KEY = Symbol('session');
export const provideSession = (get: () => ProjectSession) => setContext(KEY, get);
export const useSession = () => getContext<() => ProjectSession>(KEY)();
