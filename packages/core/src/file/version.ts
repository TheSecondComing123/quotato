export const APP_VERSION = '0.1.0';

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
// undefined when the version is malformed.
export function newerThanApp(v: unknown): boolean | undefined {
  const m = typeof v === 'string' ? VERSION.exec(v) : null;
  if (!m) return undefined;
  const ours = APP_VERSION.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = Number(m[i + 1]) - (ours[i] as number);
    if (d) return d > 0;
  }
  return false;
}
