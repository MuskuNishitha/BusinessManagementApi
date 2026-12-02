import { expect, test } from '@jest/globals';
import { dateValue, dayKey, shiftDay } from '../src/utils/ledgerDate.js';
import { periodRange } from '../src/services/reports.js';

test('date-only filters include the complete day in India', () => {
  expect(dateValue('2026-12-01').toISOString()).toBe('2026-11-30T18:30:00.000Z');
  expect(dateValue('2026-12-01', true).toISOString()).toBe('2026-12-01T18:29:59.999Z');
  expect(dayKey(new Date('2026-11-30T18:30:00.000Z'))).toBe('2026-12-01');
  expect(dateValue('2026-02-29')).toBeNull();
  expect(dateValue('2026-02-30T12:00:00Z')).toBeNull();
});

test('report ranges handle weeks across years and leap months', () => {
  expect(periodRange('week', '2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  expect(periodRange('week', '2027-01-01', true)).toEqual({ from: '2026-12-26', to: '2027-01-01' });
  expect(periodRange('month', '2028-02-14')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  expect(shiftDay('2027-01-01', -2)).toBe('2026-12-30');
});
