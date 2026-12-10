import mongoose from 'mongoose';
import Category from '../models/Category.js';
import { body, matchedData, param, query } from 'express-validator';
import { allowRoles } from '../middlewares/business.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import Business from '../models/Business.js';
import Work, { calculationTypes, statuses } from '../models/Work.js';
import ApiError from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import {
  changeWork,
  listWorks,
  presentPayment,
  presentWork,
  recordWorkPayment,
  reverseWorkPayment,
  workDetails,
  workFields,
  writeWorkEntry,
} from '../services/works.js';

import registerHarvesting from './harvesting.js';

const manage = allowRoles('owner', 'manager');
const owner = allowRoles('owner');
const workId = param('workId').isMongoId();
const entryId = param('entryId').isMongoId();
const paymentId = param('paymentId').isMongoId();
export const workListRules = [
  query('kind').optional().isIn(['regular', 'harvesting']),
  query('status').optional().isIn(statuses),
  query('q').optional().isString().bail().trim().isLength({ max: 100 }),
  query('page').optional().isInt({ min: 1, max: 100000 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
];
export const workHistoryRules = ['entryPage', 'paymentPage'].map((field) =>
  query(field).optional().isInt({ min: 1, max: 100000 }).toInt(),
);
const scope = (req) => ({ businessId: req.businessId, _id: req.params.workId, kind: { $ne: 'harvesting' } });

export default function registerWorks(router) {
  registerHarvesting(router);
  router.put(
    '/work-settings',
    owner,
    [
      ...['address', 'proprietor', 'phone', 'devotionalHeading', 'acknowledgmentEn', 'acknowledgmentTe'].map(field =>
        body('billProfile.' + field).optional().isString().bail().trim().isLength({ max: 250 })),
      body('harvestingEnabled').optional().custom((value) => typeof value === 'boolean'),
      body('enabled').custom((value) => typeof value === 'boolean'),
      body('defaultCalculationType').isIn(calculationTypes),
    ],
    validate,
    async (req, res) => {
      const settings = matchedData(req);
      const { billProfile = {}, ...options } = settings;
      const fields = Object.fromEntries([
        ...Object.entries(options).map(([key, value]) => ['workManagement.' + key, value]),
        ...Object.entries(billProfile).map(([key, value]) => ['workManagement.billProfile.' + key, value]),
      ]);
      const business = await mongoose.connection.transaction(async (session) => {
        const result = await Business.findByIdAndUpdate(req.businessId, { $set: fields }, { returnDocument: 'after', session });
        if (result?.workManagement.enabled && settings.harvestingEnabled === true) {
          for (const name of ['Diesel', 'Driver food', 'Repairs', 'Maintenance', 'Spare parts', 'Transport', 'Labour', 'Other']) {
            await Category.updateOne(
              { businessId: req.businessId, type: 'expense', name, isDeleted: false },
              { $setOnInsert: { businessId: req.businessId, type: 'expense', name, isDeleted: false } },
              { upsert: true, session },
            );
          }
        }
        return result;
      });
      if (!business) throw new ApiError(404, 'Business not found.');
      sendSuccess(res, 200, 'Work settings saved.', business.workManagement);
    },
  );

  router.get('/works', manage, workListRules, validate, async (req, res) => {
    const data = await listWorks({
      ...matchedData(req),
      kind: 'regular',
      businessId: req.businessId,
    });
    sendSuccess(res, 200, 'Works loaded.', data);
  });
  router.post('/works', manage, async (req, res) => {
    const business = await Business.findById(req.businessId)
      .select('workManagement')
      .lean();
    if (!business?.workManagement?.enabled)
      throw new ApiError(409, 'Work Management is disabled for this business.');
    const input = req.body ?? {};
    const fields = workFields({
      ...input,
      calculationType:
        input.calculationType ?? business.workManagement.defaultCalculationType,
      status: 'ongoing',
    });
    const work = await Work.create({ ...fields, businessId: req.businessId });
    sendSuccess(res, 201, 'Work created.', presentWork(work.toObject()));
  });
  router.get(
    '/works/:workId',
    manage,
    workId,
    workHistoryRules,
    validate,
    async (req, res) => {
      sendSuccess(
        res,
        200,
        'Work loaded.',
        await workDetails(scope(req), matchedData(req)),
      );
    },
  );
  router.put('/works/:workId', manage, workId, validate, async (req, res) => {
    sendSuccess(
      res,
      200,
      'Work updated.',
      await changeWork(scope(req), req.body ?? {}),
    );
  });
  router.post(
    '/works/:workId/entries',
    manage,
    workId,
    validate,
    async (req, res) => {
      const data = await writeWorkEntry(
        scope(req),
        null,
        req.body ?? {},
        req.user._id,
      );
      sendSuccess(res, 201, 'Daily entry saved.', data);
    },
  );
  router.put(
    '/works/:workId/entries/:entryId',
    manage,
    workId,
    entryId,
    validate,
    async (req, res) => {
      const data = await writeWorkEntry(
        scope(req),
        req.params.entryId,
        req.body ?? {},
        req.user._id,
      );
      sendSuccess(res, 200, 'Daily entry updated.', data);
    },
  );
  router.post(
    '/works/:workId/payments',
    manage,
    workId,
    validate,
    async (req, res) => {
      const data = await recordWorkPayment(
        scope(req),
        req.body ?? {},
        req.user._id,
      );
      sendSuccess(res, 201, 'Payment recorded.', presentPayment(data));
    },
  );
  router.post(
    '/works/:workId/payments/:paymentId/reverse',
    owner,
    workId,
    paymentId,
    validate,
    async (req, res) => {
      const data = await reverseWorkPayment(
        scope(req),
        req.params.paymentId,
        req.body?.reason,
        req.user._id,
      );
      sendSuccess(res, 200, 'Payment reversed.', presentPayment(data));
    },
  );
}
