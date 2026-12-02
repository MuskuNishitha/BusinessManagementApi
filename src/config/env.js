import { config } from 'dotenv';

config({ path: new URL('../../.env', import.meta.url), quiet: true });

export function readEnv() {
  const { MONGO_URI, JWT_SECRET, PORT = '5000' } = process.env;
  if (!/^mongodb(?:\+srv)?:\/\//.test(MONGO_URI ?? '')) {
    throw new Error('Set MONGO_URI to a MongoDB connection URI.');
  }
  if (!JWT_SECRET || JWT_SECRET.length < 32 || JWT_SECRET.startsWith('replace-with-')) {
    throw new Error('Set JWT_SECRET to a random secret of at least 32 characters.');
  }
  if (!/^\d+$/.test(PORT) || Number(PORT) < 1 || Number(PORT) > 65535) {
    throw new Error('Set PORT to a number between 1 and 65535.');
  }
  return { mongoUri: MONGO_URI, jwtSecret: JWT_SECRET, port: Number(PORT) };
}
