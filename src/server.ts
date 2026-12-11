import { createApp } from './app.js';
import { openDatabase } from './db.js';

const port = Number(process.env.PORT ?? 3000);
const adminApiKey = process.env.ADMIN_API_KEY;

if (!adminApiKey || adminApiKey.length < 16) {
  console.error('ADMIN_API_KEY must be set to at least 16 characters');
  process.exit(1);
}

const db = openDatabase(process.env.DATABASE_PATH ?? 'events.db');
const app = createApp({
  db,
  adminApiKey,
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300),
  logRequests: true,
});

const server = app.listen(port, () => {
  console.log(JSON.stringify({ level: 'info', msg: `listening on http://localhost:${port}` }));
});

function shutdown(signal: string) {
  console.log(JSON.stringify({ level: 'info', msg: `${signal} received, shutting down` }));
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
