import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import ApiError from '../utils/ApiError.js';

const lifetimeMs = 15 * 60 * 1000;
const digestCode = code => createHash('sha256').update(code.toLowerCase()).digest('hex');
const audit = entry => ({ passwordResetAudit: { $each: [entry], $slice: -20 } });

export async function issuePasswordReset(userId, adminId) {
  const code = randomBytes(16).toString('hex');
  const at = new Date();
  const expiresAt = new Date(at.getTime() + lifetimeMs);
  const result = await User.updateOne({ _id: userId, role: 'user', isActive: true }, {
    $set: { passwordReset: { digest: digestCode(code), expiresAt } },
    $push: audit({ action: 'issued', at, adminId }),
  });
  if (!result.matchedCount) throw new ApiError(404, 'Active regular user not found.');
  return { code, expiresAt };
}

export async function completePasswordReset({ phone, code, password }) {
  const filter = { phone, role: 'user', isActive: true, 'passwordReset.digest': digestCode(code) };
  const invalidCode = () => new ApiError(400, 'Invalid or expired reset code.');
  if (!(await User.exists({ ...filter, 'passwordReset.expiresAt': { $gt: new Date() } }))) throw invalidCode();
  const hash = await bcrypt.hash(password, 12);
  const at = new Date();
  const result = await User.updateOne({ ...filter, 'passwordReset.expiresAt': { $gt: at } }, {
    $set: { password: hash },
    $unset: { passwordReset: 1 },
    $inc: { sessionVersion: 1 },
    $push: audit({ action: 'completed', at }),
  });
  if (!result.matchedCount) throw invalidCode();
}
