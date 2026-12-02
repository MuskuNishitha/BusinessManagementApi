import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import ApiError from '../utils/ApiError.js';

export function requireAuth(secret) {
  return async function authenticate(req, res, next) {
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    let claims;
    try {
      claims = jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
      throw new ApiError(401, 'Sign in to continue.');
    }
    if (typeof claims.sub !== 'string' || !/^[a-f0-9]{24}$/i.test(claims.sub)) {
      throw new ApiError(401, 'Sign in to continue.');
    }
    const user = await User.findById(claims.sub);
    if (!user?.isActive || (claims.sv ?? 0) !== (user.sessionVersion ?? 0)) {
      throw new ApiError(401, 'Sign in to continue.');
    }
    req.user = user;
    next();
  };
}
