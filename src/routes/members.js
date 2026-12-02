import { body, matchedData, param } from 'express-validator';
import { allowRoles } from '../middlewares/business.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import Member from '../models/Member.js';
import User from '../models/User.js';
import { phone } from '../modules/auth/auth.validator.js';
import ApiError from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';

const ownerOnly = allowRoles('owner');
const roleRule = body('role').isString().bail().isIn(['manager', 'staff']);
const memberId = param('memberId').isMongoId();

export default function registerMembers(router) {
  router.get('/members', ownerOnly, async (req, res) => {
    const records = await Member.find({ businessId: req.businessId, isDeleted: { $ne: true } })
      .populate('userId', 'name phone isActive').sort({ createdAt: 1 }).lean();
    const members = records.filter(record => record.userId).map(record => ({
      _id: record._id, role: record.role, user: record.userId,
    }));
    sendSuccess(res, 200, 'Members loaded.', members);
  });

  router.post('/members', ownerOnly, phone(), roleRule, validate, async (req, res) => {
    const { phone: phoneNumber, role } = matchedData(req);
    const user = await User.findOne({ phone: phoneNumber, isActive: true }).select('name phone isActive').lean();
    if (!user) throw new ApiError(404, 'An active account with that phone number is required.');
    let member;
    try {
      member = await Member.findOneAndUpdate({
        businessId: req.businessId, userId: user._id, role: { $ne: 'owner' }, isDeleted: true,
      }, {
        $set: { role, isDeleted: false },
        $setOnInsert: { businessId: req.businessId, userId: user._id },
      }, { returnDocument: 'after', upsert: true, runValidators: true });
    } catch (error) {
      if (error.code === 11000) throw new ApiError(409, 'This account is already a member.', null, { cause: error });
      throw error;
    }
    sendSuccess(res, 201, 'Member added.', { _id: member._id, role: member.role, user });
  });

  router.put('/members/:memberId', ownerOnly, memberId, roleRule, validate, async (req, res) => {
    const { role, memberId: id } = matchedData(req);
    const member = await Member.findOneAndUpdate({
      businessId: req.businessId, _id: id, role: { $ne: 'owner' }, isDeleted: { $ne: true },
    }, { role }, { returnDocument: 'after', runValidators: true });
    if (!member) throw new ApiError(404, 'Editable member not found.');
    sendSuccess(res, 200, 'Member role updated.', { _id: member._id, role: member.role });
  });

  router.delete('/members/:memberId', ownerOnly, memberId, validate, async (req, res) => {
    const member = await Member.findOneAndUpdate({
      businessId: req.businessId, _id: req.params.memberId, role: { $ne: 'owner' }, isDeleted: { $ne: true },
    }, { isDeleted: true });
    if (!member) throw new ApiError(404, 'Removable member not found.');
    sendSuccess(res, 200, 'Member removed.');
  });
}
