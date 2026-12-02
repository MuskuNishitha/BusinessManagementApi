import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';

const comparisonHash = bcrypt.hashSync('unused-password', 12);

export function publicUser(user) {
  const { id, name, phone, role, isActive } = user;
  return { id, name, phone, role, isActive };
}

export async function register({ name, phone, password }) {
  return User.create({ name, phone, password: await bcrypt.hash(password, 12) });
}

export async function login({ phone, password }) {
  const user = await User.findOne({ phone }).select('+password');
  const matches = await bcrypt.compare(password, user?.password ?? comparisonHash);
  if (!matches || !user?.isActive) throw new ApiError(401, 'Invalid phone or password.');
  return user;
}

export function createSession(user, secret) {
  return {
    user: publicUser(user),
    token: jwt.sign({ sv: user.sessionVersion ?? 0 }, secret, { subject: user.id, algorithm: 'HS256', expiresIn: '7d' }),
  };
}
