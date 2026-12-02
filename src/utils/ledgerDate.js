export const timeZone = 'Asia/Kolkata';
const dayMs = 86400000;
const offsetMs = 19800000;
const calendarDate = /^\d{4}-\d{2}-\d{2}$/;

export function dayKey(date = new Date()) {
  return new Date(date.valueOf() + offsetMs).toISOString().slice(0, 10);
}

export function dateValue(value, end = false) {
  if (typeof value !== 'string') return null;
  if (calendarDate.test(value)) {
    const utc = new Date(value + 'T00:00:00.000Z');
    if (!Number.isFinite(utc.valueOf()) || utc.toISOString().slice(0, 10) !== value) return null;
    return new Date(utc.valueOf() - offsetMs + (end ? dayMs - 1 : 0));
  }
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  if (!dateValue(value.slice(0, 10))) return null;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? date : null;
}

export function shiftDay(key, days) {
  return dayKey(new Date(dateValue(key).valueOf() + days * dayMs));
}
