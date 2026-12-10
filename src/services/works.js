import mongoose from 'mongoose';
import Business from '../models/Business.js';
import Category from '../models/Category.js';
import Drawer from '../models/Drawer.js';
import Transaction from '../models/Transaction.js';
import Work, {
  WorkEntry,
  WorkPayment,
  calculationTypes,
  commissionTypes,
  statuses,
} from '../models/Work.js';
import ApiError from '../utils/ApiError.js';
import { dateValue } from '../utils/ledgerDate.js';
import { validateLedgerReferences } from './ledgerReferences.js';
import { decimal, entryAmounts, paise, workSummary } from './workAmounts.js';

const conflict = (message) => {
  throw new ApiError(409, message);
};
const invalid = (message) => {
  throw new ApiError(422, message);
};
const missing = (message) => {
  throw new ApiError(404, message);
};
const same = (a, b) => String(a) === String(b);
const text = (value, label, max, required = false) => {
  if (value == null && !required) return '';
  if (
    typeof value !== 'string' ||
    value.trim().length > max ||
    (required && !value.trim())
  ) {
    invalid(`Enter a valid ${label} (up to ${max} characters).`);
  }
  return value.trim();
};
const choice = (value, options, label) => {
  if (!options.includes(value)) invalid(`Select a valid ${label}.`);
  return value;
};
const date = (value) => dateValue(value) ?? invalid('Enter a valid date.');
const ref = (value, label) => {
  if (typeof value !== 'string' || !mongoose.isObjectIdOrHexString(value))
    invalid(`Select a valid ${label}.`);
  return new mongoose.Types.ObjectId(value);
};
const requestKey = (value) => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{12,80}$/.test(value))
    invalid('A submission ID is required.');
  return value;
};

export function presentWork(work) {
  const { revision, totals, ...fields } = work;
  const summary = workSummary({ ...totals, expenses: (totals?.expenses ?? 0) + (totals?.wage ?? 0) });
  if (fields.kind === 'harvesting') {
    summary.minutes = totals?.minutes ?? 0;
    summary.wages = totals?.wage ?? 0;
    summary.commissionPaid = totals?.commissionPaid ?? 0;
    summary.commissionPending = summary.commission - summary.commissionPaid;
    summary.wagesPaid = totals?.wagesPaid ?? 0;
    summary.wagesPending = summary.wages - summary.wagesPaid;
    summary.units = summary.minutes / 60;
    summary.credit = Math.max(0, -summary.customerPending);
    summary.customerPending = Math.max(0, summary.customerPending);
    summary.paymentStatus = !summary.customerPending && (summary.received > 0 || fields.status === 'completed')
      ? 'paid'
      : summary.received > 0 ? 'partial' : 'unpaid';
  }
  return { ...fields, revision, summary };
}

export function presentPayment(payment) {
  const fields =
    typeof payment.toObject === 'function' ? payment.toObject() : payment;
  return { ...fields, transactionId: fields._id };
}

export async function listWorks({
  businessId,
  status,
  kind,
  q,
  page = 1,
  limit = 25,
}) {
  const filter = {
    ...(businessId && { businessId }),
    ...(status && { status }),
    ...(kind && { kind: kind === 'regular' ? { $ne: 'harvesting' } : kind }),
  };
  if (q) {
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: pattern }, { customer: pattern }, { agent: pattern }];
  }
  const [items, total] = await Promise.all([
    Work.find(filter)
      .select('-invoice -harvestingAudit')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Work.countDocuments(filter),
  ]);
  return { items: items.map(presentWork), page, limit, total };
}

