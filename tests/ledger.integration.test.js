import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import createApp from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { readEnv } from '../src/config/env.js';
import Business from '../src/models/Business.js';
import Category from '../src/models/Category.js';
import Drawer from '../src/models/Drawer.js';
import Member from '../src/models/Member.js';
import Transaction from '../src/models/Transaction.js';
import User from '../src/models/User.js';
import { dayKey, shiftDay } from '../src/utils/ledgerDate.js';

const suite = process.env.BM_ATLAS_TEST === '1' ? describe : describe.skip;
suite('Atlas ledger HTTP integration', () => {
  const run = new Types.ObjectId().toString();
  const name = 'BM integration ' + run;
  const phones = ['991', '992', '993', '994', '995', '996'].map(prefix =>
    prefix + BigInt('0x' + run.slice(-8)).toString().padStart(10, '0'));
  const password = 'temporary-integration-password';
  let server;

  beforeAll(async () => {
    const { mongoUri, jwtSecret } = readEnv();
    await connectDatabase(mongoUri);
    server = await new Promise(resolve => {
      const listener = createApp({ jwtSecret }).listen(0, '127.0.0.1', () => resolve(listener));
    });
  }, 30000);

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1) {
        const users = await User.find({ phone: { $in: phones }, name }).select('_id').lean();
        const owners = users.map(user => user._id);
        const businesses = await Business.find({ ownerId: { $in: owners } }).select('_id').lean();
        for (const { _id: businessId } of businesses) {
          await Transaction.deleteMany({ businessId });
          await Drawer.deleteMany({ businessId });
          await Category.deleteMany({ businessId });
          await Member.deleteMany({ businessId });
          await Business.deleteOne({ _id: businessId });
        }
        await User.deleteMany({ _id: { $in: owners } });
      }
    } finally {
      await mongoose.disconnect();
    }
  }, 30000);

  function call(method, path, token) {
    const operation = request(server)[method]('/api' + path);
    return token ? operation.set('Authorization', 'Bearer ' + token) : operation;
  }

  async function register(index) {
    const response = await call('post', '/auth/register').send({ name, phone: phones[index], password });
    expect(response.status).toBe(201);
    return response.body.data;
  }

  test('isolates drawers across memberships and calculates opening balances', async () => {
    const { token } = await register(0);
    const { token: outsider, user: invited } = await register(1);
    const first = await call('post', '/businesses', token).send({ name: 'Subabulu integration ' + run });
    expect(first.status).toBe(201);
    const second = await call('post', '/businesses', token).send({ name: 'Horiventing integration ' + run });
    expect(second.status).toBe(201);
    const a = '/businesses/' + first.body.data._id;
    const b = '/businesses/' + second.body.data._id;
    const defaults = await call('get', a + '/drawers', token);
    expect(defaults.body.data.map(item => item.name)).toEqual(['Bank', 'Cash', 'UPI']);
    expect(await Category.countDocuments({ businessId: first.body.data._id })).toBe(9);
    const drawer = await call('post', a + '/drawers', token).send({ name: 'Till', type: 'cash', openingBalance: 12500 });
    expect(drawer.status).toBe(201);
    const id = drawer.body.data._id;
    const read = await call('get', a + '/drawers/' + id, token);
    expect(read.body.data.balance).toBe(12500);
    expect((await call('get', b + '/drawers/' + id, token)).status).toBe(404);
    expect((await call('get', a + '/drawers', outsider)).status).toBe(404);
    const summary = await call('get', '/businesses', token);
    expect(summary.body.data.map(item => item.totalBalance)).toEqual([0, 12500]);
    expect((await call('delete', a + '/drawers/' + id, token)).status).toBe(200);
    expect((await call('get', a + '/drawers/' + id, token)).status).toBe(404);
    expect(await Drawer.exists({ businessId: first.body.data._id, _id: id, isDeleted: true })).toBeTruthy();
    const invitation = { phone: invited.phone, role: 'manager' };
    const added = await call('post', a + '/members', token).send(invitation);
    expect(added.status).toBe(201);
    const memberPath = a + '/members/' + added.body.data._id;
    expect((await call('post', a + '/members', token).send(invitation)).status).toBe(409);
    expect((await call('get', a + '/members', outsider)).status).toBe(403);
    expect((await call('get', a + '/reports/summary', outsider)).status).toBe(200);
    expect((await call('post', a + '/drawers', outsider).send({ name: 'Manager till', type: 'cash' })).status).toBe(201);
    expect((await call('get', b + '/drawers', outsider)).status).toBe(404);
    expect((await call('put', memberPath, token).send({ role: 'staff' })).status).toBe(200);
    expect((await call('get', a + '/reports/summary', outsider)).status).toBe(403);
    expect((await call('delete', memberPath, token)).status).toBe(200);
    expect((await call('get', a + '/drawers', outsider)).status).toBe(404);
    const restored = await call('post', a + '/members', token).send(invitation);
    expect(restored.status).toBe(201);
    expect(restored.body.data._id).toBe(added.body.data._id);
    expect((await call('get', a + '/members', token)).body.data.map(member => member.role)).toEqual(['owner', 'manager']);
  }, 30000);

  test('balances reflect transfers and deletion, and staff see their own entries', async () => {
    const indexes = await Transaction.collection.indexes();
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: { businessId: 1, isDeleted: 1, date: -1, _id: -1 } }),
      expect.objectContaining({ key: { businessId: 1, isDeleted: 1, drawerId: 1, date: -1, _id: -1 } }),
    ]));
    const { token } = await register(2);
    const { token: staff, user } = await register(3);
    const created = await call('post', '/businesses', token).send({ name: 'Cash ledger ' + run });
    expect(created.status).toBe(201);
    const businessId = created.body.data._id;
    const base = '/businesses/' + businessId;
    expect((await call('post', base + '/members', token).send({ phone: user.phone, role: 'staff' })).status).toBe(201);
    const drawers = (await call('get', base + '/drawers', token)).body.data;
    const cash = drawers.find(item => item.type === 'cash')._id;
    const bank = drawers.find(item => item.type === 'bank')._id;
    const cats = (await call('get', base + '/categories', token)).body.data;
    const sales = cats.find(item => item.name === 'Sales')._id;
    const rent = cats.find(item => item.name === 'Rent')._id;
    const today = dayKey();
    const income = { type: 'income', amount: 15000, drawerId: cash, categoryId: sales, date: today };
    const second = await call('post', '/businesses', token).send({ name: 'Other ledger ' + run });
    expect(second.status).toBe(201);
    const other = '/businesses/' + second.body.data._id;
    const foreignDrawer = (await call('get', other + '/drawers', token)).body.data[0]._id;
    const foreignCategory = (await call('get', other + '/categories?type=income', token)).body.data[0]._id;
    expect((await call('post', base + '/transactions', token).send({ ...income, drawerId: foreignDrawer })).status).toBe(422);
    expect((await call('post', base + '/transactions', token).send({ ...income, categoryId: foreignCategory })).status).toBe(422);
    expect((await call('post', base + '/transactions', token).send({ ...income, amount: 1.5 })).status).toBe(422);
    expect((await call('post', base + '/transactions', token).send(income)).status).toBe(201);
    const expense = { type: 'expense', amount: 2500, drawerId: cash, categoryId: rent, date: today };
    expect((await call('post', base + '/transactions', staff).send({ ...expense, date: shiftDay(today, -3) })).status).toBe(422);
    const withinLimit = await call('post', base + '/transactions', staff).send({ ...expense, date: shiftDay(today, -2) });
    expect(withinLimit.status).toBe(201);
    expect((await call('delete', base + '/transactions/' + withinLimit.body.data._id, token)).status).toBe(200);
    const recorded = await call('post', base + '/transactions', staff).send(expense);
    expect(recorded.status).toBe(201);
    const transfer = { drawerId: cash, toDrawerId: bank, amount: 4000, date: today };
    expect((await call('post', base + '/transfers', staff).send(transfer)).status).toBe(403);
    expect((await call('post', base + '/transfers', token).send(transfer)).status).toBe(201);
    const ownEntries = await call('get', base + '/transactions', staff);
    expect(ownEntries.body.data.items.map(item => item._id)).toEqual([recorded.body.data._id]);
    const destination = await call('get', base + '/transactions?drawerId=' + bank + '&from=' + today + '&to=' + today, token);
    expect(destination.body.data.items.map(item => item.type)).toEqual(['transfer']);
    const balance = async id => (await call('get', base + '/drawers/' + id, token)).body.data.balance;
    expect(await balance(cash)).toBe(8500);
    expect(await balance(bank)).toBe(4000);
    const daily = base + '/reports/summary?period=day&date=' + today;
    const report = await call('get', daily, token);
    expect(report.status).toBe(200);
    expect(report.body.data).toMatchObject({ income: 15000, expense: 2500, profit: 12500 });
    expect((await call('get', other + '/reports/summary?period=day&date=' + today, token)).body.data)
      .toMatchObject({ income: 0, expense: 0, profit: 0 });
    const categories = await call('get', base + '/reports/by-category?period=day&date=' + today, token);
    expect(categories.body.data.items.map(({ name, amount }) => [name, amount])).toEqual([
      ['Sales', 15000],
      ['Rent', 2500],
    ]);
    const rolling = await call('get', base + '/reports/summary?period=week&rolling=true&date=' + today, token);
    expect(rolling.body.data.buckets).toHaveLength(7);
    expect(rolling.body.data.buckets.at(-1)).toMatchObject({ date: today, profit: 12500 });
    expect((await call('get', daily, staff)).status).toBe(403);
    const path = base + '/transactions/' + recorded.body.data._id;
    expect((await call('get', other + '/transactions/' + recorded.body.data._id, token)).status).toBe(404);
    expect((await call('put', other + '/transactions/' + recorded.body.data._id, token).send(expense)).status).toBe(404);
    expect((await call('delete', other + '/transactions/' + recorded.body.data._id, token)).status).toBe(404);
    expect((await call('delete', path, staff)).status).toBe(403);
    expect((await call('delete', base + '/categories/' + rent, token)).status).toBe(200);
    const revised = await call('put', path, token).send({ ...expense, note: 'Updated after category removal' });
    expect(revised.status).toBe(200);
    expect(revised.body.data.note).toBe('Updated after category removal');
    expect((await call('post', base + '/transactions', token).send(expense)).status).toBe(422);
    expect((await call('delete', path, token)).status).toBe(200);
    expect(await balance(cash)).toBe(11000);
    expect((await call('get', daily, token)).body.data).toMatchObject({ expense: 0, profit: 15000 });
  }, 45000);

  test('the seed creates a platform admin who can block and unblock ordinary accounts', async () => {
    const { token, user } = await register(4);
    const seed = await promisify(execFile)(process.execPath, ['src/seedAdmin.js'], {
      env: { ...process.env, ADMIN_NAME: name, ADMIN_PHONE: phones[5], ADMIN_PASSWORD: password },
      timeout: 20000,
    });
    expect(seed.stdout).toContain('Administrator created.');
    const login = await call('post', '/auth/login').send({ phone: phones[5], password });
    expect(login.status).toBe(200);
    const admin = login.body.data.token;
    expect(login.body.data.user.role).toBe('admin');
    expect((await call('get', '/admin/stats', token)).status).toBe(403);
    const stats = await call('get', '/admin/stats?period=week', admin);
    expect(stats.status).toBe(200);
    expect(stats.body.data.summary.buckets).toHaveLength(7);
    const users = (await call('get', '/admin/users?q=' + user.phone, admin)).body.data;
    expect(users.items[0]).toMatchObject({ _id: user.id, isActive: true });
    expect(users.items[0]).not.toHaveProperty('password');
    const business = await call('post', '/businesses', token).send({ name: 'Admin smoke ' + run });
    expect(business.status).toBe(201);
    const businessId = business.body.data._id;
    const businesses = await call('get', '/admin/businesses?q=' + run, admin);
    expect(businesses.body.data.items.some(item => item._id === businessId)).toBe(true);
    const ledger = await call('get', '/admin/transactions?businessId=' + businessId, admin);
    expect(ledger.status).toBe(200);
    expect(ledger.body.data.items).toHaveLength(0);
    const block = '/admin/users/' + user.id + '/block';
    expect((await call('patch', block, admin).send({ blocked: true })).body.data.isActive).toBe(false);
    expect((await call('get', '/auth/me', token)).status).toBe(401);
    expect((await call('patch', block, admin).send({ blocked: false })).body.data.isActive).toBe(true);
    expect((await call('get', '/auth/me', token)).status).toBe(200);
  }, 35000);
});
