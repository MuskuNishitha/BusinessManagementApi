import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 100 },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  workManagement: {
    enabled: { type: Boolean, default: false },
    defaultCalculationType: { type: String, enum: ['hourly', 'daily', 'quantity', 'fixed'], default: 'hourly' },
  },
}, { timestamps: true });
schema.index({ ownerId: 1 });
export default mongoose.model('Business', schema);
