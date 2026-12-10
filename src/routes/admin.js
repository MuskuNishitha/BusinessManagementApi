import { Router } from 'express';
import { Types } from 'mongoose';
import { body, matchedData, param, query } from 'express-validator';
import { requireAuth } from '../middlewares/auth.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { Machine } from '../models/Harvesting.js';
import { renderHarvestingBill } from '../services/harvestingBill.js';
import Work from '../models/Work.js';
import { describeMachineExpenses, harvestingReport } from './harvesting.js';
import Business from '../models/Business.js';
import Transaction from '../models/Transaction.js';
import User from '../models/User.js';
import { periodRange, summarize } from '../services/reports.js';
import { issuePasswordReset } from '../services/passwordReset.js';
import { listWorks, workDetails } from '../services/works.js';
import { workHistoryRules, workListRules } from './works.js';
import ApiError from '../utils/ApiError.js';
import { dateValue } from '../utils/ledgerDate.js';
import { sendSuccess } from '../utils/ApiResponse.js';

const paging = [
  query('page').optional().isString().bail().isInt({ min: 1, max: 100000 }).toInt(),
  query('limit').optional().isString().bail().isInt({ min: 1, max: 100 }).toInt(),
  query('q').optional().isString().bail().trim().isLength({ max: 100 }),
];
const ledgerFilters = [
  query('businessId').optional().isString().bail().isMongoId(),
  query('type').optional().isString().bail().isIn(['income', 'expense', 'transfer']),
  query('from').optional().custom(value => !!dateValue(value)),
  query('to').optional().custom(value => !!dateValue(value)),
];

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') throw new ApiError(403, 'Platform administrator access is required.');
  next();
}

function pattern(value) {
  return new RegExp(value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'i');
}

async function paginate(model, filter, options, enrich = cursor => cursor) {
  const { page = 1, limit = 25 } = options;
  const cursor = model.find(filter).sort(model === Transaction ? { date: -1, _id: -1 } : { createdAt: -1, _id: -1 })
    .skip((page - 1) * limit).limit(limit).lean();
  const [items, total] = await Promise.all([enrich(cursor), model.countDocuments(filter)]);
  return { items, total, page, limit };
}