export async function workDetails(
  filter,
  { entryPage = 1, paymentPage = 1 } = {},
) {
  const historyLimit = 20;
  // Use one snapshot so the summary, obligations, and payment history agree on refresh.
  return mongoose.connection.transaction(
    async (session) => {
      const work = await Work.findOne(filter).session(session).lean();
      if (!work) missing('Work not found.');
      const scope = { businessId: work.businessId, workId: work._id };
      const activeEntries = { ...scope, removedAt: null };
      const entries = await WorkEntry.find(activeEntries)
        .sort({ date: -1, _id: -1 })
        .skip((entryPage - 1) * historyLimit)
        .limit(historyLimit)
        .session(session)
        .lean();
      const payments = await WorkPayment.find(scope)
        .sort({ date: -1, _id: -1 })
        .skip((paymentPage - 1) * historyLimit)
        .limit(historyLimit)
        .session(session)
        .lean();
      const entryTotal = await WorkEntry.countDocuments(activeEntries).session(session);
      const paymentTotal =
        await WorkPayment.countDocuments(scope).session(session);
      const paidTargets = await WorkPayment.aggregate([
        {
          $match: {
            ...scope,
            entryId: { $in: entries.map((entry) => entry._id) },
            reversedAt: null,
          },
        },
        {
          $group: {
            _id: { entryId: '$entryId', expenseId: '$expenseId', kind: '$kind' },
            amount: { $sum: '$amount' },
          },
        },
      ]).session(session);
      const paidByTarget = Object.fromEntries(
        paidTargets.map((item) => [
          (item._id.kind === 'wage' ? 'wage:' : '') + String(item._id.expenseId ?? item._id.entryId),
          item.amount,
        ]),
      );
      const lockedEntries = [
        ...new Set(paidTargets.map((item) => String(item._id.entryId))),
      ];
      return {
        ...presentWork(work),
        entries,
        payments: payments.map(presentPayment),
        entryPage,
        paymentPage,
        entryTotal,
        paymentTotal,
        historyLimit,
        paidByTarget,
        lockedEntries,
      };
    },
    { readConcern: { level: 'snapshot' } },
  );
}

export async function requireWorksEnabled(businessId, session) {
  if (
    !(await Business.exists({
      _id: businessId,
      'workManagement.enabled': true,
    }).session(session ?? null))
  ) {
    conflict('Work Management is disabled for this business.');
  }
}

export async function requireHarvesting(businessId, session) {
  if (!(await Business.exists({
    _id: businessId,
    'workManagement.enabled': true,
    'workManagement.harvestingEnabled': true,
  }).session(session ?? null))) conflict('Harvesting Management is disabled for this business.');
}

export function workFields(input) {
  const source = choice(
    input.source ?? 'direct',
    ['direct', 'agent'],
    'work source',
  );
  const mobile = text(input.mobile, 'mobile number', 16);
  if (mobile && !/^\+?[1-9]\d{9,14}$/.test(mobile))
    invalid('Enter a valid customer mobile number.');
  const fields = {
    name: text(input.name, 'work name', 100, true),
    customer: text(input.customer, 'customer name', 100, true),
    mobile,
    location: text(input.location, 'location', 200),
    startDate: date(input.startDate),
    calculationType: choice(
      input.calculationType,
      calculationTypes,
      'calculation type',
    ),
    rate: paise(input.rate, 'Default rate'),
    source,
    notes: text(input.notes, 'notes', 500),
    status: choice(input.status ?? 'ongoing', statuses, 'work status'),
  };
  if (source === 'agent') {
    fields.agent = text(input.agent, 'agent name', 100, true);
    fields.commissionType = choice(
      input.commissionType,
      commissionTypes,
      'commission type',
    );
    fields.commissionRate =
      fields.commissionType === 'percentage'
        ? decimal(input.commissionRate, 'Commission percentage', 100)
        : paise(input.commissionRate, 'Commission rate');
  }
  return fields;
}

export async function withWork(scope, update) {
  return mongoose.connection.transaction(async (session) => {
    // Every financial or work mutation writes this document first to serialize settlement and edits.
    const work = await Work.findOneAndUpdate(
      scope,
      { $inc: { revision: 1 } },
      { session },
    ).lean();
    if (!work) missing('Work not found.');
    return update(
      work,
      { businessId: work.businessId, workId: work._id },
      session,
    );
  });
}

export async function changeWork(scope, input) {
  const fields = workFields(input);
  return withWork(scope, async (work, entryScope, session) => {
    await requireWorksEnabled(work.businessId, session);
    if (work.revision !== input.revision)
      conflict('This work changed. Reopen it before saving.');
    if (work.status === 'cancelled' && fields.status !== 'cancelled')
      conflict('Cancelled work cannot be reopened.');
    if (await WorkEntry.exists(entryScope).session(session)) {
      if (
        work.calculationType !== fields.calculationType ||
        work.source !== fields.source
      ) {
        conflict(
          'Calculation type and work source are locked after the first entry.',
        );
      }
      if (
        await WorkEntry.exists({
          ...entryScope,
          date: { $lt: fields.startDate },
        }).session(session)
      ) {
        conflict('The start date must be on or before the first entry.');
      }
    }
    const update = { $set: fields };
    if (fields.source === 'direct')
      update.$unset = { agent: 1, commissionType: 1, commissionRate: 1 };
    return presentWork(
      await Work.findOneAndUpdate(scope, update, { session, returnDocument: 'after' }).lean(),
    );
  });
}

const expenseTotal = (entry) =>
  entry.expenses.reduce((sum, expense) => sum + expense.amount, 0);

