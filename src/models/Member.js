import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['owner', 'manager', 'staff'], required: true },
  isDeleted: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ businessId: 1, userId: 1 }, { unique: true });
schema.index({ userId: 1, isDeleted: 1 });
export default mongoose.model('Member', schema);
