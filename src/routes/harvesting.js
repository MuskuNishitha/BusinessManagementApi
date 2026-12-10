import mongoose from "mongoose";
import { allowRoles } from "../middlewares/business.middleware.js";
import Business from "../models/Business.js";
import Category from "../models/Category.js";
import { Customer, Machine } from "../models/Harvesting.js";
import Transaction from "../models/Transaction.js";
import { validateLedgerReferences } from "../services/ledgerReferences.js";
import Work, { WorkEntry, WorkPayment } from "../models/Work.js";
import ApiError from "../utils/ApiError.js";
import { sendSuccess } from "../utils/ApiResponse.js";
import { dateValue, dayKey } from "../utils/ledgerDate.js";
import { billAcknowledgments, renderHarvestingBill } from "../services/harvestingBill.js";
import { allocateMachineAmount, hourlyAmount, sessionAmountsInRange, sessionTiming } from "../services/harvestingAmounts.js";
import { periodRange } from "../services/reports.js";
import { paise } from "../services/workAmounts.js";
import {
  presentPayment,
  presentWork,
  recordWorkPayment,
  requireHarvesting,
  reverseWorkPayment,
  saveTotals,
  updateTotals,
  withWork,
  workDetails,
  workFields,
} from "../services/works.js";

const manage = allowRoles("owner", "manager");
const owner = allowRoles("owner");
const fail = (status, message) => {
  throw new ApiError(status, message);
};
const str = (value, name, max = 100, required = false) => {
  if (value == null && !required) return "";
  if (
    typeof value !== "string" ||
    value.trim().length > max ||
    (required && !value.trim())
  )
    fail(422, "Enter a valid " + name + ".");
  return value.trim();
};
const id = (value) =>
  mongoose.isObjectIdOrHexString(value)
    ? new mongoose.Types.ObjectId(value)
    : fail(422, "Invalid record ID.");
const key = (value) => {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{12,80}$/.test(value))
    fail(422, "A submission ID is required.");
  return value;
};
const scope = (req) => ({
  _id: id(req.params.workId),
  businessId: req.businessId,
  kind: "harvesting",
});
const page = (value) => {
  const result = Number(value ?? 1);
  if (!Number.isInteger(result) || result < 1 || result > 100000)
    fail(422, "Invalid page.");
  return result;
};

async function lockMachine(businessId, machineId, session, activeOnly = false) {
  const machine = await Machine.findOneAndUpdate(
    { _id: machineId, businessId, ...(activeOnly && { active: true }) },
    { $inc: { revision: 1 } },
    { session },
  ).lean();
  if (!machine) fail(404, "Machine unavailable.");
  return machine;
}

export async function describeMachineExpenses(items, businessId) {
  const categories = await Category.find({
    businessId,
    _id: { $in: items.map((item) => item.categoryId) },
  })
    .select("name")
    .lean();
  const names = new Map(
    categories.map((category) => [String(category._id), category.name]),
  );
  return items.map((item) => ({
    ...item,
    categoryName: names.get(String(item.categoryId)),
  }));
}

