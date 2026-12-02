import { afterEach, expect, jest, test } from '@jest/globals';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import createApp from '../src/app.js';
import User from '../src/models/User.js';

const app = createApp({ jwtSecret: 'test-secret-used-only-by-this-test-suite' });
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
