import { body, matchedData, param, query } from 'express-validator';
import { allowRoles } from '../middlewares/business.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import Category from '../models/Category.js';
import Drawer from '../models/Drawer.js';
import Transaction from '../models/Transaction.js';
import ApiError from '../utils/ApiError.js';
import { dateValue, dayKey, shiftDay } from '../utils/ledgerDate.js';
import { sendSuccess } from '../utils/ApiResponse.js';

const types = ['income', 'expense', 'transfer'];
const editor = allowRoles('owner', 'manager');
const owner = allowRoles('owner');
const id = param('transactionId').isMongoId();
const categoryId = param('categoryId').isMongoId();
const dateQuery = field => query(field).optional().custom(value => !!dateValue(value));
const queryRules = [
  query('type').optional().isString().bail().isIn(types),
  query('drawerId').optional().isString().bail().isMongoId(),
  query('categoryId').optional().isString().bail().isMongoId(),
  dateQuery('from'),
  dateQuery('to'),
  query('page').optional().isString().bail().isInt({ min: 1, max: 100000 }).toInt(),
  query('limit').optional().isString().bail().isInt({ min: 1, max: 100 }).toInt(),
];
const fields = [
  body('drawerId').isString().bail().isMongoId(),
  body('toDrawerId').optional({ values: 'null' }).isString().bail().isMongoId(),
  body('categoryId').optional({ values: 'null' }).isString().bail().isMongoId(),
  body('amount').custom(value => Number.isSafeInteger(value) && value > 0)
    .withMessage('Enter a positive amount in integer paise.'),
  body('date').custom(value => !!dateValue(value)).withMessage('Enter a valid date.'),
  body('note').optional().isString().bail().trim().isLength({ max: 500 }),
];
const typeRule = body('type').isString().bail().isIn(types);
const categoryRules = [
  body('name').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('type').isString().bail().isIn(['income', 'expense']),
];

function scope(req) {
  return {
    businessId: req.businessId,
    isDeleted: false,
    ...(req.member.role === 'staff' ? { createdBy: req.user._id, type: { $in: ['income', 'expense'] } } : {}),
  };
}

function dateRange(filters, from, to) {
  if (!from && !to) return;
  const start = from && dateValue(from);
  const end = to && dateValue(to, true);
  if (start && end && start > end) throw new ApiError(422, 'From must be on or before to.');
  filters.date = { ...(start && { $gte: start }), ...(end && { $lte: end }) };
}

const sameId = (stored, submitted) => !!stored && String(stored) === String(submitted).toLowerCase();

async function ledgerFields(req, { forceTransfer = false, existing } = {}) {
  const { drawerId, toDrawerId, categoryId, type, amount, date, note = '' } = matchedData(req);
  const finalType = forceTransfer ? 'transfer' : type;
  const parsed = dateValue(date);
  if (req.member.role === 'staff') {
    if (finalType === 'transfer') throw new ApiError(403, 'Staff can add income and expenses only.');
    const today = dayKey();
    const entryDay = dayKey(parsed);
    if (entryDay < shiftDay(today, -2) || entryDay > today) {
      throw new ApiError(422, 'Staff can use today or either of the previous two days.');
    }
  }
  if (finalType === 'transfer') {
    if (!toDrawerId || String(toDrawerId).toLowerCase() === String(drawerId).toLowerCase() || categoryId) {
      throw new ApiError(422, 'Select two different drawers for a transfer.');
    }
  } else if (!categoryId || toDrawerId) {
    throw new ApiError(422, 'Select a category for this entry.');
  }

  const reference = (submitted, retained) => ({
    _id: submitted, ...(!sameId(retained, submitted) && { isDeleted: false }),
  });
  const drawerRefs = [reference(drawerId, existing?.drawerId)];
  if (finalType === 'transfer') drawerRefs.push(reference(toDrawerId, existing?.toDrawerId));
  const requiredDrawers = await Drawer.countDocuments({
    businessId: req.businessId, $or: drawerRefs,
  });
  if (requiredDrawers !== drawerRefs.length) throw new ApiError(422, 'Select drawers from this business.');
  if (finalType !== 'transfer' && !await Category.exists({
    ...reference(categoryId, existing?.categoryId), businessId: req.businessId, type: finalType,
  })) {
    throw new ApiError(422, 'Select a category matching the entry type in this business.');
  }
  return {
    drawerId, type: finalType, amount, date: parsed, note,
    toDrawerId: finalType === 'transfer' ? toDrawerId : null,
    categoryId: finalType === 'transfer' ? null : categoryId,
  };
}

