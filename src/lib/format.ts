export const inr = (value: number, opts?: { decimals?: boolean }): string => {
  const rounded = Math.round(value);
  return `₹${rounded.toLocaleString('en-IN', {
    maximumFractionDigits: opts?.decimals ? 2 : 0,
    minimumFractionDigits: opts?.decimals ? 2 : 0,
  })}`;
};

/** Compact Indian money format: ₹2.14L, ₹1.2Cr, ₹42,000. */
export const inrCompact = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1_00_00_000) {
    const v = abs / 1_00_00_000;
    return `${sign}₹${trim(v, 2)}Cr`;
  }
  if (abs >= 1_00_000) {
    const v = abs / 1_00_000;
    return `${sign}₹${trim(v, 2)}L`;
  }
  if (abs >= 1_000) {
    const v = abs / 1_000;
    return `${sign}₹${trim(v, abs >= 10_000 ? 0 : 1)}k`;
  }
  return `${sign}₹${Math.round(abs)}`;
};

const trim = (value: number, maxDecimals: number): string => {
  const fixed = value.toFixed(maxDecimals);
  return fixed.replace(/\.0+$|(\.\d*?)0+$/, '$1');
};

export const pct = (value: number, decimals = 0): string =>
  `${value.toFixed(decimals)}%`;

export const addDays = (date: Date, days: number): Date => {
  const copy = new Date(date);
  copy.setHours(12, 0, 0, 0);
  copy.setDate(copy.getDate() + days);
  return copy;
};

export const shortDate = (date: Date): string =>
  date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const longDate = (date: Date): string =>
  date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

export const daysLabel = (days: number): string => {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
};

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const uid = (): string => Math.random().toString(36).slice(2, 10);

export const greeting = (date = new Date()): string => {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
};
