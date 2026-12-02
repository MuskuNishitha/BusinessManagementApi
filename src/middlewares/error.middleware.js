import ApiError from '../utils/ApiError.js';

// Express identifies error middleware by its four parameters.
export default function handleError(error, _req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) {
    return res.status(error.status).json({
      success: false, message: error.message, data: error.data,
    });
  }
  if (error.code === 11000) {
    return res.status(409).json({
      success: false, message: 'An account already uses this phone number.', data: null,
    });
  }
  if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
    return res.status(error.status).json({
      success: false, message: 'Invalid or oversized JSON request.', data: null,
    });
  }
  console.error('Request failed (%s)', error.name);
  return res.status(500).json({
    success: false, message: 'Something went wrong. Please try again.', data: null,
  });
}
