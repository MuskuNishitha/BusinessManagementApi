import express from 'express';
import createApp from './src/app.js';
import { connectDatabase } from './src/config/database.js';
import { readEnv } from './src/config/env.js';

const { mongoUri, jwtSecret } = readEnv();
const app = express();
let databaseConnection;

app.use(async (req, res, next) => {
  databaseConnection ??= connectDatabase(mongoUri).then(() => true).catch(error => {
    databaseConnection = undefined;
    console.error('MongoDB initialization failed (%s)', error.code ?? error.name);
    return false;
  });
  if (!(await databaseConnection)) {
    return res.status(503).json({ success: false, message: 'Database unavailable.' });
  }
  next();
});

app.use(createApp({ jwtSecret, logStream: process.stdout }));

export default app;
