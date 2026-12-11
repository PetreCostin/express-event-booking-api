import request from 'supertest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

export const API_KEY = 'test-admin-key-1234567890';

export function setup(options: { rateLimitPerMinute?: number } = {}) {
  const app = createApp({ db: openDatabase(':memory:'), adminApiKey: API_KEY, ...options });
  const api = request(app);

  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

  async function createEvent(overrides: Record<string, unknown> = {}) {
    const res = await api
      .post('/events')
      .set('X-API-Key', API_KEY)
      .send({ title: 'JSConf Bucharest', venue: 'Palace Hall', startsAt: inDays(30), capacity: 10, ...overrides });
    if (res.status !== 201) throw new Error(`createEvent failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as { id: string; version: number; seatsAvailable: number };
  }

  return { app, api, createEvent, inDays };
}
