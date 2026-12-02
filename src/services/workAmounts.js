import ApiError from '../utils/ApiError.js';

export const scale = 10000;
const maxInput = 1_000_000_000_000;
const invalid = (message) => {
  throw new ApiError(422, message);
};

export function paise(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maxInput) {
    invalid(`${label} must be a valid amount in whole paise.`);
  }
  return value;
}

export function decimal(value, label, maximum = 1_000_000_000) {
  const text =
    typeof value === 'string' || typeof value === 'number'
      ? String(value).trim()
      : '';
  if (!/^\d+(?:\.\d{1,4})?$/.test(text) || Number(text) > maximum) {
    invalid(
      `${label} must be a non-negative number with up to four decimal places.`,
    );
  }
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * scale + Number(fraction.padEnd(4, '0'));
}

function rounded(left, right, divisor) {
  const denominator = BigInt(divisor);
  return paise(
    Number((BigInt(left) * BigInt(right) + denominator / 2n) / denominator),
    'Calculated amount',
  );
}

export function entryAmounts(work, input) {
  const fixed = work.calculationType === 'fixed';
  const units = fixed ? 0 : decimal(input.units, 'Working units');
  if (!fixed && units === 0)
    invalid('Working units must be greater than zero.');
  const rate = paise(input.rate ?? work.rate, fixed ? 'Fixed amount' : 'Rate');
  const amount = fixed ? rate : rounded(units, rate, scale);
  let commission = 0;
  if (work.source === 'agent' && input.commissionOverride !== 0) {
    if (input.commissionOverride != null)
      commission = paise(input.commissionOverride, 'Commission');
    else if (work.commissionType === 'percentage')
      commission = rounded(amount, work.commissionRate, 100 * scale);
    else if (work.commissionType === 'perUnit')
      commission = rounded(fixed ? scale : units, work.commissionRate, scale);
    else commission = work.commissionRate;
  }
  return { units, rate, amount, commission };
}

export function workSummary(totals = {}) {
  const {
    units = 0,
    amount = 0,
    commission = 0,
    expenses = 0,
    received = 0,
    paid = 0,
  } = totals;
  const costs = commission + expenses;
  return {
    units: units / scale,
    amount,
    commission,
    expenses,
    costs,
    earned: amount - costs,
    received,
    customerPending: amount - received,
    paid,
    expensesPending: costs - paid,
    cashFlow: received - paid,
  };
}