export async function harvestingReport(businessId, filters) {
  const anchor = filters.date ?? dayKey();
  if (!dateValue(anchor) || !/^\d{4}-\d{2}-\d{2}$/.test(anchor))
    fail(422, "Select a valid report date.");
  const preset = ["day", "week", "month"].includes(filters.period)
    ? periodRange(filters.period, anchor)
    : { from: anchor, to: anchor };
  const start = dateValue(filters.from ?? preset.from);
  const end = dateValue(filters.to ?? preset.to, true);
  if (!start || !end || start > end) fail(422, "Select a valid date range.");
  const machineId = filters.machineId ? id(filters.machineId) : null;
  const range = { $gte: start, $lte: end };
  const entryScope = {
    businessId,
    machineId: { $exists: true },
    removedAt: null,
    $or: [
      { date: range },
      { startedAt: { $lt: start }, endedAt: { $gt: start } },
    ],
  };
  const exact = (field, value) =>
    value ? { [field]: str(value, field, 200) } : {};
  const currentPage = page(filters.page);
  const limit = 25;

  return mongoose.connection.transaction(async (session) => {
    const dimensions = {
      ...exact("customer", filters.customer),
      ...exact("location", filters.village),
      ...exact("status", filters.status),
    };
    const sessionDimensions = {
      ...exact("operator", filters.operator),
      ...exact("agent", filters.agent),
    };
    const matching = await WorkEntry.find({
      ...entryScope,
      ...sessionDimensions,
    })
      .distinct("workId")
      .session(session);
    const byWorkDate = exact("operator", filters.operator);
    const branches = [{ _id: { $in: matching } }];
    if (!filters.agent) {
      branches.push(
        { ...byWorkDate, startDate: range },
        { ...byWorkDate, "invoice.date": range },
      );
    }
    const works = await Work.find({
      businessId,
      kind: "harvesting",
      $or: branches,
      ...dimensions,
    })
      .select("_id")
      .sort({ startDate: -1, _id: -1 })
      .session(session)
      .lean();

    const unfiltered = !["customer", "village", "agent", "operator", "status", "paymentStatus"]
      .some(field => filters[field]);
    const expenseScope = {
      businessId,
      machineId: machineId ?? { $exists: true },
      type: "expense",
      isDeleted: false,
      date: range,
    };
    const paymentScope = { businessId, date: range, reversedAt: null };
    const paidWorkIds = await WorkPayment.find(paymentScope).distinct("workId").session(session);
    const expenseWorkIds = unfiltered ? [] : await Transaction.find(expenseScope)
      .distinct("workId").session(session);
    const relevantWorkIds = [...works.map(work => work._id), ...paidWorkIds, ...expenseWorkIds];
    const eligible = (await Work.find({
      businessId, kind: "harvesting", ...dimensions, _id: { $in: relevantWorkIds },
    })
      .select("-invoice.sessions -harvestingAudit").session(session).lean())
      .map(presentWork).filter(work =>
        !filters.paymentStatus || work.summary.paymentStatus === filters.paymentStatus);
    const byId = new Map(eligible.map(work => [String(work._id), work]));
    const cashWorkIds = eligible.map(work => work._id);
    const entries = await WorkEntry.find({ businessId, workId: { $in: cashWorkIds }, removedAt: null })
      .select("workId machineId date startedAt endedAt minutes amount commission wage wageType operator agent")
      .session(session).lean();
    const byWork = new Map();
    for (const entry of entries) {
      const workKey = String(entry.workId);
      if (!byWork.has(workKey)) byWork.set(workKey, []);
      byWork.get(workKey).push(entry);
    }
    const forMachine = work => !machineId || String(work.machineId) === String(machineId) ||
      (byWork.get(String(work._id)) ?? []).some(entry => String(entry.machineId) === String(machineId));
    const rows = works.map(work => byId.get(String(work._id))).filter(work => work && forMachine(work));
    const summary = {
      customers: 0, minutes: 0, revenue: 0, commission: 0, wages: 0,
      outstanding: 0, received: 0, paidCosts: 0,
    };
    const matchesSession = entry =>
      (!sessionDimensions.operator || entry.operator === sessionDimensions.operator) &&
      (!sessionDimensions.agent || entry.agent === sessionDimensions.agent);
    const matchesWork = work => (!filters.agent && !filters.operator) ||
      (byWork.get(String(work._id)) ?? []).some(matchesSession) ||
      (!filters.agent && work.operator === sessionDimensions.operator);
    const matchesMachine = entry => !machineId || String(machineId) === String(entry.machineId);
    const allocate = (amount, work) => allocateMachineAmount(
      amount, machineId, work.machineId, byWork.get(String(work._id)) ?? []);
    const customers = new Set();
    const displayed = new Set(rows.map(work => String(work._id)));
    for (const work of rows) {
      work.reportMinutes = 0;
      work.reportRevenue = 0;
      work.reportReceived = 0;
      work.reportOutstanding = 0;
      if (work.status === "cancelled") continue;
      customers.add(String(work.customerId));
      const outstanding = allocate(work.summary.customerPending, work);
      summary.outstanding += outstanding;
      work.reportOutstanding = outstanding;
      for (const entry of byWork.get(String(work._id)) ?? []) {
        if (!matchesMachine(entry) || !matchesSession(entry)) continue;
        if (!(entry.date >= start && entry.date <= end) &&
            !(entry.startedAt < start && entry.endedAt > start)) continue;
        const amounts = sessionAmountsInRange(entry, start, end);
        work.reportMinutes += amounts.minutes;
        work.reportRevenue += amounts.revenue;
        for (const field of ["minutes", "revenue", "commission", "wages"]) summary[field] += amounts[field];
      }
      if (!filters.agent && work.invoice &&
          (!filters.operator || work.operator === sessionDimensions.operator) &&
          work.invoice.date >= start && work.invoice.date <= end) {
        const adjustment = allocate(work.invoice.additionalCharges - work.invoice.discount, work);
        work.reportRevenue += adjustment;
        summary.revenue += adjustment;
      }
    }
    summary.customers = customers.size;
    const byEntryId = new Map(entries.map(entry => [String(entry._id), entry]));
    const movements = await WorkPayment.find({
      ...paymentScope, workId: { $in: cashWorkIds },
    }).select("kind workId entryId amount").session(session).lean();
    for (const movement of movements) {
      const work = byId.get(String(movement.workId));
      if (movement.kind === "customer") {
        if (matchesWork(work)) {
          const receipt = allocate(movement.amount, work);
          summary.received += receipt;
          if (displayed.has(String(work._id))) work.reportReceived += receipt;
        }
      } else {
        const entry = byEntryId.get(String(movement.entryId));
        if (entry && matchesMachine(entry) && matchesSession(entry)) summary.paidCosts += movement.amount;
      }
    }
    const expenseFilter = {
      ...expenseScope,
      ...(!unfiltered && { workId: { $in: eligible.filter(matchesWork).map(work => work._id) } }),
    };
    const [expenseTotal] = await Transaction.aggregate([
      { $match: expenseFilter },
      { $group: { _id: null, amount: { $sum: "$amount" } } },
    ]).session(session);
    summary.expenses = expenseTotal?.amount ?? 0;
    summary.paidCosts += summary.expenses;
    summary.profit =
      summary.revenue - summary.commission - summary.wages - summary.expenses;
    summary.cashFlow = summary.received - summary.paidCosts;
    return {
      from: dayKey(start),
      to: dayKey(end),
      items: rows.slice((currentPage - 1) * limit, currentPage * limit),
      total: rows.length,
      page: currentPage,
      limit,
      summary,
    };
  });
}

