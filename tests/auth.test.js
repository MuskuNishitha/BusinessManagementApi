import { afterEach, expect, jest, test } from '@jest/globals';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import request from 'supertest';
import createApp from '../src/app.js';
import User from '../src/models/User.js';

const jwtSecret = 'test-secret-used-only-by-this-test-suite';
const app = createApp({ jwtSecret });
const account = { name: 'Asha', phone: '919876543210', password: 'test-password' };
const id = '0123456789abcdef01234567';

afterEach(() => jest.restoreAllMocks());

test('validates input and never echoes the supplied password', async () => {
  const response = await request(app).post('/api/auth/register').send({
    name: ' ', phone: {}, password: 'short',
  });
  expect(response.status).toBe(422);
  expect(response.body.data.map(error => error.field)).toEqual(['name', 'phone', 'password']);
  expect(response.text).not.toContain('"short"');
});

test('registration hashes passwords and ignores client-provided roles', async () => {
  const create = jest.spyOn(User, 'create').mockImplementation(async user => ({
    ...user, id, role: 'user', isActive: true,
  }));
  const response = await request(app).post('/api/auth/register').send({
    ...account, phone: '+' + account.phone, role: 'admin', isActive: false,
  });
  expect(response.status).toBe(201);
  expect(response.body.data.user).toEqual({
    id, name: account.name, phone: account.phone, role: 'user', isActive: true,
  });
  const [stored] = create.mock.calls[0];
  expect(stored).not.toHaveProperty('role');
  expect(await bcrypt.compare(account.password, stored.password)).toBe(true);
});

test('session restore rejects a previously signed-in user after blocking', async () => {
  const user = {
    ...account, id, isActive: true, role: 'user', password: await bcrypt.hash(account.password, 4),
  };
  jest.spyOn(User, 'findOne').mockReturnValue({ select: async () => user });
  jest.spyOn(User, 'findById').mockResolvedValue(user);
  const response = await request(app).post('/api/auth/login').send(account);
  expect(response.status).toBe(200);
  const auth = 'Bearer ' + response.body.data.token;
  expect((await request(app).get('/api/auth/me').set('Authorization', auth)).status).toBe(200);
  user.isActive = false;
  expect((await request(app).get('/api/auth/me').set('Authorization', auth)).status).toBe(401);
});

test('admin reset issues a hashed code, consumes it once, and revokes existing sessions', async () => {
  const adminId = '1123456789abcdef01234567';
  const user = { ...account, id, role: 'user', isActive: true };
  jest.spyOn(User, 'findById').mockImplementation(async userId => userId === adminId
    ? { _id: adminId, role: 'admin', isActive: true }
    : user);
  const update = jest.spyOn(User, 'updateOne').mockResolvedValue({ matchedCount: 1 });
  const exists = jest.spyOn(User, 'exists').mockResolvedValueOnce({ _id: id }).mockResolvedValue(null);
  const adminAuth = 'Bearer ' + jwt.sign({}, jwtSecret, { subject: adminId });
  const oldAuth = 'Bearer ' + jwt.sign({}, jwtSecret, { subject: id });
  const route = `/api/admin/users/${id}/password-reset`;
  expect((await request(app).post(route).set('Authorization', oldAuth)).status).toBe(403);
  const issued = await request(app).post(route).set('Authorization', adminAuth);
  expect(issued.status).toBe(201);
  const { code } = issued.body.data;
  const digest = createHash('sha256').update(code).digest('hex');
  expect(update.mock.calls[0][1].$set.passwordReset.digest).toBe(digest);
  const payload = { phone: account.phone, code, password: 'new-test-password' };
  const reset = await request(app).post('/api/auth/reset-password').send(payload);
  expect(reset.status).toBe(200);
  const [filter, change] = update.mock.calls[1];
  expect(filter).toMatchObject({ 'passwordReset.digest': digest, 'passwordReset.expiresAt': { $gt: expect.any(Date) } });
  expect(change).toMatchObject({ $unset: { passwordReset: 1 }, $inc: { sessionVersion: 1 } });
  expect(await bcrypt.compare(payload.password, change.$set.password)).toBe(true);
  expect(exists).toHaveBeenCalled();
  expect((await request(app).post('/api/auth/reset-password').send(payload)).status).toBe(400);
  user.sessionVersion = 1;
  expect((await request(app).get('/api/auth/me').set('Authorization', oldAuth)).status).toBe(401);
});
