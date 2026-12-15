import type { Incoming } from './backup.ts';

// `paste`: what Home's "Add your first source" box was given, for that project's Sources screen to add as its own
// paste. `merge`: a backup of a project that is here, for that project's writer tab to merge or open as a copy (R13);
// raw, since its files go to IndexedDB, which can't store a proxy.
class Handoff {
  paste?: { projectId: string; text: string; html?: string };
  merge = $state.raw<{ projectId: string; incoming: Incoming } | undefined>();
}
export const handoff = new Handoff();
