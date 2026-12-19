export const AGREEMENT_DAYS = 365;

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

export function agreementEndDate(investedDate: string): Date {
  const start = parseDateOnly(investedDate);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  end.setDate(end.getDate() + AGREEMENT_DAYS);
  return end;
}

export function daysUntilAgreementEnd(investedDate: string, today = new Date()): number {
  const end = agreementEndDate(investedDate);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.ceil((endDay.getTime() - startOfToday.getTime()) / (24 * 60 * 60 * 1000));
}

export function isAgreementExpired(investedDate: string | null | undefined, today = new Date()): boolean {
  if (!investedDate) return false;
  return daysUntilAgreementEnd(investedDate, today) < 0;
}

export const RENEW_TO_WITHDRAW_MESSAGE = 'Renew this agreement to withdraw.';
