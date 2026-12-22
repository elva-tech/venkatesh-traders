export function compareDates(left: string | null | undefined, right: string | null | undefined): number {
  const leftValue = left?.trim() ?? '';
  const rightValue = right?.trim() ?? '';
  if (!leftValue && !rightValue) return 0;
  if (!leftValue) return 1;
  if (!rightValue) return -1;
  return leftValue.localeCompare(rightValue);
}

export function compareDatesDesc(left: string | null | undefined, right: string | null | undefined): number {
  const leftValue = left?.trim() ?? '';
  const rightValue = right?.trim() ?? '';
  if (!leftValue && !rightValue) return 0;
  if (!leftValue) return 1;
  if (!rightValue) return -1;
  return rightValue.localeCompare(leftValue);
}

export function sortByDateAsc<T>(
  rows: T[],
  getDate: (row: T) => string | null | undefined
): T[] {
  return [...rows].sort((left, right) => compareDates(getDate(left), getDate(right)));
}

export function sortByDateDesc<T>(
  rows: T[],
  getDate: (row: T) => string | null | undefined
): T[] {
  return [...rows].sort((left, right) => compareDatesDesc(getDate(left), getDate(right)));
}