export default function adminRoutes(secret) {
  const router = Router();
  router.use(requireAuth(secret), requireAdmin, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/users', paging, validate, async (req, res) => {
    const options = matchedData(req);
    const term = options.q && pattern(options.q);
    const filter = term ? { $or: [{ name: term }, { phone: term }] } : {};
    const data = await paginate(User, filter, options, cursor => cursor.select('name phone role isActive createdAt'));
    sendSuccess(res, 200, 'Users loaded.', data);
  });

  router.get('/businesses', paging, validate, async (req, res) => {
    const options = matchedData(req);
    const filter = options.q ? { name: pattern(options.q) } : {};
    const data = await paginate(Business, filter, options, cursor => cursor.populate('ownerId', 'name phone'));
    sendSuccess(res, 200, 'Businesses loaded.', data);
  });

  router.get('/harvesting', query('businessId').isMongoId(), validate, async (req, res) => {
    const businessId = new Types.ObjectId(req.query.businessId);
    if (!await Business.exists({ _id: businessId })) throw new ApiError(404, 'Business not found.');
    const [data, machines] = await Promise.all([
      harvestingReport(businessId, req.query),
      Machine.find({ businessId }).sort({ name: 1 }).lean(),
    ]);
    sendSuccess(res, 200, 'Harvesting records loaded.', { ...data, machines });
  });
  router.get('/harvesting/expenses', query('businessId').isMongoId(), query('machineId').optional().isMongoId(), query('from').optional().custom(value => !!dateValue(value)), query('to').optional().custom(value => !!dateValue(value)), paging, validate, async (req, res) => {
    const { businessId, machineId, from, to, ...options } = matchedData(req);
    const filter = { businessId, machineId: machineId ?? { $exists: true }, type: 'expense', isDeleted: false };
    if (from || to) filter.date = { ...(from && { $gte: dateValue(from) }), ...(to && { $lte: dateValue(to, true) }) };
    const data = await paginate(Transaction, filter, options);
    data.items = await describeMachineExpenses(data.items, businessId);
    sendSuccess(res, 200, 'Machine expenses loaded.', data);
  });
  router.get('/works', workListRules, query('businessId').optional().isMongoId(), validate, async (req, res) => {
    const data = await listWorks(matchedData(req));
    const ids = [...new Set(data.items.map(item => String(item.businessId)))];
    const businesses = await Business.find({ _id: { $in: ids } }).select('name').lean();
    const names = new Map(businesses.map(item => [String(item._id), item.name]));
    data.items = data.items.map(item => ({ ...item, businessName: names.get(String(item.businessId)) }));
    sendSuccess(res, 200, 'Works loaded.', data);
  });
  router.get('/works/:workId/invoice', param('workId').isMongoId(), validate, async (req, res) => {
    const work = await Work.findOne({ _id: req.params.workId, kind: 'harvesting' }).select('invoice cancellation').lean();
    if (!work?.invoice) throw new ApiError(404, 'Bill unavailable.');
    sendSuccess(res, 200, 'Bill loaded.', { html: renderHarvestingBill(work.invoice, req.query.language, Boolean(work.cancellation)) });
  });
  router.get('/works/:workId', param('workId').isMongoId(), workHistoryRules, validate, async (req, res) => {
    const work = await workDetails({ _id: req.params.workId }, matchedData(req));
    const business = await Business.findById(work.businessId).select('name').lean();
    const machine = work.machineId ? await Machine.findOne({ _id: work.machineId, businessId: work.businessId }).lean() : null;
    sendSuccess(res, 200, 'Work loaded.', { ...work, machine, businessName: business?.name });
  });

  router.get('/transactions', paging, ledgerFilters, validate, async (req, res) => {
    const options = matchedData(req);
    const { businessId, type, from, to, q } = options;
    const start = from && dateValue(from);
    const end = to && dateValue(to, true);
    if (start && end && start > end) throw new ApiError(422, 'From must be on or before to.');
    const businesses = await Business.find(businessId ? { _id: businessId } : {}).select('name').lean();
    const names = new Map(businesses.map(business => [String(business._id), business.name]));
    const filter = { businessId: { $in: businesses.map(business => business._id) }, isDeleted: false };
    if (type) filter.type = type;
    if (start || end) filter.date = { ...(start && { $gte: start }), ...(end && { $lte: end }) };
    if (q) {
      const term = pattern(q);
      filter.$or = [{ note: term }, {
        businessId: { $in: businesses.filter(business => term.test(business.name)).map(business => business._id) },
      }];
    }
    const data = await paginate(Transaction, filter, options);
    data.items = data.items.map(item => ({ ...item, businessName: names.get(String(item.businessId)) }));
    sendSuccess(res, 200, 'Transactions loaded.', data);
  });

  router.get('/stats', [
    query('period').optional().isString().bail().isIn(['day', 'week', 'month', 'year']),
    query('businessId').optional().isString().bail().isMongoId(),
  ], validate, async (req, res) => {
    const { period = 'month', businessId } = matchedData(req);
    const businessFilter = businessId ? { _id: new Types.ObjectId(businessId) } : {};
    const [ids, users, activeUsers] = await Promise.all([
      Business.distinct('_id', businessFilter),
      User.countDocuments(),
      User.countDocuments({ isActive: true }),
    ]);
    const scope = { $in: ids };
    const [transactions, summary] = await Promise.all([
      Transaction.countDocuments({ businessId: scope, isDeleted: false }),
      summarize(scope, period, periodRange(period)),
    ]);
    sendSuccess(res, 200, 'Statistics loaded.', { users, activeUsers, businesses: ids.length, transactions, summary });
  });

  router.post('/users/:userId/password-reset', param('userId').isMongoId(), validate, async (req, res) => {
    const { userId } = matchedData(req);
    const data = await issuePasswordReset(userId, req.user._id);
    sendSuccess(res, 201, 'Password reset code issued.', data);
  });

  router.patch('/users/:userId/block', param('userId').isMongoId(),
    body('blocked').custom(value => typeof value === 'boolean'), validate, async (req, res) => {
      const { userId, blocked } = matchedData(req);
      const update = { $set: { isActive: !blocked } };
      if (blocked) update.$unset = { passwordReset: 1 };
      const user = await User.findOneAndUpdate({ _id: userId, role: 'user' }, update, {
        returnDocument: 'after',
        projection: 'name phone role isActive',
      });
      if (!user) throw new ApiError(404, 'Manageable user not found.');
      sendSuccess(res, 200, blocked ? 'User blocked.' : 'User unblocked.', user);
    });
  return router;
}
