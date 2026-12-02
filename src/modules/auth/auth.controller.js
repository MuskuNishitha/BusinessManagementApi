import { matchedData } from 'express-validator';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { createSession, login, publicUser, register } from './auth.service.js';

export function registerAccount(secret) {
  return async (req, res) => {
    const user = await register(matchedData(req));
    sendSuccess(res, 201, 'Account created.', createSession(user, secret));
  };
}

export function loginAccount(secret) {
  return async (req, res) => {
    const user = await login(matchedData(req));
    sendSuccess(res, 200, 'Signed in.', createSession(user, secret));
  };
}

export function getAccount(req, res) {
  sendSuccess(res, 200, 'Account loaded.', publicUser(req.user));
}
