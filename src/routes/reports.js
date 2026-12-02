import { matchedData, query } from 'express-validator';
import { allowRoles } from '../middlewares/business.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { periodRange, summarize, summarizeCategories } from '../services/reports.js';
import { dateValue } from '../utils/ledgerDate.js';
import ApiError from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';

const reporting = allowRoles('owner', 'manager');
const rules = [
  query('period').optional().isString().bail().isIn(['day', 'week', 'month', 'year']),
  query('date').optional().custom(value =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '0001-01-01' && value <= '9998-12-31' && !!dateValue(value)),
  query('rolling').optional().isString().bail().isIn(['true', 'false']),
];

function selection(req) {
  const { period = 'month', date, rolling = 'false' } = matchedData(req);
  if (rolling === 'true' && period !== 'week') throw new ApiError(422, 'Rolling ranges are available for weekly reports.');
  return { period, range: periodRange(period, date, rolling === 'true') };
}

export default function registerReports(router) {
  router.get('/reports/summary', reporting, rules, validate, async (req, res) => {
    const { period, range } = selection(req);
    sendSuccess(res, 200, 'Report loaded.', await summarize(req.businessId, period, range));
  });
  router.get('/reports/by-category', reporting, rules, validate, async (req, res) => {
    const { period, range } = selection(req);
    const items = await summarizeCategories(req.businessId, range);
    sendSuccess(res, 200, 'Category report loaded.', { period, ...range, items });
  });
}