export function updateTotals(work, changes) {
  const totals = { ...work.totals };
  for (const [key, delta] of Object.entries(changes)) {
    totals[key] = (totals[key] ?? 0) + delta;
    if (
      !Number.isSafeInteger(totals[key]) ||
      totals[key] < 0 ||
      totals[key] > Number.MAX_SAFE_INTEGER / 4
    ) {
      invalid('Work totals exceed the supported range.');
    }
  }
  if (work.kind !== 'harvesting' && (totals.received ?? 0) > (totals.amount ?? 0))
    conflict('Work amount cannot be below customer payments already received.');
  work.totals = totals;
}

export function saveTotals(work, session) {
  return Work.updateOne(
    { _id: work._id, businessId: work.businessId },
    { $set: { totals: work.totals } },
    { session },
  );
}

async function normalizedExpenses(input, scope, previous, session) {
  if (!Array.isArray(input) || input.length > 30)
    invalid('Add up to 30 expenses per daily entry.');
  const expenses = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') invalid('Enter a valid expense.');
    const categoryId = ref(item.categoryId, 'expense category');
    const retained = previous?.expenses.some((expense) =>
      same(expense.categoryId, categoryId),
    );
    const category = await Category.findOne({
      _id: categoryId,
      businessId: scope.businessId,
      type: 'expense',
      ...(!retained && { isDeleted: false }),
    })
      .session(session)
      .lean();
    if (!category) invalid('Select an expense category from this business.');
    expenses.push({
      categoryId,
      categoryName: category.name,
      amount: paise(item.amount, 'Expense', 1),
      note: text(item.note, 'expense note', 500),
    });
  }
  return expenses;
}

export async function writeWorkEntry(scope, entryId, input, userId) {
  const key = requestKey(input.requestId);
  return withWork(scope, async (work, refScope, session) => {
    const filter = {
      ...refScope,
      ...(entryId ? { _id: entryId } : { requestId: key }),
    };
    const previous = await WorkEntry.findOne(filter).session(session).lean();
    if (previous && (!entryId || previous.lastEditId === key)) return previous;
    if (entryId && !previous) missing('Daily entry not found.');
    await requireWorksEnabled(work.businessId, session);
    if (work.status !== 'ongoing')
      conflict('Daily entries can only be changed on ongoing work.');
    if (previous && previous.updatedAt.toISOString() !== input.updatedAt)
      conflict('This entry changed. Reopen it before saving.');
    if (
      previous &&
      (await WorkPayment.exists({
        ...refScope,
        entryId: previous._id,
        reversedAt: null,
      }).session(session))
    ) {
      conflict('Reverse linked payments before editing this entry.');
    }
    const entryDate = date(input.date);
    if (entryDate < work.startDate)
      invalid('Work date must be on or after the work start date.');
    const suppliedExpenses = input.expenses ?? [];
    const expenses = await normalizedExpenses(
      suppliedExpenses,
      refScope,
      previous,
      session,
    );
    const fields = {
      ...entryAmounts(work, input),
      date: entryDate,
      expenses,
      notes: text(input.notes, 'notes', 500),
    };
    updateTotals(work, {
      units: fields.units - (previous?.units ?? 0),
      amount: fields.amount - (previous?.amount ?? 0),
      commission: fields.commission - (previous?.commission ?? 0),
      expenses: expenseTotal(fields) - (previous ? expenseTotal(previous) : 0),
    });
    const entry = previous
      ? await WorkEntry.findOneAndUpdate(
          filter,
          { ...fields, lastEditId: key },
          { session, returnDocument: 'after' },
        )
      : await new WorkEntry({ ...refScope, ...fields, requestId: key }).save({
          session,
        });
    for (const [index, expense] of entry.expenses.entries()) {
      const { paidAmount = 0, drawerId } = suppliedExpenses[index];
      if (paise(paidAmount, 'Paid amount') === 0) continue;
      await insertPayment(
        work,
        refScope,
        {
          kind: 'expense',
          entryId: String(entry._id),
          expenseId: String(expense._id),
          amount: paidAmount,
          drawerId,
          date: input.date,
          requestId: `${key}:${index}`,
          note: expense.note,
        },
        userId,
        session,
      );
    }
    await saveTotals(work, session);
    return entry;
  });
}