export default function registerHarvesting(router) {
  const root = "/harvesting";
  router.use(root, manage, async (req, _res, next) => {
    await requireHarvesting(req.businessId);
    next();
  });
  const ok = (res, data, status = 200) =>
    sendSuccess(res, status, "Harvesting data.", data);
  router.get(root + "/machines", async (req, res) => {
    ok(
      res,
      await Machine.find({ businessId: req.businessId })
        .sort({ name: 1 })
        .lean(),
    );
  });
  const saveMachine = async (req, res) => {
    const input = req.body ?? {};
    const fields = {
      name: str(input.name, "machine name", 100, true),
      registration: str(input.registration, "registration"),
      type: str(input.type, "machine type"),
      operator: str(input.operator, "operator"),
      details: str(input.details, "details", 500),
      rate: paise(input.rate, "Hourly rate"),
      active: input.active !== false,
    };
    if (!req.params.machineId)
      return ok(
        res,
        await Machine.create({ ...fields, businessId: req.businessId }),
        201,
      );
    const result = await Machine.findOneAndUpdate(
      { _id: id(req.params.machineId), businessId: req.businessId },
      fields,
      { returnDocument: "after" },
    );
    if (!result) fail(404, "Machine unavailable.");
    ok(res, result);
  };
  router.post(root + "/machines", saveMachine);
  router.put(root + "/machines/:machineId", saveMachine);
  router.get(root + "/customers", async (req, res) => {
    const q = str(req.query.q, "search");
    const filter = { businessId: req.businessId };
    if (q)
      filter.name = {
        $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
      };
    ok(
      res,
      await Customer.find(filter)
        .sort({ name: 1, _id: 1 })
        .skip((page(req.query.page) - 1) * 25)
        .limit(25)
        .lean(),
    );
  });
  router.get(root + "/customers/:customerId", async (req, res) => {
    const businessId = req.businessId;
    const customerId = id(req.params.customerId);
    const currentPage = page(req.query.page);
    const result = await mongoose.connection.transaction(async session => {
      const customer = await Customer.findOne({ _id: customerId, businessId }).session(session).lean();
      if (!customer) fail(404, "Farmer unavailable.");
      const works = await Work.find({ businessId, customerId, kind: "harvesting" })
        .select("totals kind status invoice.number startDate name").session(session).lean();
      const { outstanding, credit } = works.filter(work => work.status !== "cancelled")
        .map(presentWork).reduce((totals, work) => ({
        outstanding: totals.outstanding + work.summary.customerPending,
        credit: totals.credit + work.summary.credit,
      }), { outstanding: 0, credit: 0 });
      const workIds = works.map(work => work._id);
      const workLabels = new Map(works.map(work => [String(work._id), work.invoice?.number ?? work.name]));
      const filter = { businessId, workId: { $in: workIds }, kind: "customer" };
      const payments = await WorkPayment.find(filter).sort({ date: -1, _id: -1 })
        .skip((currentPage - 1) * 20).limit(20).session(session).lean();
      const total = await WorkPayment.countDocuments(filter).session(session);
      return { customer, outstanding, credit, total, limit: 20,
        payments: payments.map(payment => ({
          ...presentPayment(payment), workLabel: workLabels.get(String(payment.workId)),
        })) };
    });
    ok(res, result);
  });
  router.get(root + "/expenses", async (req, res) => {
    const filter = {
      businessId: req.businessId,
      type: "expense",
      machineId: { $exists: true },
      isDeleted: false,
    };
    if (req.query.machineId) filter.machineId = id(req.query.machineId);
    if (req.query.date) {
      const start = dateValue(req.query.date);
      const end = dateValue(req.query.date, true);
      if (!start || !end) fail(422, "Select a valid expense date.");
      filter.date = { $gte: start, $lte: end };
    }
    const currentPage = page(req.query.page);
    const items = await Transaction.find(filter)
      .sort({ date: -1, _id: -1 })
      .skip((currentPage - 1) * 25)
      .limit(25)
      .lean();
    ok(res, {
      items: await describeMachineExpenses(items, req.businessId),
      page: currentPage,
      limit: 25,
      total: await Transaction.countDocuments(filter),
    });
  });
  router.post(root + "/expenses", async (req, res) => {
    const input = req.body ?? {};
    const businessId = req.businessId;
    const harvestingRequestId = key(input.requestId);
    const result = await mongoose.connection.transaction(async (session) => {
      const machine = await lockMachine(
        businessId,
        id(input.machineId),
        session,
      );
      const existing = await Transaction.findOne({
        businessId,
        harvestingRequestId,
      }).session(session);
      if (existing) return existing;
      const date = dateValue(input.date);
      if (!date) fail(422, "Select a valid expense date.");
      const drawerId = id(input.drawerId);
      const categoryId = id(input.categoryId);
      const workId = input.workId ? id(input.workId) : undefined;
      if (
        workId &&
        !(await Work.exists({
          _id: workId,
          businessId,
          kind: "harvesting",
          machineId: machine._id,
        }).session(session))
      )
        fail(422, "Select a work from this machine.");
      await validateLedgerReferences({
        businessId,
        type: "expense",
        drawerId,
        categoryId,
        session,
      });
      return new Transaction({
        businessId,
        type: "expense",
        machineId: machine._id,
        workId,
        harvestingRequestId,
        date,
        drawerId,
        categoryId,
        amount: paise(input.amount, "Expense amount", 1),
        note: str(input.note, "note", 500),
        createdBy: req.user._id,
      }).save({ session });
    });
    ok(res, result, 201);
  });
  router.get(root + "/works", async (req, res) =>
    ok(res, await harvestingReport(req.businessId, req.query)),
  );
  router.post(root + "/works", async (req, res) => {
    const input = req.body ?? {};
    const businessId = req.businessId;
    const requestId = key(input.requestId);
    const result = await mongoose.connection.transaction(async (session) => {
      const enabled = await Business.updateOne(
        {
          _id: businessId,
          "workManagement.enabled": true,
          "workManagement.harvestingEnabled": true,
        },
        { $inc: { "workManagement.harvestingRevision": 1 } },
        { session },
      );
      if (!enabled.matchedCount)
        fail(409, "Harvesting Management is disabled.");
      const machine = await lockMachine(
        businessId,
        id(input.machineId),
        session,
      );
      const existing = await Work.findOne({ businessId, requestId })
        .session(session)
        .lean();
      if (existing) return existing;
      if (!machine.active) fail(409, "Choose an active machine.");
      let customer;
      if (input.customerId) {
        customer = await Customer.findOne({
          _id: id(input.customerId),
          businessId,
        })
          .session(session)
          .lean();
        if (!customer) fail(404, "Customer unavailable.");
      }
      const fields = workFields({
        name: machine.name,
        customer: customer?.name ?? input.customer,
        location: customer?.village ?? input.location,
        mobile: customer?.mobile ?? input.mobile,
        startDate:
          typeof input.date === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(input.date)
            ? input.date
            : fail(422, "Select a work date."),
        notes: input.notes,
        calculationType: "hourly",
        rate: input.rate ?? customer?.rate ?? machine.rate,
        status: "notStarted",
      });
      const customerKey = JSON.stringify(
        [fields.customer, fields.location, fields.mobile].map((value) =>
          value.normalize("NFC").toLowerCase(),
        ),
      );
      if (!customer)
        customer = await Customer.findOneAndUpdate(
          { businessId, key: customerKey },
          {
            $setOnInsert: {
              name: fields.customer,
              village: fields.location,
              mobile: fields.mobile,
            },
          },
          { upsert: true, returnDocument: "after", session },
        );
      if (input.saveCustomerRate === true) {
        await Customer.updateOne({ _id: customer._id, businessId }, { rate: fields.rate }, { session });
      }
      const result = await new Work({
        ...fields,
        businessId,
        requestId,
        kind: "harvesting",
        machineId: machine._id,
        customerId: customer._id,
        operator: str(input.operator ?? machine.operator, "operator"),
      }).save({ session });
      return result.toObject();
    });
    ok(res, presentWork(result), 201);
  });
  router.get(root + "/works/:workId", async (req, res) => {
    ok(
      res,
      await workDetails(scope(req), {
        entryPage: page(req.query.entryPage),
        paymentPage: page(req.query.paymentPage),
      }),
    );
  });

  const mutateEntry = async (req, res) => {
    const input = req.body ?? {};
    const removing = req.method === "DELETE";
    const requestId = removing ? null : key(input.requestId);
    const result = await withWork(
      scope(req),
      async (work, refScope, session) => {
        const previous = await WorkEntry.findOne({
          ...refScope,
          ...(req.params.entryId
            ? { _id: id(req.params.entryId) }
            : { requestId }),
        }).session(session);
        if (
          previous &&
          (removing
            ? previous.removedAt
            : !req.params.entryId || previous.lastEditId === requestId)
        )
          return previous;
        if (req.params.entryId && (!previous || previous.removedAt))
          fail(404, "Session unavailable.");
        if (work.invoice || work.status === "cancelled")
          fail(409, "This work is closed.");
        if (
          previous &&
          !removing &&
          previous.updatedAt.toISOString() !== input.updatedAt
        )
          fail(409, "This session changed. Reload it before saving.");
        if (
          previous &&
          (await WorkPayment.exists({
            ...refScope,
            entryId: previous._id,
            reversedAt: null,
          }).session(session))
        )
          fail(409, "Reverse linked payments before changing this session.");
        const machineId = input.machineId
          ? id(input.machineId)
          : (previous?.machineId ?? work.machineId);
        const machine = await lockMachine(work.businessId, machineId, session,
          !previous || String(machineId) !== String(previous.machineId));
        if (removing) {
          Object.assign(previous, {
            removedAt: new Date(),
            removedBy: req.user._id,
          });
          updateTotals(work, {
            minutes: -previous.minutes,
            amount: -previous.amount,
            commission: -previous.commission,
            wage: -(previous.wage ?? 0),
          });
          await saveTotals(work, session);
          return previous.save({ session });
        }
        const timing = sessionTiming(input);
        if (timing.date < work.startDate)
          fail(422, "Session cannot predate the work.");
        if (
          timing.startedAt &&
          (await WorkEntry.exists({
            businessId: work.businessId,
            machineId: machine._id,
            removedAt: null,
            startedAt: { $lt: timing.endedAt },
            endedAt: { $gt: timing.startedAt },
            ...(previous && { _id: { $ne: previous._id } }),
          }).session(session))
        )
          fail(
            409,
            "This machine already has a session during the selected time.",
          );
        const rate = paise(
          input.rate ??
            previous?.rate ??
            (String(machine._id) === String(work.machineId)
              ? work.rate
              : machine.rate),
          "Hourly rate",
        );
        const agent = str(input.agent, "agent");
        const commissionType = agent
          ? (input.commissionType ?? "hourly")
          : null;
        if (agent && !["hourly", "fixed"].includes(commissionType))
          fail(422, "Choose hourly or fixed commission.");
        const commissionRate = agent
          ? paise(input.commissionRate ?? 0, "Commission rate")
          : 0;
        const commission =
          commissionType === "hourly"
            ? hourlyAmount(timing.minutes, commissionRate)
            : commissionRate;
        const wageType = input.wageType ?? "fixed";
        if (!["hourly", "fixed", "daily"].includes(wageType))
          fail(422, "Choose hourly, fixed or daily wages.");
        const wageRate = paise(input.wageRate ?? 0, "Wage rate");
        const wage =
          wageType === "hourly"
            ? hourlyAmount(timing.minutes, wageRate)
            : wageRate;
        const operator = str(
          input.operator ?? work.operator ?? machine.operator,
          "operator",
          100,
          wageType === "daily" && wage > 0,
        );
        const dailyWageOperator =
          wageType === "daily" && wage > 0
            ? operator.normalize("NFC").toLowerCase()
            : null;
        if (
          dailyWageOperator &&
          (await WorkEntry.exists({
            businessId: work.businessId,
            dailyWageOperator,
            date: timing.date,
            removedAt: null,
            ...(previous && { _id: { $ne: previous._id } }),
          }).session(session))
        )
          fail(
            409,
            "A daily wage is already recorded for this operator and date.",
          );
        const fields = {
          ...timing,
          wage,
          wageType,
          wageRate,
          dailyWageOperator,
          machineId: machine._id,
          operator,
          agent,
          commissionType,
          commissionRate,
          commission,
          rate,
          amount: hourlyAmount(timing.minutes, rate),
          notes: str(input.notes, "notes", 500),
          expenses: [],
        };
        updateTotals(work, {
          minutes: fields.minutes - (previous?.minutes ?? 0),
          amount: fields.amount - (previous?.amount ?? 0),
          commission: fields.commission - (previous?.commission ?? 0),
          wage: fields.wage - (previous?.wage ?? 0),
        });
        await saveTotals(work, session);
        await Work.updateOne(
          { _id: work._id },
          { status: "ongoing" },
          { session },
        );
        const entry =
          previous ??
          new WorkEntry({ ...refScope, requestId, createdBy: req.user._id });
        if (previous) {
          const before = Object.fromEntries(
            Object.keys(fields).map((field) => [field, previous.get(field)]),
          );
          entry.editHistory ??= [];
          entry.editHistory.push({
            date: new Date(),
            userId: req.user._id,
            before,
          });
        }
        Object.assign(entry, fields, { lastEditId: requestId });
        try {
          return await entry.save({ session });
        } catch (error) {
          if (error.code === 11000 && error.keyPattern?.dailyWageOperator)
            fail(
              409,
              "A daily wage is already recorded for this operator and date.",
            );
          throw error;
        }
      },
    );
    ok(res, result, req.method === "POST" ? 201 : 200);
  };
  router.post(root + "/works/:workId/entries", mutateEntry);
  router.put(root + "/works/:workId/entries/:entryId", mutateEntry);
  router.delete(root + "/works/:workId/entries/:entryId", mutateEntry);

  router.put(root + "/works/:workId/status", async (req, res) => {
    const input = req.body ?? {};
    const status = input.status;
    if (!["ongoing", "paused", "cancelled"].includes(status))
      fail(422, "Choose a valid status.");
    const result = await withWork(
      scope(req),
      async (work, refScope, session) => {
        if (status === work.status) return work;
        if (
          work.status === "cancelled" ||
          (work.invoice && status !== "cancelled")
        )
          fail(409, "This work is closed.");
        const fields = { status };
        if (status === "cancelled") {
          if (req.member.role !== "owner")
            fail(403, "Only the owner can cancel work.");
          if (
            await WorkPayment.exists({ ...refScope, reversedAt: null }).session(
              session,
            )
          )
            fail(409, "Reverse active payments before cancelling.");
          fields.cancellation = {
            date: new Date(),
            userId: req.user._id,
            reason: str(input.reason, "reason", 500, true),
          };
          const machines = await WorkEntry.find({
            ...refScope,
            removedAt: null,
          })
            .distinct("machineId")
            .session(session);
          for (const machineId of machines.sort())
            await lockMachine(work.businessId, machineId, session);
          await WorkEntry.updateMany(
            { ...refScope, removedAt: null },
            { removedAt: fields.cancellation.date, removedBy: req.user._id },
            { session },
          );
        }
        return Work.findOneAndUpdate(
          scope(req),
          {
            $set: fields,
            $push: {
              harvestingAudit: {
                date: new Date(),
                userId: req.user._id,
                from: work.status,
                to: status,
              },
            },
          },
          { returnDocument: "after", session },
        ).lean();
      },
    );
    ok(res, presentWork(result));
  });

  router.get(root + "/works/:workId/invoice", async (req, res) => {
    const work = await Work.findOne(scope(req))
      .select("invoice cancellation")
      .lean();
    if (!work?.invoice) fail(404, "Bill unavailable.");
    ok(res, {
      html: renderHarvestingBill(
        work.invoice,
        req.query.language,
        Boolean(work.cancellation),
      ),
    });
  });
  router.post(root + "/works/:workId/invoice", async (req, res) => {
    const input = req.body ?? {};
    const result = await withWork(
      scope(req),
      async (work, refScope, session) => {
        if (work.status === "cancelled") fail(409, "This work was cancelled.");
        if (work.invoice) return work.invoice;
        if (!work.totals?.minutes) fail(409, "Add a harvesting session first.");
        const discount = paise(input.discount ?? 0, "Discount");
        const additionalCharges = paise(
          input.additionalCharges ?? 0,
          "Additional charges",
        );
        const charges = work.totals.amount;
        const total = paise(
          charges + additionalCharges - discount,
          "Invoice total",
        );
        const business = await Business.findById(work.businessId)
          .session(session)
          .lean();
        const entries = await WorkEntry.find({ ...refScope, removedAt: null })
          .sort({ date: 1, _id: 1 })
          .session(session)
          .lean();
        const machines = await Machine.find({
          businessId: work.businessId,
          _id: { $in: entries.map((entry) => entry.machineId) },
        })
          .session(session)
          .lean();
        const sessions = entries.map(
          ({
            date,
            startedAt,
            endedAt,
            rate,
            amount,
            minutes,
            machineId,
            operator,
          }) => {
            const machine = machines.find(
              ({ _id }) => String(_id) === String(machineId),
            );
            return {
              date,
              startedAt,
              endedAt,
              rate,
              amount,
              minutes,
              operator,
              machine: machine?.name,
              registration: machine?.registration,
            };
          },
        );
        const advance = work.totals.received ?? 0;
        const profile = business.workManagement?.billProfile ?? {};
        const invoice = {
          number: "H-" + work._id.toString().toUpperCase(),
          date: new Date(),
          business: business.name,
          profile: {
            ...profile,
            acknowledgmentEn: profile.acknowledgmentEn || billAcknowledgments.en,
            acknowledgmentTe: profile.acknowledgmentTe || billAcknowledgments.te,
          },
          contact: str(input.contact, "business contact", 200),
          customer: work.customer,
          village: work.location,
          mobile: work.mobile,
          minutes: work.totals.minutes,
          charges,
          discount,
          additionalCharges,
          total,
          advance,
          paid: advance,
          pending: Math.max(0, total - advance),
          credit: Math.max(0, advance - total),
          sessions,
          operatorSignature: str(input.operatorSignature, "operator signature"),
          farmerSignature: str(input.farmerSignature, "farmer signature"),
          createdBy: req.user._id,
        };
        updateTotals(work, { amount: total - charges });
        await Work.updateOne(
          scope(req),
          { invoice, status: "completed", totals: work.totals },
          { session },
        );
        return invoice;
      },
    );
    ok(res, result);
  });

  router.post(root + "/works/:workId/payments", async (req, res) => {
    ok(
      res,
      presentPayment(
        await recordWorkPayment(scope(req), req.body ?? {}, req.user._id),
      ),
      201,
    );
  });
  router.post(
    root + "/works/:workId/payments/:paymentId/reverse",
    owner,
    async (req, res) => {
      ok(
        res,
        presentPayment(
          await reverseWorkPayment(
            scope(req),
            id(req.params.paymentId),
            req.body?.reason,
            req.user._id,
          ),
        ),
      );
    },
  );
}
