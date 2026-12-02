import { expect, test } from '@jest/globals';
import {
  decimal,
  entryAmounts,
  workSummary,
} from '../src/services/workAmounts.js';

const work = {
  calculationType: 'hourly',
  rate: 300000,
  source: 'agent',
  commissionType: 'perUnit',
  commissionRate: 20000,
};

test('calculates direct and agent earnings independently of paid cash', () => {
  const agent = entryAmounts(work, { units: 10 });
  const direct = entryAmounts(
    { ...work, source: 'direct' },
    { units: 10, commissionOverride: 500 },
  );
  expect(agent).toMatchObject({
    units: 100000,
    amount: 3000000,
    commission: 200000,
  });
  expect(direct.commission).toBe(0);
  expect(
    workSummary({
      ...agent,
      expenses: 550000,
      received: 1000000,
      paid: 200000,
    }),
  ).toMatchObject({
    units: 10,
    costs: 750000,
    earned: 2250000,
    customerPending: 2000000,
    expensesPending: 550000,
    cashFlow: 800000,
  });
  expect(workSummary({ ...direct, expenses: 550000 }).earned).toBe(2450000);
});

test('rounds fractional amounts to paise and supports daily rates and commission modes', () => {
  expect(entryAmounts(work, { units: '8.5', rate: 12345 }).amount).toBe(104933);
  expect(
    entryAmounts(work, { units: '8.5', commissionOverride: 0 }).commission,
  ).toBe(0);
  expect(
    entryAmounts(work, { units: '8.5', commissionOverride: 99 }).commission,
  ).toBe(99);
  expect(
    entryAmounts(
      {
        ...work,
        calculationType: 'quantity',
        commissionType: 'percentage',
        commissionRate: decimal('2.5', 'Percentage'),
      },
      { units: '2.5', rate: 101 },
    ),
  ).toMatchObject({ amount: 253, commission: 6 });
  expect(
    entryAmounts(
      {
        ...work,
        calculationType: 'fixed',
        commissionType: 'fixed',
        commissionRate: 199,
      },
      { rate: 1000 },
    ),
  ).toMatchObject({ units: 0, amount: 1000, commission: 199 });
  expect(
    entryAmounts({ ...work, calculationType: 'daily' }, { units: '1.5' })
      .amount,
  ).toBe(450000);
  expect(() => entryAmounts(work, { units: '1.00001' })).toThrow();
  expect(() => entryAmounts(work, { units: 1, rate: 0.5 })).toThrow();
});