async function insertPayment(work, scope, input, userId, session) {
  const kind = choice(
    input.kind,
    work.kind === 'harvesting' ? ['customer', 'commission', 'wage'] : ['customer', 'commission', 'expense'],
    'payment type',
  );
  const amount = paise(input.amount, 'Payment', 1);
  const drawerId = ref(input.drawerId, 'drawer');
  const entryId =
    kind !== 'customer' ? ref(input.entryId, 'daily entry') : undefined;
  const expenseId =
    kind === 'expense' ? ref(input.expenseId, 'expense') : undefined;
  const type = kind === 'customer' ? 'income' : 'expense';
  let categoryId;
  let outstanding = workSummary(work.totals).customerPending;
  if (entryId) {
    const entry = await WorkEntry.findOne({ ...scope, _id: entryId, removedAt: null }).session(
      session,
    );
    if (!entry) missing('Daily entry not found.');
    const expense = expenseId ? entry.expenses.id(expenseId) : null;
    if (expenseId && !expense) missing('Work expense not found.');
    categoryId = expense?.categoryId;
    const [paid] = await WorkPayment.aggregate([
      {
        $match: {
          ...scope,
          kind,
          entryId,
          ...(expenseId && { expenseId }),
          reversedAt: null,
        },
      },
      { $group: { _id: null, amount: { $sum: '$amount' } } },
    ]).session(session);
    outstanding = (expense?.amount ?? (kind === 'wage' ? entry.wage ?? 0 : entry.commission)) - (paid?.amount ?? 0);
  }
  if (amount > outstanding && !(work.kind === 'harvesting' && kind === 'customer')) conflict('Payment exceeds the outstanding amount.');
  categoryId ??= ref(input.categoryId, 'payment category');
  await validateLedgerReferences({
    ...scope,
    drawerId,
    categoryId,
    type,
    session,
    existing: kind === 'expense' ? { categoryId } : undefined,
  });
  const drawer = work.kind === 'harvesting' ? await Drawer.findOne({ _id: drawerId, businessId: scope.businessId }).select('type name').session(session).lean() : null;
  const fields = {
    ...scope,
    requestId: input.requestId,
    ...(drawer && { drawerName: drawer.name, method: drawer.type }),
    kind,
    entryId,
    expenseId,
    amount,
    drawerId,
    categoryId,
    date: date(input.date),
    note: text(input.note, 'payment note', 500),
    createdBy: userId,
  };
  const payment = await new WorkPayment(fields).save({ session });
  await new Transaction({
    _id: payment._id,
    businessId: scope.businessId,
    workId: scope.workId,
    workPaymentId: payment._id,
    drawerId,
    categoryId,
    type,
    amount,
    date: fields.date,
    createdBy: userId,
    note: fields.note || `Work payment: ${work.name}`,
  }).save({ session });
  updateTotals(work, {
    [kind === 'customer' ? 'received' : 'paid']: amount,
    ...(work.kind === 'harvesting' && kind !== 'customer' && { [kind === 'wage' ? 'wagesPaid' : 'commissionPaid']: amount }),
  });
  return payment;
}

export async function recordWorkPayment(scope, input, userId) {
  const requestId = requestKey(input.requestId);
  return withWork(scope, async (work, refScope, session) => {
    const existing = await WorkPayment.findOne({
      ...refScope,
      requestId,
    }).session(session);
    if (existing) return existing;
    if (work.kind === 'harvesting') {
      await requireHarvesting(work.businessId, session);
      if (work.status === 'cancelled') conflict('Cancelled work cannot accept payments.');
    }
    const payment = await insertPayment(
      work,
      refScope,
      { ...input, requestId },
      userId,
      session,
    );
    await saveTotals(work, session);
    return payment;
  });
}

export async function reverseWorkPayment(scope, paymentId, reason, userId) {
  const reversalReason = text(reason, 'correction reason', 500, true);
  return withWork(scope, async (work, refScope, session) => {
    const payment = await WorkPayment.findOne({
      ...refScope,
      _id: paymentId,
    }).session(session);
    if (!payment) missing('Work payment not found.');
    if (payment.reversedAt) return payment;
    if (work.kind === 'harvesting') await requireHarvesting(work.businessId, session);
    const result = await Transaction.updateOne(
      {
        ...refScope,
        _id: payment._id,
        workPaymentId: payment._id,
        isDeleted: false,
      },
      { $set: { isDeleted: true } },
      { session },
    );
    if (!result.matchedCount)
      conflict('The linked ledger entry is unavailable.');
    Object.assign(payment, {
      reversedAt: new Date(),
      reversedBy: userId,
      reversalReason,
    });
    await payment.save({ session });
    updateTotals(work, {
      [payment.kind === 'customer' ? 'received' : 'paid']: -payment.amount,
      ...(work.kind === 'harvesting' && payment.kind !== 'customer' && { [payment.kind === 'wage' ? 'wagesPaid' : 'commissionPaid']: -payment.amount }),
    });
    await saveTotals(work, session);
    return payment;
  });
}
