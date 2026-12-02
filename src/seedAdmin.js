import mongoose from 'mongoose';
import { connectDatabase } from './config/database.js';
import { readEnv } from './config/env.js';
import { seedAdmin, validateAdminSeed } from './services/adminSeed.js';

try {
  const account = validateAdminSeed(process.env);
  const { mongoUri } = readEnv();
  try {
    await connectDatabase(mongoUri);
  } catch (error) {
    throw new Error('MongoDB connection or index initialization failed.', { cause: error });
  }
  console.log(await seedAdmin(account) ? 'Administrator created.' : 'Administrator already exists.');
} catch (error) {
  console.error(error.name === 'Error' ? error.message : 'Administrator creation failed.');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
