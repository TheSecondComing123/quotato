// QuotaExceededError is never silent. y-indexeddb doesn't await its writes, so its failures arrive
// as unhandled rejections; our own stores report through quotaCheck.
export const quota = $state({ exceeded: false });

export function quotaCheck(e: unknown): boolean {
  const hit = e instanceof DOMException && e.name === 'QuotaExceededError';
  if (hit) quota.exceeded = true;
  return hit;
}

export function watchQuota() {
  addEventListener('unhandledrejection', (e) => {
    if (quotaCheck(e.reason)) e.preventDefault();
  });
}
