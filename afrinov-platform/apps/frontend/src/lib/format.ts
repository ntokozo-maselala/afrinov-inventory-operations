// Number/date formatting helpers. Centralised so the whole app formats the
// same way (especially quantities, which must display as `1,234.0000` to
// preserve precision and align in tables).

const qty = new Intl.NumberFormat('en-ZA', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
const qtyFixed = new Intl.NumberFormat('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const intFmt = new Intl.NumberFormat('en-ZA');

export function formatNumber(n: number, opts?: { fixed?: boolean }): string {
  if (Number.isNaN(n) || !Number.isFinite(n)) return '—';
  return (opts?.fixed ? qtyFixed : qty).format(n);
}

/**
 * A quantity as the API sends it (a decimal string such as "12.5000"), formatted
 * as formatNumber does but from the digits themselves, so a figure with more
 * digits than a JavaScript number holds keeps them all. Anything that is not a
 * plain decimal falls back to formatNumber.
 */
export function formatQuantityText(text: string): string {
  if (!/^-?\d+(\.\d+)?$/.test(text)) return formatNumber(Number(text));
  // Intl formats a numeric string exactly (ES2023); the ES2022 types know only numbers.
  return qty.format(text as unknown as number);
}

export function formatInt(n: number): string {
  if (Number.isNaN(n) || !Number.isFinite(n)) return '—';
  return intFmt.format(Math.round(n));
}

// ISO → "12 Aug 2026, 14:32"
const dateTime = new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' });

export function formatDateTime(iso: string): string {
  try { return dateTime.format(new Date(iso)); } catch { return iso; }
}

export function formatDate(iso: string): string {
  try { return date.format(new Date(iso)); } catch { return iso; }
}

const saDateTime = new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Johannesburg' });
const dayOnly = new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** An instant in South African time, whatever the device's time zone: "25 Dec 2026, 13:27" (ADR-041). */
export function formatSaDateTime(at: Date): string {
  return saDateTime.format(at);
}

const saDayOnly = new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Johannesburg' });

/** The South African day of an instant, whatever the device's time zone: "01 Oct 2026" for 2026-09-30T23:30Z (ADR-041). */
export function formatSaDay(iso: string): string {
  try { return saDayOnly.format(new Date(iso)); } catch { return iso; }
}

/** A calendar day (YYYY-MM-DD) as written, never moved by the device's time zone: "08 Jan 2027". */
export function formatDayOnly(day: string): string {
  try { return dayOnly.format(new Date(`${day.slice(0, 10)}T00:00:00Z`)); } catch { return day; }
}