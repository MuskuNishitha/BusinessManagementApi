import bcrypt from 'bcryptjs';
import User from '../models/User.js';

export function validateAdminSeed(env) {
  const name = env.ADMIN_NAME?.trim();
  const phone = env.ADMIN_PHONE?.trim();
  const password = env.ADMIN_PASSWORD;
  if (!name || name.length > 100) throw new Error('Set ADMIN_NAME to a name of up to 100 characters.');
  if (!phone || !/^\+?[1-9]\d{9,14}$/.test(phone)) throw new Error('Set ADMIN_PHONE to 10 to 15 digits.');
  if (!password || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw new Error('Set ADMIN_PASSWORD to at least 8 characters and at most 72 UTF-8 bytes.');
  }
  return { name, phone: phone.replace(/^\+/, ''), password };
}

export async function seedAdmin({ name, phone, password }) {
  const existing = await User.findOne({ phone }).select('role isActive').lean();
  if (existing) {
    if (existing.role === 'admin' && existing.isActive) return false;
    throw new Error('Choose a phone number that is not already registered.');
  }
  const passwordHash = await bcrypt.hash(password, 12);
  await User.create({ name, phone, password: passwordHash, role: 'admin' });
  return true;
}
