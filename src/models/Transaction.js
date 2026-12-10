import mongoose from 'mongoose';

const objectId = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  businessId: { type: objectId, ref: 'Business', required: true },
  drawerId: { type: objectId, ref: 'Drawer', required: true },
  toDrawerId: { type: objectId, ref: 'Drawer', default: null },
  type: { type: String, enum: ['income', 'expense', 'transfer'], required: true },
  amount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  categoryId: { type: objectId, ref: 'Category', default: null },
  date: { type: Date, required: true },
  note: { type: String, default: '', maxlength: 500 },
  createdBy: { type: objectId, ref: 'User', required: true },
  isDeleted: { type: Boolean, default: false },
  machineId: objectId,
  harvestingRequestId: String,
  workId: { type: objectId, ref: 'Work' },
  workPaymentId: { type: objectId, ref: 'WorkPayment' },
}, { timestamps: true });
schema.index({ businessId: 1, isDeleted: 1, date: -1, _id: -1 });
schema.index({ businessId: 1, isDeleted: 1, drawerId: 1, date: -1, _id: -1 });
schema.index({ businessId: 1, isDeleted: 1, toDrawerId: 1, date: -1, _id: -1 },
  { partialFilterExpression: { toDrawerId: { $type: 'objectId' } } });
schema.index({ businessId: 1, isDeleted: 1, createdBy: 1, date: -1, _id: -1 });
schema.index({ businessId: 1, machineId: 1, date: 1 });
schema.index({ businessId: 1, harvestingRequestId: 1 }, { unique: true, partialFilterExpression: { harvestingRequestId: { $type: 'string' } } });
export default mongoose.model('Transaction', schema);
