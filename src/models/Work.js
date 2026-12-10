import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const money = {
  type: Number,
  required: true,
  min: 0,
  validate: Number.isSafeInteger,
};
export const calculationTypes = ['hourly', 'daily', 'quantity', 'fixed'];
export const statuses = ['ongoing', 'completed', 'cancelled', 'notStarted', 'paused'];
export const commissionTypes = ['perUnit', 'fixed', 'percentage'];
const scoped = {
  businessId: { type: ObjectId, required: true },
  workId: { type: ObjectId, required: true },
};
const schema = new mongoose.Schema(
  {
    businessId: scoped.businessId,
    kind: { type: String, enum: ['harvesting'] },
    machineId: ObjectId,
    customerId: ObjectId,
    operator: String,
    requestId: String,
    invoice: Object,
    cancellation: Object,
    harvestingAudit: { type: [Object], default: undefined },
    name: { type: String, required: true },
    customer: { type: String, required: true },
    mobile: String,
    location: String,
    startDate: { type: Date, required: true },
    calculationType: { type: String, enum: calculationTypes, required: true },
    rate: money,
    source: { type: String, enum: ['direct', 'agent'], default: 'direct' },
    agent: String,
    commissionType: { type: String, enum: commissionTypes },
    commissionRate: Number,
    notes: String,
    status: { type: String, enum: statuses, default: 'ongoing' },
    revision: { type: Number, default: 0 },
    totals: { type: Object, default: () => ({}) },
  },
  { timestamps: true },
);
schema.index({ businessId: 1, status: 1, createdAt: -1 });
schema.index({ businessId: 1, createdAt: -1 });

schema.index({ businessId: 1, kind: 1, machineId: 1, startDate: -1 });
schema.index({ businessId: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } });

const expense = new mongoose.Schema({
  categoryId: { type: ObjectId, required: true },
  categoryName: { type: String, required: true },
  amount: money,
  note: String,
});
const entry = new mongoose.Schema(
  {
    ...scoped,
    requestId: { type: String, required: true },
    lastEditId: String,
    date: { type: Date, required: true },
    machineId: ObjectId,
    operator: String,
    agent: String,
    commissionType: String,
    commissionRate: Number,
    minutes: Number,
    startedAt: Date,
    endedAt: Date,
    removedAt: Date,
    removedBy: ObjectId,
    createdBy: ObjectId,
    editHistory: { type: [Object], default: undefined },
    units: Number,
    rate: money,
    amount: money,
    commission: money,
    wage: Number,
    wageType: String,
    dailyWageOperator: String,
    wageRate: Number,
    expenses: [expense],
    notes: String,
  },
  { timestamps: true },
);
entry.index({ businessId: 1, workId: 1, date: -1, _id: -1 });
entry.index({ businessId: 1, workId: 1, requestId: 1 }, { unique: true });

entry.index({ businessId: 1, machineId: 1, startedAt: 1, endedAt: 1 });
entry.index({ businessId: 1, machineId: 1, date: 1 });

entry.index({ businessId: 1, dailyWageOperator: 1, date: 1 }, {
  unique: true, partialFilterExpression: { dailyWageOperator: { $type: 'string' }, removedAt: null },
});

const payment = new mongoose.Schema(
  {
    ...scoped,
    requestId: { type: String, required: true },
    kind: {
      type: String,
      enum: ['customer', 'commission', 'expense', 'wage'],
      required: true,
    },
    entryId: ObjectId,
    expenseId: ObjectId,
    amount: money,
    drawerId: { type: ObjectId, required: true },
    drawerName: String,
    method: { type: String, enum: ['cash', 'bank', 'upi'] },
    categoryId: { type: ObjectId, required: true },
    date: { type: Date, required: true },
    note: String,
    createdBy: { type: ObjectId, required: true },
    reversedAt: Date,
    reversedBy: ObjectId,
    reversalReason: String,
  },
  { timestamps: true },
);
payment.index({ businessId: 1, workId: 1, requestId: 1 }, { unique: true });
payment.index({ businessId: 1, workId: 1, date: -1, _id: -1 });
payment.index({ businessId: 1, date: -1 });
payment.index({ businessId: 1, reversedAt: -1 });
payment.index({ businessId: 1, workId: 1, entryId: 1, reversedAt: 1 });

export default mongoose.model('Work', schema);
export const WorkEntry = mongoose.model('WorkEntry', entry);
export const WorkPayment = mongoose.model('WorkPayment', payment);
