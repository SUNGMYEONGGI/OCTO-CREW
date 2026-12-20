import type { State } from './types';

export function monthlyBudget(state: State, date = new Date()) {
  const month = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  const limit = state.settings.monthlyLimitUsd;
  const spent = state.apiSpend[month] || 0;
  // Decimal USD boundaries can land one floating-point step below an integer.
  const ratio = limit ? spent * 100 / limit : 0;
  const percent = Math.floor(ratio + ratio * Number.EPSILON);
  return { month, limit, spent, percent, blocked: limit > 0 && spent >= limit };
}
