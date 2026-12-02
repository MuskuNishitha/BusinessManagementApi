import { Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { body, matchedData, param } from 'express-validator';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { allowRoles, requireMember } from '../middlewares/business.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import Business from '../models/Business.js';
import Category from '../models/Category.js';
import Drawer from '../models/Drawer.js';
import Member from '../models/Member.js';
import { listDrawers } from '../services/drawers.js';
import ApiError from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';

const names = {
  income: ['Sales', 'Online orders', 'Other'],
  expense: ['Purchase', 'Salary', 'Rent', 'Electricity', 'Transport', 'Other'],
};
const nameRule = body('name').isString().bail().trim().isLength({ min: 1, max: 100 });
const drawerRules = [
  nameRule,
  body('type').isString().bail().isIn(['cash', 'bank', 'upi']),
  body('openingBalance').optional().custom(value => Number.isSafeInteger(value)),
];
const drawerId = param('drawerId').isMongoId();
const editors = allowRoles('owner', 'manager');
const owners = allowRoles('owner');

export default function businessRoutes(secret, extend = () => {}) {
  const router = Router();
  router.use(requireAuth(secret));

  router.get('/', async (req, res) => {
    const memberships = await Member.find({ userId: req.user._id, isDeleted: { $ne: true } }).lean();
    const data = await Promise.all(memberships.map(async ({ businessId, role }) => {
      const business = await Business.findById(businessId).lean();
      if (!business) return null;
      const drawers = role === 'staff' ? [] : await listDrawers(businessId, role);
      const totalBalance = role === 'staff' ? null : drawers.reduce((sum, drawer) => sum + drawer.balance, 0);
      return { ...business, role, totalBalance };
    }));
    sendSuccess(res, 200, 'Businesses loaded.', data.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)));
  });

  router.post('/', nameRule, validate, async (req, res) => {
    const { name } = matchedData(req);
    const ownerId = req.user._id;
    const business = await mongoose.connection.transaction(async session => {
      const created = await new Business({ name, ownerId }).save({ session });
      const businessId = created._id;
      await new Member({ businessId, userId: ownerId, role: 'owner' }).save({ session });
      await Drawer.insertMany(['Cash', 'Bank', 'UPI'].map(label => ({
        businessId, name: label, type: label.toLowerCase(),
      })), { session });
      await Category.insertMany(Object.entries(names).flatMap(([type, labels]) =>
        labels.map(label => ({ businessId, type, name: label }))), { session });
      return created;
    });
    sendSuccess(res, 201, 'Business created.', { ...business.toObject(), role: 'owner', totalBalance: 0 });
  });

  const scoped = Router({ mergeParams: true });
  scoped.use(requireMember);
  scoped.put('/', owners, nameRule, validate, async (req, res) => {
    const business = await Business.findByIdAndUpdate(req.businessId, matchedData(req), { returnDocument: 'after', runValidators: true });
    if (!business) throw new ApiError(404, 'Business not found.');
    sendSuccess(res, 200, 'Business updated.', business);
  });
  scoped.get('/drawers', async (req, res) => {
    sendSuccess(res, 200, 'Drawers loaded.', await listDrawers(req.businessId, req.member.role));
  });
  scoped.get('/drawers/:drawerId', drawerId, validate, async (req, res) => {
    const [drawer] = await listDrawers(req.businessId, req.member.role, new Types.ObjectId(req.params.drawerId));
    if (!drawer) throw new ApiError(404, 'Drawer not found.');
    sendSuccess(res, 200, 'Drawer loaded.', drawer);
  });
  scoped.post('/drawers', editors, drawerRules, validate, async (req, res) => {
    const drawer = await Drawer.create({ ...matchedData(req), businessId: req.businessId });
    sendSuccess(res, 201, 'Drawer created.', drawer);
  });
  scoped.put('/drawers/:drawerId', editors, drawerId, drawerRules, validate, async (req, res) => {
    const { drawerId: id, ...fields } = matchedData(req);
    const drawer = await Drawer.findOneAndUpdate({ _id: id, businessId: req.businessId, isDeleted: false }, fields, {
      returnDocument: 'after', runValidators: true,
    });
    if (!drawer) throw new ApiError(404, 'Drawer not found.');
    sendSuccess(res, 200, 'Drawer updated.', drawer);
  });
  scoped.delete('/drawers/:drawerId', owners, drawerId, validate, async (req, res) => {
    const drawer = await Drawer.findOneAndUpdate({
      _id: req.params.drawerId, businessId: req.businessId, isDeleted: false,
    }, { isDeleted: true });
    if (!drawer) throw new ApiError(404, 'Drawer not found.');
    sendSuccess(res, 200, 'Drawer deleted.');
  });
  extend(scoped);
  router.use('/:businessId', scoped);
  return router;
}
