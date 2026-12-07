// Dates are 'YYYY-MM-DD' strings in the device's local calendar. Weeks are ISO 8601 (Mon–Sun).
const pad = (n) => String(n).padStart(2, '0');
const parts = (s) => s.split('-').map(Number);

export function isoWeek(dateStr) {
  const [y, m, d] = parts(dateStr);
  const t = new Date(Date.UTC(y, m - 1, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day); // Thursday of this week decides the year
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${pad(week)}`;
}

export function excelSerialToISO(n) {
  const t = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(dateStr, n) {
  const [y, m, d] = parts(dateStr);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
