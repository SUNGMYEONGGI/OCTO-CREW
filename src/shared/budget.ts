import type { State } from './types';

export function monthlyBudget(state: State, date = new Date()) {
  const month = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  const limit = state.settings.monthlyLimitUsd;
  const spent = state.apiSpend[month] || 0;
  const percent = limit ? Math.floor(spent * 100 / limit) : 0;
  return { month, limit, spent, percent, blocked: limit > 0 && spent >= limit };
}