export default function registerTransactions(router) {
  router.get('/categories', query('type').optional().isString().bail().isIn(['income', 'expense']), validate, async (req, res) => {
    const { type } = matchedData(req);
    const categories = await Category.find({
      businessId: req.businessId, isDeleted: false, ...(type && { type }),
    }).sort({ type: 1, name: 1 }).lean();
    sendSuccess(res, 200, 'Categories loaded.', categories);
  });
  router.post('/categories', owner, categoryRules, validate, async (req, res) => {
    const category = await Category.create({ ...matchedData(req), businessId: req.businessId });
    sendSuccess(res, 201, 'Category created.', category);
  });
  router.put('/categories/:categoryId', owner, categoryId, categoryRules, validate, async (req, res) => {
    const { categoryId: idValue, name, type } = matchedData(req);
    const category = await Category.findOneAndUpdate({
      businessId: req.businessId, _id: idValue, type, isDeleted: false,
    }, { name }, { returnDocument: 'after', runValidators: true });
    if (!category) throw new ApiError(404, 'Category not found for that type.');
    sendSuccess(res, 200, 'Category updated.', category);
  });
  router.delete('/categories/:categoryId', owner, categoryId, validate, async (req, res) => {
    const category = await Category.findOneAndUpdate({
      businessId: req.businessId, _id: req.params.categoryId, isDeleted: false,
    }, { isDeleted: true });
    if (!category) throw new ApiError(404, 'Category not found.');
    sendSuccess(res, 200, 'Category deleted.');
  });

  router.get('/transactions', queryRules, validate, async (req, res) => {
    const { type, drawerId, categoryId, from, to, page = 1, limit = 25 } = matchedData(req);
    const filter = scope(req);
    if (type === 'transfer' && req.member.role === 'staff') {
      return sendSuccess(res, 200, 'Entries loaded.', { items: [], total: 0, page, limit });
    }
    if (type) filter.type = type;
    if (drawerId) filter.$or = [{ drawerId }, { toDrawerId: drawerId }];
    if (categoryId) filter.categoryId = categoryId;
    dateRange(filter, from, to);
    const [items, total] = await Promise.all([
      Transaction.find(filter).sort({ date: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Transaction.countDocuments(filter),
    ]);
    sendSuccess(res, 200, 'Entries loaded.', { items, total, page, limit });
  });

  router.get('/transactions/:transactionId', id, validate, async (req, res) => {
    const entry = await Transaction.findOne({ ...scope(req), _id: req.params.transactionId }).lean();
    if (!entry) throw new ApiError(404, 'Entry not found.');
    sendSuccess(res, 200, 'Entry loaded.', entry);
  });

  async function create(req, res, transfer = false) {
    const entry = await Transaction.create({
      ...await ledgerFields(req, { forceTransfer: transfer }), businessId: req.businessId, createdBy: req.user._id,
    });
    sendSuccess(res, 201, 'Entry recorded.', entry);
  }
  router.post('/transactions', typeRule, fields, validate, (req, res) => create(req, res));
  router.post('/transfers', editor, fields, validate, (req, res) => create(req, res, true));
  router.put('/transactions/:transactionId', editor, id, typeRule, fields, validate, async (req, res) => {
    const filter = { ...scope(req), _id: req.params.transactionId };
    const existing = await Transaction.findOne(filter).lean();
    if (!existing) throw new ApiError(404, 'Entry not found.');
    const fields = await ledgerFields(req, { existing });
    const entry = await Transaction.findOneAndUpdate({ ...filter, updatedAt: existing.updatedAt }, fields, {
      returnDocument: 'after', runValidators: true,
    });
    if (!entry) throw new ApiError(409, 'This entry changed. Reload it before saving.');
    sendSuccess(res, 200, 'Entry updated.', entry);
  });
  router.delete('/transactions/:transactionId', editor, id, validate, async (req, res) => {
    const entry = await Transaction.findOneAndUpdate({
      ...scope(req), _id: req.params.transactionId,
    }, { isDeleted: true });
    if (!entry) throw new ApiError(404, 'Entry not found.');
    sendSuccess(res, 200, 'Entry deleted.');
  });
}
