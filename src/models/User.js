import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  phone: { type: String, required: true, unique: true },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  isActive: { type: Boolean, default: true },
  sessionVersion: { type: Number, default: 0 },
  passwordReset: { type: new mongoose.Schema({ digest: String, expiresAt: Date }, { _id: false }), select: false },
  passwordResetAudit: {
    type: [new mongoose.Schema({ action: String, at: Date, adminId: mongoose.Schema.Types.ObjectId }, { _id: false })],
    select: false,
  },
}, { timestamps: true });

export default mongoose.model('User', userSchema);
