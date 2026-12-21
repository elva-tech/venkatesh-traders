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

/** Six calendar days ending on the investment day-of-month, clamped in short months. */
export function withdrawalWindowForMonth(investedDate: string, year: number, month: number): {
  start: DateParts;
  end: DateParts;
  days: DateParts[];
} {
  const investedDay = parseDateOnly(investedDate).day;
  const endDay = Math.min(investedDay, daysInMonth(year, month));
  const end = { year, month, day: endDay };
  const start = fromOrdinal(toOrdinal(end) - 5 * 24 * 60 * 60 * 1000);
  const days: DateParts[] = [];
  for (let ordinal = toOrdinal(start); ordinal <= toOrdinal(end); ordinal += 24 * 60 * 60 * 1000) {
    days.push(fromOrdinal(ordinal));
  }
  return { start, end, days };
}

export function isWithdrawalWindowOpen(investedDate: string | null | undefined, todayIso = kolkataTodayIso()): boolean {
  if (!investedDate) return false;
  const today = parseDateOnly(todayIso);
  const invested = parseDateOnly(investedDate);
  if (toOrdinal(today) < toOrdinal(invested)) return false;

  for (const delta of [-1, 0, 1]) {
    const month = addMonths(today.year, today.month, delta);
    const window = withdrawalWindowForMonth(investedDate, month.year, month.month);
    if (toOrdinal(today) >= toOrdinal(window.start) && toOrdinal(today) <= toOrdinal(window.end)) {
      return true;
    }
  }
  return false;
}

function nextWithdrawalWindow(investedDate: string, todayIso: string) {
  const today = parseDateOnly(todayIso);
  for (let delta = 0; delta < 14; delta += 1) {
    const month = addMonths(today.year, today.month, delta);
    const window = withdrawalWindowForMonth(investedDate, month.year, month.month);
    if (toOrdinal(window.end) < toOrdinal(today)) continue;
    if (toOrdinal(window.end) < toOrdinal(parseDateOnly(investedDate))) continue;
    return window;
  }
  return withdrawalWindowForMonth(investedDate, today.year, today.month);
}

function joinDates(days: DateParts[]): string {
  const labels = days.map((day) => String(day.day));
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

export function withdrawalWindowMessage(investedDate: string, todayIso = kolkataTodayIso()): string {
  const window = nextWithdrawalWindow(investedDate, todayIso);
  const sameMonth = window.start.month === window.end.month && window.start.year === window.end.year;
  const recurring = sameMonth
    ? `${joinDates(window.days)} of each month`
    : `${formatDay(window.start)} to ${formatDay(window.end)}`;
  return `You can only request a withdrawal for this investment on ${recurring}. The next dates are ${formatDay(window.start)} to ${formatDay(window.end)}, and this window repeats every month.`;
}
