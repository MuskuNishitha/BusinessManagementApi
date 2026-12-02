import { validationResult } from 'express-validator';
import ApiError from '../utils/ApiError.js';

export default function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const data = errors.array({ onlyFirstError: true }).map(({ path, msg }) => ({
    field: path, message: msg,
  }));
  return next(new ApiError(422, 'Check the highlighted fields.', data));
}
