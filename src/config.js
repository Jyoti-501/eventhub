// Loads .env and validates the settings that must exist. Required first by everything else.
require('dotenv').config();

const isProd = process.env.NODE_ENV === 'production';

if (!process.env.JWT_SECRET) {
  if (isProd) {
    throw new Error('JWT_SECRET is required in production. Set it in your environment.');
  }
  process.env.JWT_SECRET = 'dev-only-secret-change-me';
  console.warn('[config] JWT_SECRET not set - using an insecure development default.');
}

module.exports = {
  isProd,
  isTest: process.env.NODE_ENV === 'test',
  port: Number(process.env.PORT) || 3000,
  baseUrl: (process.env.BASE_URL || '').replace(/\/$/, ''),
};
