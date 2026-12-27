const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

type DateParts = { year: number; month: number; day: number };

function parseDateOnly(value: string): DateParts {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return { year, month: month || 1, day: day || 1 };
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function toOrdinal(parts: DateParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

function fromOrdinal(ordinal: number): DateParts {
  const date = new Date(ordinal);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

function formatDay(parts: DateParts): string {
  return `${parts.day} ${MONTH_LABELS[parts.month - 1]} ${parts.year}`;
}

export function kolkataTodayIso(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Five locked calendar days ending on the investment day-of-month, clamped in short months. */
export function withdrawalLockForMonth(investedDate: string, year: number, month: number): {
  start: DateParts;
  end: DateParts;
  days: DateParts[];
} {
  const investedDay = parseDateOnly(investedDate).day;
  const endDay = Math.min(investedDay, daysInMonth(year, month));
  const end = { year, month, day: endDay };
  const start = fromOrdinal(toOrdinal(end) - 4 * 24 * 60 * 60 * 1000);
  const days: DateParts[] = [];
  for (let ordinal = toOrdinal(start); ordinal <= toOrdinal(end); ordinal += 24 * 60 * 60 * 1000) {
    days.push(fromOrdinal(ordinal));
  }
  return { start, end, days };
}

function isLockedOn(investedDate: string, today: DateParts): boolean {
  for (const delta of [-1, 0, 1]) {
    const month = addMonths(today.year, today.month, delta);
    const lock = withdrawalLockForMonth(investedDate, month.year, month.month);
    if (toOrdinal(today) >= toOrdinal(lock.start) && toOrdinal(today) <= toOrdinal(lock.end)) {
      return true;
    }
  }
  return false;
}

export function isWithdrawalWindowOpen(investedDate: string | null | undefined, todayIso = kolkataTodayIso()): boolean {
  if (!investedDate) return false;
  const today = parseDateOnly(todayIso);
  const invested = parseDateOnly(investedDate);
  if (toOrdinal(today) < toOrdinal(invested)) return false;
  return !isLockedOn(investedDate, today);
}

function nextOpenDate(investedDate: string, todayIso: string): DateParts {
  const today = parseDateOnly(todayIso);
  let cursor = toOrdinal(today);
  const investedOrdinal = toOrdinal(parseDateOnly(investedDate));
  if (cursor < investedOrdinal) {
    cursor = investedOrdinal;
  }
  for (let step = 0; step < 40; step += 1) {
    const parts = fromOrdinal(cursor);
    if (isWithdrawalWindowOpen(investedDate, `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`)) {
      return parts;
    }
    cursor += 24 * 60 * 60 * 1000;
  }
  return today;
}

function joinDates(days: DateParts[]): string {
  const labels = days.map((day) => String(day.day));
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

function relevantLock(investedDate: string, today: DateParts) {
  for (const delta of [-1, 0, 1]) {
    const month = addMonths(today.year, today.month, delta);
    const lock = withdrawalLockForMonth(investedDate, month.year, month.month);
    if (toOrdinal(today) >= toOrdinal(lock.start) && toOrdinal(today) <= toOrdinal(lock.end)) {
      return lock;
    }
  }
  return withdrawalLockForMonth(investedDate, today.year, today.month);
}

export function withdrawalWindowMessage(investedDate: string, todayIso = kolkataTodayIso()): string {
  const today = parseDateOnly(todayIso);
  const lock = relevantLock(investedDate, today);
  const lockedLabel = `${formatDay(lock.start)} to ${formatDay(lock.end)}`;
  if (isWithdrawalWindowOpen(investedDate, todayIso)) {
    return `Withdrawals for this investment are locked from ${lockedLabel}, and the same dates stay locked every month. You can request a withdrawal on the other dates.`;
  }
  const nextOpen = nextOpenDate(investedDate, todayIso);
  return `Withdrawals for this investment are locked from ${lockedLabel}. The next open date is ${formatDay(nextOpen)}.`;
}
