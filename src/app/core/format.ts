const LOCALE = 'en-GB';

const pad = (n: number) => String(n).padStart(2, '0');

/** 65_000 → "1:05", 3_665_000 → "1:01:05" */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function formatKm(metres: number, digits = 2): string {
  return (metres / 1000).toFixed(digits);
}

/** Seconds per km, or null when the distance is too short to mean anything. */
export function paceOf(distanceM: number, durationMs: number): number | null {
  return distanceM >= 50 && durationMs > 0 ? durationMs / distanceM : null;
}

/** 332 → "5:32" */
export function formatPace(secPerKm: number | null): string {
  if (secPerKm === null || !isFinite(secPerKm) || secPerKm >= 3600) return '–:––';
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function formatSpeed(secPerKm: number | null): string {
  return secPerKm === null || !isFinite(secPerKm) || secPerKm <= 0
    ? '–'
    : (3600 / secPerKm).toFixed(1);
}

export function formatDate(ts: number, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(LOCALE, opts).format(ts);
}

export const formatDay = (ts: number) =>
  formatDate(ts, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const formatTime = (ts: number) => formatDate(ts, { hour: '2-digit', minute: '2-digit' });

/**
 * Color of the GPS point: green up to 5 m, orange up to 15 m, red beyond.
 * Rounded first, so that the color always agrees with the metres on screen.
 */
export function accuracyColor(metres: number): string {
  const m = Math.round(metres);
  return m > 15 ? '#d6201a' : m > 5 ? '#ef8a00' : '#0a9422';
}
