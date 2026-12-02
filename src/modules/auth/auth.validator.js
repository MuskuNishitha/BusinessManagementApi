import { body } from 'express-validator';

export const phone = () => body('phone').isString().bail().trim()
  .matches(/^\+?[1-9]\d{9,14}$/).withMessage('Enter 10 to 15 digits, optionally starting with +.')
  .customSanitizer(value => value.replace(/^\+/, ''));

const password = min => body('password').isString().bail()
  .isLength({ min }).withMessage(`Enter at least ${min} characters.`).bail()
  .isByteLength({ max: 72 }).withMessage('Password must be 72 bytes or fewer.');

export const registerRules = [
  body('name').isString().bail().trim().isLength({ min: 1, max: 100 })
    .withMessage('Enter a name of up to 100 characters.'),
  phone(),
  password(8),
];

export const loginRules = [phone(), password(1)];
export const resetRules = [phone(), body('code').isString().bail().trim().isHexadecimal().isLength({ min: 32, max: 32 }), password(8)];
