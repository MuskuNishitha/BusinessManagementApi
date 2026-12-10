import mongoose from 'mongoose';
import { Customer, Machine } from '../models/Harvesting.js';
import User from '../models/User.js';
import Business from '../models/Business.js';
import Category from '../models/Category.js';
import Drawer from '../models/Drawer.js';
import Member from '../models/Member.js';
import Transaction from '../models/Transaction.js';
import Work, { WorkEntry, WorkPayment } from '../models/Work.js';

export async function connectDatabase(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  await Promise.all([User, Business, Category, Drawer, Member, Transaction, Customer, Machine, Work, WorkEntry, WorkPayment].map(model => model.init()));
}
