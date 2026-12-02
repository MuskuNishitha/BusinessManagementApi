import { afterEach, expect, jest, test } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import request from 'supertest';
import createApp from '../src/app.js';
import Drawer from '../src/models/Drawer.js';
import Member from '../src/models/Member.js';
import User from '../src/models/User.js';

const jwtSecret = 'test-secret-used-only-by-this-test-suite';
const app = createApp({ jwtSecret });
const userId = new Types.ObjectId();
const businessId = new Types.ObjectId();
const auth = 'Bearer ' + jwt.sign({}, jwtSecret, { subject: userId.toString() });

function signIn(role) {
  jest.spyOn(User, 'findById').mockResolvedValue({ _id: userId, isActive: true });
  return jest.spyOn(Member, 'findOne').mockReturnValue({
    lean: async () => role ? { businessId, userId, role } : null,
  });
}

afterEach(() => jest.restoreAllMocks());

test('a non-member cannot reach the drawer query', async () => {
  const member = signIn(null);
  const read = jest.spyOn(Drawer, 'aggregate');
  const response = await request(app).get('/api/businesses/' + businessId + '/drawers').set('Authorization', auth);
  expect(response.status).toBe(404);
  expect(member).toHaveBeenCalledWith({ businessId, userId, isDeleted: { $ne: true } });
  expect(read).not.toHaveBeenCalled();
});

test('a staff member cannot write a drawer', async () => {
  signIn('staff');
  const create = jest.spyOn(Drawer, 'create');
  const response = await request(app).post('/api/businesses/' + businessId + '/drawers')
    .set('Authorization', auth).send({ name: 'Register', type: 'cash' });
  expect(response.status).toBe(403);
  expect(create).not.toHaveBeenCalled();
});

test('an owner can write only integer opening amounts under the URL business', async () => {
  signIn('owner');
  const create = jest.spyOn(Drawer, 'create').mockImplementation(async fields => fields);
  const path = '/api/businesses/' + businessId + '/drawers';
  const valid = await request(app).post(path).set('Authorization', auth)
    .send({ name: 'Register', type: 'cash', openingBalance: -250, businessId: new Types.ObjectId() });
  expect(valid.status).toBe(201);
  expect(create).toHaveBeenCalledWith({ name: 'Register', type: 'cash', openingBalance: -250, businessId });
  const invalid = await request(app).post(path).set('Authorization', auth)
    .send({ name: 'Register', type: 'cash', openingBalance: 0.5 });
  expect(invalid.status).toBe(422);
});
