import { Router, type Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { ApiError } from './errors.js';
import { idempotency, requireApiKey } from './middleware.js';
import { decodeCursor, encodeCursor } from './pagination.js';
import { BookingRepository, EventRepository, type EventDto } from './repository.js';
import { createBookingSchema, createEventSchema, listEventsQuery, updateEventSchema } from './schemas.js';

const etagOf = (event: EventDto) => `"v${event.version}"`;

function sendEvent(res: Response, event: EventDto, status = 200) {
  // Express compares this ETag with If-None-Match and answers 304 automatically.
  res.status(status).set('ETag', etagOf(event)).json(event);
}

/** Parses If-Match: "v3" -> 3. */
function expectedVersion(header: string | undefined): number | undefined {
  if (!header) return undefined;
  const match = /^"v(\d+)"$/.exec(header.trim());
  if (!match) throw new ApiError(400, 'Bad Request', 'If-Match must be an ETag returned by this API');
  return Number(match[1]);
}

export function eventRoutes(db: DatabaseSync, adminApiKey: string): Router {
  const events = new EventRepository(db);
  const bookings = new BookingRepository(db, events);
  const admin = requireApiKey(adminApiKey);
  const router = Router();

  router.get('/', (req, res) => {
    const query = listEventsQuery.parse(req.query);
    const page = events.list({
      limit: query.limit,
      from: query.from,
      q: query.q,
      cursor: query.cursor ? decodeCursor(query.cursor) : undefined,
    });
    res.json({ data: page.data, nextCursor: page.next ? encodeCursor(page.next) : null });
  });

  router.get('/:id', (req, res) => {
    sendEvent(res, events.get(req.params.id));
  });

  router.post('/', admin, (req, res) => {
    const event = events.create(createEventSchema.parse(req.body));
    res.location(`/events/${event.id}`);
    sendEvent(res, event, 201);
  });

  router.patch('/:id', admin, (req, res) => {
    const input = updateEventSchema.parse(req.body);
    const event = events.update(req.params.id, input, expectedVersion(req.get('if-match')));
    sendEvent(res, event);
  });

  router.delete('/:id', admin, (req, res) => {
    events.delete(req.params.id);
    res.status(204).end();
  });

  router.post('/:id/bookings', idempotency(db), (req, res) => {
    const booking = bookings.create(req.params.id, createBookingSchema.parse(req.body));
    res.status(201).location(`/bookings/${booking.id}`).json(booking);
  });

  return router;
}

export function bookingRoutes(db: DatabaseSync): Router {
  const bookings = new BookingRepository(db, new EventRepository(db));
  const router = Router();

  router.get('/:id', (req, res) => {
    res.json(bookings.get(req.params.id));
  });

  router.post('/:id/cancel', idempotency(db), (req, res) => {
    res.json(bookings.cancel(req.params.id));
  });

  return router;
}
