# Event Booking API

![CI](https://github.com/PetreCostin/express-event-booking-api/actions/workflows/ci.yml/badge.svg)

A REST API for booking seats at events, built with **Express 5 + TypeScript**. The domain is small on purpose. The focus is on **API design practices** that production APIs need and tutorials usually skip.

## Highlights

| Practice | How it works here |
| --- | --- |
| **Idempotency keys** | `POST` with `Idempotency-Key` stores the first response. A retry after a network failure returns the same booking instead of booking twice. Reusing a key with a different body returns `422` |
| **No overbooking** | Seats are reserved with one atomic `UPDATE ... WHERE booked + n <= capacity` inside a transaction. A test sends 8 parallel requests for 5 seats |
| **ETags and conditional requests** | `GET` returns `ETag: "v3"`. `If-None-Match` gives `304 Not Modified`. `PATCH` with `If-Match` prevents lost updates (`412 Precondition Failed`) |
| **Cursor pagination** | Opaque keyset cursors (`starts_at, id`) stay fast on large tables and never skip or repeat rows |
| **RFC 7807 errors** | Every error is `application/problem+json` with `title`, `detail`, `instance`, `requestId` and field-level validation errors |
| **Request tracing** | `X-Request-Id` is reused or generated, echoed back and written to structured JSON logs |
| **Security basics** | Constant-time API-key comparison, per-IP rate limiting (`RateLimit` headers), 100 KB body limit, no `X-Powered-By` |
| **Contract first** | OpenAPI 3.1 spec, with Swagger UI at `/docs` |

## Tech stack

Node.js 22 · Express 5 · TypeScript (strict) · Zod · SQLite (`node:sqlite`, built in, no native build) · Vitest · Supertest · Docker

## Getting started

```bash
npm install
ADMIN_API_KEY=change-me-to-a-long-secret npm run dev
```

Open http://localhost:3000/docs.

```bash
# create an event (admin)
curl -X POST localhost:3000/events -H "X-API-Key: change-me-to-a-long-secret" \
  -H "Content-Type: application/json" \
  -d '{"title":"JSConf","venue":"Bucharest","startsAt":"2027-05-01T09:00:00Z","capacity":200}'

# book seats safely (retrying this exact command will not double-book)
curl -X POST localhost:3000/events/<id>/bookings -H "Idempotency-Key: 7f9c2a" \
  -H "Content-Type: application/json" -d '{"customerEmail":"ana@example.com","seats":2}'
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `ADMIN_API_KEY` | (required) | Key for event write operations, at least 16 characters |
| `PORT` | `3000` | HTTP port |
| `DATABASE_PATH` | `events.db` | SQLite file (`:memory:` for a throwaway database) |
| `RATE_LIMIT_PER_MINUTE` | `300` | Requests per minute per IP |

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/events?limit=&cursor=&from=&q=` | Cursor-paginated list |
| POST | `/events` | Admin |
| GET | `/events/{id}` | ETag / 304 |
| PATCH | `/events/{id}` | Admin, optional `If-Match` |
| DELETE | `/events/{id}` | Admin, only without confirmed bookings |
| POST | `/events/{id}/bookings` | `Idempotency-Key` supported |
| GET | `/bookings/{id}` | |
| POST | `/bookings/{id}/cancel` | Releases the seats |
| GET | `/health`, `/openapi.json`, `/docs` | |

## Project structure

```
src/
  app.ts          builds the Express app (middleware order, routes, error handling)
  server.ts       config from env, graceful shutdown
  routes.ts       HTTP layer: parsing, status codes, headers
  repository.ts   SQL, transactions, business rules
  middleware.ts   request id, logging, API key, idempotency
  schemas.ts      Zod validation
  errors.ts       ApiError and the RFC 7807 error handler
  pagination.ts   opaque cursor encoding
openapi.yaml      API contract
tests/            21 HTTP tests with an in-memory database
```

## Testing

```bash
npm test
npm run typecheck
```

## License

MIT
