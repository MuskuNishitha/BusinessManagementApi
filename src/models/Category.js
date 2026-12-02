import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  name: { type: String, required: true, maxlength: 100 },
  type: { type: String, enum: ['income', 'expense'], required: true },
  isDeleted: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ businessId: 1, isDeleted: 1, type: 1, name: 1 });
export default mongoose.model('Category', schema);
