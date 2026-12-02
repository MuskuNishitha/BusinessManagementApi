import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  name: { type: String, required: true, maxlength: 100 },
  type: { type: String, enum: ['cash', 'bank', 'upi'], required: true },
  openingBalance: { type: Number, default: 0, validate: Number.isSafeInteger },
  isDeleted: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ businessId: 1, isDeleted: 1, name: 1 });
export default mongoose.model('Drawer', schema);
