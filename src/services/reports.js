import Transaction from '../models/Transaction.js';
import Category from '../models/Category.js';
import { dateValue, dayKey, shiftDay, timeZone } from '../utils/ledgerDate.js';

function shiftMonth(first, amount) {
  const cursor = new Date(first + 'T12:00:00.000Z');
  cursor.setUTCMonth(cursor.getUTCMonth() + amount);
  return cursor.toISOString().slice(0, 10);
}

export function periodRange(period, anchor = dayKey(), rolling = false) {
  if (period === 'day') return { from: anchor, to: anchor };
  if (period === 'week') {
    if (rolling) return { from: shiftDay(anchor, -6), to: anchor };
    const weekday = new Date(anchor + 'T12:00:00Z').getUTCDay();
    const from = shiftDay(anchor, -((weekday + 6) % 7));
    return { from, to: shiftDay(from, 6) };
  }
  const from = period === 'month' ? anchor.slice(0, 7) + '-01' : anchor.slice(0, 4) + '-01-01';
  return { from, to: shiftDay(shiftMonth(from, period === 'month' ? 1 : 12), -1) };
}

const asTotals = (income, expense) => ({ income, expense, profit: income - expense });
const reportFilter = (businessId, range) => ({
  businessId,
  isDeleted: false,
  type: { $in: ['income', 'expense'] },
  date: { $gte: dateValue(range.from), $lte: dateValue(range.to, true) },
});

export async function summarize(businessId, period, range) {
  const byMonth = period === 'year';
  const rows = await Transaction.aggregate([
    { $match: reportFilter(businessId, range) },
    { $group: {
      _id: { $dateToString: { format: byMonth ? '%Y-%m' : '%Y-%m-%d', date: '$date', timezone: timeZone } },
      income: { $sum: { $cond: [{ $eq: ['$type', 'income'] }, '$amount', 0] } },
      expense: { $sum: { $cond: [{ $eq: ['$type', 'expense'] }, '$amount', 0] } },
    } },
  ]);
  const indexed = new Map(rows.map(row => [row._id, row]));
  const buckets = [];
  for (let date = range.from; date <= range.to; date = byMonth ? shiftMonth(date, 1) : shiftDay(date, 1)) {
    const key = byMonth ? date.slice(0, 7) : date;
    const row = indexed.get(key);
    buckets.push({ date: key, ...asTotals(row?.income ?? 0, row?.expense ?? 0) });
  }
  const totals = buckets.reduce((sum, row) => ({
    income: sum.income + row.income, expense: sum.expense + row.expense,
  }), { income: 0, expense: 0 });
  return { period, ...range, ...asTotals(totals.income, totals.expense), buckets };
}

export async function summarizeCategories(businessId, range) {
  return Transaction.aggregate([
    { $match: reportFilter(businessId, range) },
    { $group: { _id: { categoryId: '$categoryId', type: '$type' }, amount: { $sum: '$amount' } } },
    { $lookup: {
      from: Category.collection.name,
      localField: '_id.categoryId',
      foreignField: '_id',
      pipeline: [{ $match: { businessId } }, { $project: { name: 1 } }],
      as: 'category',
    } },
    { $project: {
      _id: 0,
      categoryId: '$_id.categoryId',
      type: '$_id.type',
      name: { $ifNull: [{ $first: '$category.name' }, 'Uncategorized'] },
      amount: 1,
    } },
    { $sort: { amount: -1, name: 1 } },
  ]);
}
