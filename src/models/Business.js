import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 100 },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
schema.index({ ownerId: 1 });
export default mongoose.model('Business', schema);
