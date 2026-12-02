import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const money = {
  type: Number,
  required: true,
  min: 0,
  validate: Number.isSafeInteger,
};
export const calculationTypes = ['hourly', 'daily', 'quantity', 'fixed'];
export const statuses = ['ongoing', 'completed', 'cancelled'];
export const commissionTypes = ['perUnit', 'fixed', 'percentage'];
const scoped = {
  businessId: { type: ObjectId, required: true },
  workId: { type: ObjectId, required: true },
};
const schema = new mongoose.Schema(
  {
    businessId: scoped.businessId,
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
    units: Number,
    rate: money,
    amount: money,
    commission: money,
    expenses: [expense],
    notes: String,
  },
  { timestamps: true },
);
entry.index({ businessId: 1, workId: 1, date: -1, _id: -1 });
entry.index({ businessId: 1, workId: 1, requestId: 1 }, { unique: true });

const payment = new mongoose.Schema(
  {
    ...scoped,
    requestId: { type: String, required: true },
    kind: {
      type: String,
      enum: ['customer', 'commission', 'expense'],
      required: true,
    },
    entryId: ObjectId,
    expenseId: ObjectId,
    amount: money,
    drawerId: { type: ObjectId, required: true },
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
payment.index({ businessId: 1, workId: 1, entryId: 1, reversedAt: 1 });

export default mongoose.model('Work', schema);
export const WorkEntry = mongoose.model('WorkEntry', entry);
export const WorkPayment = mongoose.model('WorkPayment', payment);
