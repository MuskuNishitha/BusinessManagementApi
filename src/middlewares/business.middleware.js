import { Types } from 'mongoose';
import Member from '../models/Member.js';
import ApiError from '../utils/ApiError.js';

export async function requireMember(req, res, next) {
  if (!/^[a-f0-9]{24}$/i.test(req.params.businessId)) {
    throw new ApiError(422, 'Invalid business ID.');
  }
  const businessId = new Types.ObjectId(req.params.businessId);
  const member = await Member.findOne({ businessId, userId: req.user._id, isDeleted: { $ne: true } }).lean();
  if (!member) throw new ApiError(404, 'Business not found.');
  req.businessId = businessId;
  req.member = member;
  next();
}

export function allowRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.member.role)) throw new ApiError(403, 'Your business role cannot perform this action.');
    next();
  };
}
