import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import createApp from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { readEnv } from '../src/config/env.js';
import { Customer, Machine } from '../src/models/Harvesting.js';
import Business from '../src/models/Business.js';
import Category from '../src/models/Category.js';
import Drawer from '../src/models/Drawer.js';
import Member from '../src/models/Member.js';
import Transaction from '../src/models/Transaction.js';
import User from '../src/models/User.js';
import Work, { WorkEntry, WorkPayment } from '../src/models/Work.js';
import { dayKey, shiftDay } from '../src/utils/ledgerDate.js';

const suite = process.env.BM_ATLAS_TEST === '1' ? describe : describe.skip;
suite('Atlas ledger HTTP integration', () => {
  const run = new Types.ObjectId().toString();
  const name = 'BM integration ' + run;
  const phones = ['991', '992', '993', '994', '995', '996', '997', '998', '999', '990', '989'].map(prefix =>
    prefix + BigInt('0x' + run.slice(-8)).toString().padStart(10, '0'));
  const password = 'temporary-integration-password';
  const testUri = process.env.BM_TEST_MONGO_URI;
  let server;

  beforeAll(async () => {
    if (!testUri || testUri === process.env.MONGO_URI) {
      throw new Error('Set BM_TEST_MONGO_URI to a dedicated test replica set database.');
    }
    const { jwtSecret } = readEnv();
    await connectDatabase(testUri);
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
          await WorkPayment.deleteMany({ businessId });
          await WorkEntry.deleteMany({ businessId });
          await Work.deleteMany({ businessId });
          await Machine.deleteMany({ businessId });
          await Customer.deleteMany({ businessId });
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
      env: { ...process.env, MONGO_URI: testUri, ADMIN_NAME: name, ADMIN_PHONE: phones[5], ADMIN_PASSWORD: password },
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
    expect((await call('get', '/admin/works', token)).status).toBe(403);
    const base = '/businesses/' + businessId;
    await call('put', base + '/work-settings', token).send({ enabled: true, defaultCalculationType: 'fixed' }).expect(200);
    const work = await call('post', base + '/works', token).send({ name: 'Admin work test', customer: 'Test customer', startDate: dayKey(), rate: 45000 }).expect(201);
    const workId = work.body.data._id;
    await call('post', `${base}/works/${workId}/entries`, token).send({ date: dayKey(), requestId: 'admin-test-work-entry' }).expect(201);
    expect((await call('get', '/admin/works?businessId=' + businessId, admin)).body.data.items).toMatchObject([{ _id: workId, businessId }]);
    expect((await call('get', '/admin/works/' + workId, admin).expect(200)).body.data).toMatchObject({ entryTotal: 1, summary: { amount: 45000, cashFlow: 0 } });
  }, 35000);

  test('groups harvesting works, serializes overlaps, and finalizes a ledger-backed bill', async () => {
    const { token } = await register(9);
    const { token: staff, user } = await register(10);
    const { body } = await call('post', '/businesses', token).send({ name: 'Harvesting ' + run }).expect(201);
    const base = '/businesses/' + body.data._id;
    const harvest = base + '/harvesting';
    const date = dayKey();
    const tomorrow = shiftDay(date, 1);
    const get = async path => (await call('get', path, token).expect(200)).body.data;
    const post = async (path, data, status = 201) => (await call('post', path, token).send(data).expect(status)).body.data;
    const put = async (path, data) => (await call('put', path, token).send(data).expect(200)).body.data;
    const settings = { enabled: true, defaultCalculationType: 'hourly' };
    await call('get', harvest + '/machines', token).expect(409);
    await put(base + '/work-settings', { ...settings, harvestingEnabled: true, billProfile: {
      address: 'Test village', proprietor: 'Test proprietor', phone: '9000000000',
      devotionalHeading: 'Test heading', acknowledgmentEn: 'Test acknowledgment',
    } });
    await post(base + '/members', { phone: user.phone, role: 'staff' });
    await call('get', harvest + '/machines', staff).expect(403);
    const machine = await post(harvest + '/machines', { name: 'Harvester 01', rate: 250000 });
    const second = await post(harvest + '/machines', { name: 'Harvester 02', rate: 220000 });
    const other = await post('/businesses', { name: 'Separate harvesting ' + run });
    await put('/businesses/' + other._id + '/work-settings', { ...settings, harvestingEnabled: true });
    await post('/businesses/' + other._id + '/harvesting/works', {
      customer: 'Farmer A', date, machineId: machine._id, requestId: 'harvest-foreign-record',
    }, 404);
    const a = await post(harvest + '/works', { customer: 'Farmer A', date, machineId: machine._id, rate: 250000, saveCustomerRate: true, requestId: 'harvest-customer-a' });
    const b = await post(harvest + '/works', { customer: 'Farmer B', date, machineId: machine._id, requestId: 'harvest-customer-b' });
    const aPath = harvest + '/works/' + a._id;
    const bPath = harvest + '/works/' + b._id;
    const drawerId = (await get(base + '/drawers')).find(item => item.type === 'cash')._id;
    const categories = await get(base + '/categories');
    const payment = { kind: 'customer', date, amount: 100000, drawerId, categoryId: categories.find(item => item.name === 'Sales')._id, requestId: 'harvest-advance-1' };
    const advance = await post(aPath + '/payments', payment);
    expect((await post(aPath + '/payments', payment))._id).toBe(advance._id);
    const timed = (key, from, to, extra = {}) => ({
      date, startedAt: date + 'T' + from + ':00+05:30', endedAt: date + 'T' + to + ':00+05:30', requestId: key, ...extra,
    });
    await post(aPath + '/entries', timed('harvest-session-1', '10:00', '13:00', { agent: 'Agent', commissionRate: 20000 }));
    await post(aPath + '/entries', timed('harvest-session-2', '13:30', '16:00'));
    const attempts = await Promise.all([
      call('post', aPath + '/entries', token).send(timed('harvest-overlap-a', '16:30', '17:30')),
      call('post', bPath + '/entries', token).send(timed('harvest-overlap-b', '17:00', '18:00')),
    ]);
    expect(attempts.map(item => item.status).sort()).toEqual([201, 409]);
    const winner = attempts.find(item => item.status === 201).body.data;
    await call('delete', harvest + '/works/' + winner.workId + '/entries/' + winner._id, token).expect(200);
    await post(bPath + '/entries', timed('harvest-session-3', '16:00', '18:00'));
    const farmerBInvoicePreview = await get(bPath);
    expect(farmerBInvoicePreview.summary).toMatchObject({ minutes: 120, amount: 500000 });
    const daily = await get(harvest + '/works?date=' + date + '&machineId=' + machine._id);
    expect(daily.summary).toMatchObject({ customers: 2, minutes: 450, revenue: 1875000 });
    const farmerBInvoice = await post(bPath + '/invoice', {}, 200);
    expect(farmerBInvoice).toMatchObject({ minutes: 120, total: 500000, advance: 0, pending: 500000 });
    const expense = { date, machineId: machine._id, drawerId, categoryId: categories.find(item => item.name === 'Diesel')._id, amount: 500000, requestId: 'harvest-machine-expense' };
    expect((await post(harvest + '/expenses', expense))._id).toBe((await post(harvest + '/expenses', expense))._id);
    const invoice = await post(aPath + '/invoice', {}, 200);
    expect(invoice).toMatchObject({ minutes: 330, total: 1375000, advance: 100000, pending: 1275000,
      profile: { address: 'Test village', proprietor: 'Test proprietor', phone: '9000000000' } });
    await post(aPath + '/entries', { date, minutes: 60, requestId: 'harvest-closed-entry' }, 409);
    const later = await post(aPath + '/payments', { ...payment, date: tomorrow, amount: 200000, requestId: 'harvest-later-payment' });
    expect((await post(aPath + '/invoice', { discount: 10000 }, 200))).toEqual(invoice);
    expect((await get(aPath + '/invoice?language=te')).html).toContain(invoice.number);
    const today = await get(harvest + '/works?date=' + date + '&machineId=' + machine._id);
    expect(today.summary).toMatchObject({ customers: 2, minutes: 450, revenue: 1875000, received: 100000, expenses: 500000, commission: 60000, cashFlow: -400000 });
    expect(farmerBInvoice.number).not.toBe(invoice.number);
    const next = await get(harvest + '/works?date=' + tomorrow);
    expect(next.summary).toMatchObject({ revenue: 0, received: 200000 });
    await post(aPath + '/payments/' + later._id + '/reverse', { reason: 'Correcting the drawer' }, 200);
    expect((await get(aPath)).summary.received).toBe(100000);
    expect((await get(harvest + '/works?date=' + tomorrow)).summary.received).toBe(0);
    const farmer = await get(harvest + '/customers/' + a.customerId);
    expect(farmer).toMatchObject({ customer: { rate: 250000 }, outstanding: 1275000, total: 2 });
    const followingDay = shiftDay(tomorrow, 1);
    const followUp = await post(harvest + '/works', {
      customerId: a.customerId, date: tomorrow, machineId: second._id, requestId: 'harvest-customer-a-follow-up',
    });
    expect(followUp.rate).toBe(250000);
    const followUpPath = harvest + '/works/' + followUp._id;
    await post(followUpPath + '/entries', {
      date: tomorrow, startedAt: tomorrow + 'T23:00:00+05:30', endedAt: followingDay + 'T01:00:00+05:30',
      requestId: 'harvest-overnight-session',
    });
    await post(followUpPath + '/entries', {
      date: tomorrow, startedAt: tomorrow + 'T23:00:00+05:30', endedAt: followingDay + 'T01:00:00+05:30',
      machineId: machine._id, requestId: 'harvest-other-machine-session',
    });
    await post(followUpPath + '/payments', { ...payment, date: tomorrow, requestId: 'harvest-follow-up-advance' });
    const report = harvest + '/works?date=' + tomorrow;
    const all = await get(report);
    const primary = await get(report + '&machineId=' + second._id);
    const secondary = await get(report + '&machineId=' + machine._id);
    expect(all.summary).toMatchObject({ minutes: 120, revenue: 500000, received: 100000, outstanding: 900000 });
    for (const field of ['revenue', 'received', 'outstanding']) {
      expect(all.summary[field]).toBe(primary.summary[field] + secondary.summary[field]);
      expect(secondary.summary[field]).toBeGreaterThan(0);
    }
    const nextDay = await get(harvest + '/works?date=' + followingDay);
    expect(nextDay.summary).toMatchObject({ minutes: 120, revenue: 500000, received: 0 });
    expect(await get(harvest + '/customers/' + a.customerId)).toMatchObject({ outstanding: 2175000, total: 3 });
    expect((await get(base + '/works')).items).toEqual([]);
    await put(base + '/work-settings', { ...settings, harvestingEnabled: false });
    await call('get', aPath, token).expect(409);
    await put(base + '/work-settings', { ...settings, harvestingEnabled: true });
    expect((await get(aPath)).invoice.number).toBe(invoice.number);
  }, 60000);

  test('settles work atomically and preserves ledger history, balances, and permissions', async () => {
    const { token } = await register(6);
    const { token: staff, user } = await register(7);
    const { token: manager, user: managerUser } = await register(8);
    const created = await call('post', '/businesses', token).send({ name: 'Work test ' + run }).expect(201);
    const other = await call('post', '/businesses', token).send({ name: 'Isolation test ' + run }).expect(201);
    const businessId = created.body.data._id;
    const base = '/businesses/' + businessId;
    const collection = base + '/works';
    const today = dayKey();
    const fields = { name: 'Work test', customer: 'Test customer', startDate: today, rate: 300000 };
    await call('post', collection, token).send(fields).expect(409);
    await call('post', base + '/members', token).send({ phone: user.phone, role: 'staff' }).expect(201);
    await call('post', base + '/members', token).send({ phone: managerUser.phone, role: 'manager' }).expect(201);
    const settings = { enabled: true, defaultCalculationType: 'hourly' };
    await call('put', base + '/work-settings', manager).send(settings).expect(403);
    await call('put', base + '/work-settings', token).send(settings).expect(200);
    await call('get', collection, staff).expect(403);
    await call('get', collection, manager).expect(200);
    const direct = await call('post', collection, token).send(fields).expect(201);
    expect(direct.body.data).toMatchObject({ source: 'direct', calculationType: 'hourly' });
    const directPath = `${collection}/${direct.body.data._id}`;
    const entry = { date: today, units: '8.5', requestId: 'initial-entry-direct' };
    await call('post', directPath + '/entries', token).send(entry).expect(201);
    const data = await call('get', directPath, token).expect(200);
    expect(data.body.data.summary).toMatchObject({ units: 8.5, amount: 2550000, commission: 0, expenses: 0, cashFlow: 0 });
    await call('get', `/businesses/${other.body.data._id}/works/${direct.body.data._id}`, token).expect(404);

    const agentFields = { ...fields, calculationType: 'hourly', source: 'agent', agent: 'Test agent', commissionType: 'perUnit', commissionRate: 20000 };
    const agent = await call('post', collection, manager).send(agentFields).expect(201);
    const path = `${collection}/${agent.body.data._id}`;
    const drawers = (await call('get', base + '/drawers', token).expect(200)).body.data;
    const drawerId = drawers.find(drawer => drawer.type === 'cash')._id;
    const categories = (await call('get', base + '/categories', token).expect(200)).body.data;
    const income = categories.find(category => category.type === 'income')._id;
    const expense = categories.find(category => category.type === 'expense')._id;
    const balance = async () => (await call('get', `${base}/drawers/${drawerId}`, token).expect(200)).body.data.balance;
    const initial = { date: today, units: '10', requestId: 'initial-agent-entry', expenses: [
      { categoryId: expense, amount: 100000, paidAmount: 25000, drawerId },
      { categoryId: expense, amount: 450000 },
    ] };
    await call('post', path + '/entries', token).send({ ...initial, expenses: [{ ...initial.expenses[0], paidAmount: 200000 }] }).expect(409);
    expect(await balance()).toBe(0);
    const first = (await call('post', path + '/entries', token).send(initial).expect(201)).body.data;
    const replay = (await call('post', path + '/entries', token).send(initial).expect(201)).body.data;
    expect(replay._id).toBe(first._id);
    expect(await balance()).toBe(-25000);
    const second = (await call('post', path + '/entries', token).send({ date: today, units: '1.5', rate: 100000, commissionOverride: 0, requestId: 'second-agent-entry' }).expect(201)).body.data;
    await call('put', `${path}/entries/${second._id}`, token).send({ date: today, units: '2', rate: 100000, commissionOverride: 0, requestId: 'change-agent-entry', updatedAt: second.updatedAt }).expect(200);
    await call('put', `${path}/entries/${first._id}`, token).send({ ...initial, requestId: 'change-paid-entry', updatedAt: first.updatedAt }).expect(409);

    const payment = { kind: 'customer', amount: 1000000, categoryId: income, drawerId, date: today, requestId: 'customer-payment-one' };
    const received = await Promise.all([1, 2].map(() => call('post', path + '/payments', token).send(payment).expect(201)));
    expect(received[0].body.data._id).toBe(received[1].body.data._id);
    const transactionId = received[0].body.data._id;
    const ledgerPath = `${base}/transactions/${transactionId}`;
    expect((await call('get', ledgerPath, token).expect(200)).body.data.workPaymentId).toBe(transactionId);
    await call('delete', ledgerPath, token).expect(409);
    await call('put', ledgerPath, token).send({ ...payment, type: 'income' }).expect(409);
    await call('post', path + '/payments', token).send({ ...payment, requestId: 'excess-customer-payment', amount: 2300000 }).expect(409);
    await call('post', path + '/payments', token).send({ ...payment, entryId: first._id, kind: 'commission', categoryId: expense, amount: 50000, requestId: 'agent-partial-payment' }).expect(201);
    await call('post', path + '/payments', token).send({ ...payment, entryId: first._id, expenseId: first.expenses[0]._id, kind: 'expense', amount: 15000, requestId: 'work-expense-partial' }).expect(201);
    const summary = (await call('get', path, token).expect(200)).body.data;
    expect(summary).toMatchObject({ summary: { units: 12, amount: 3200000, commission: 200000, expenses: 550000, paid: 90000, cashFlow: 910000 }, entryTotal: 2, paymentTotal: 4 });
    expect(summary.paidByTarget[first._id]).toBe(50000);
    expect(await balance()).toBe(910000);

    await call('put', path, token).send({ ...agentFields, revision: summary.revision, status: 'completed' }).expect(200);
    await call('post', path + '/entries', token).send({ ...initial, requestId: 'after-completion-entry' }).expect(409);
    await call('post', path + '/payments', token).send({ ...payment, requestId: 'after-completion-payment', amount: 200000 }).expect(201);
    const completed = (await call('get', path, token).expect(200)).body.data;
    await call('put', path, token).send({ ...agentFields, revision: completed.revision, status: 'cancelled' }).expect(200);
    expect(await balance()).toBe(1110000);
    const correction = `${path}/payments/${transactionId}/reverse`;
    await call('post', correction, manager).send({ reason: 'Test correction' }).expect(403);
    await call('post', correction, token).send({ reason: 'Test correction' }).expect(200);
    await call('post', correction, token).send({ reason: 'Repeated request' }).expect(200);
    expect(await balance()).toBe(110000);
    await call('put', base + '/work-settings', token).send({ ...settings, enabled: false }).expect(200);
    const history = (await call('get', path, token).expect(200)).body.data;
    expect(history).toMatchObject({ status: 'cancelled', summary: { customerPending: 3000000, cashFlow: 110000 }, paymentTotal: 5 });
    expect(history.payments.find(item => item._id === transactionId)).toMatchObject({ reversalReason: 'Test correction' });
  }, 90000);
});
