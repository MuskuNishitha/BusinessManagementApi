import { createWriteStream, mkdirSync } from 'node:fs';
import mongoose from 'mongoose';
import createApp from './app.js';
import { readEnv } from './config/env.js';
import { connectDatabase } from './config/database.js';

async function start() {
  const { mongoUri, jwtSecret, port } = readEnv();
  try {
    await connectDatabase(mongoUri);
  } catch (error) {
    throw new Error(`MongoDB connection or index initialization failed (${error.code ?? error.name}).`, { cause: error });
  }
  const logDirectory = new URL('../logs/', import.meta.url);
  mkdirSync(logDirectory, { recursive: true });
  const logStream = createWriteStream(new URL('access.log', logDirectory), { flags: 'a' });
  logStream.on('error', error => console.error('Access log unavailable (%s)', error.code));
  const server = createApp({ jwtSecret, logStream }).listen(port, () => {
    console.log('API listening on port %d', port);
  });
  server.on('error', async error => {
    console.error('HTTP server failed (%s)', error.code);
    logStream.end();
    await mongoose.disconnect();
    process.exitCode = 1;
  });
}

start().catch(async error => {
  console.error(error.message);
  await mongoose.disconnect();
  process.exitCode = 1;
});
