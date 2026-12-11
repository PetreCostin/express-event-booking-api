import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { transaction } from './db.js';
import { ApiError } from './errors.js';
import type { Cursor } from './pagination.js';
import type { CreateBookingInput, CreateEventInput, UpdateEventInput } from './schemas.js';

interface EventRow {
  id: string;
  title: string;
  description: string;
  venue: string;
  starts_at: string;
  capacity: number;
  booked: number;
  version: number;
  created_at: string;
  updated_at: string;
}

interface BookingRow {
  id: string;
  event_id: string;
  customer_email: string;
  seats: number;
  status: 'confirmed' | 'cancelled';
  created_at: string;
}

export interface EventDto {
  id: string;
  title: string;
  description: string;
  venue: string;
  startsAt: string;
  capacity: number;
  seatsAvailable: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BookingDto {
  id: string;
  eventId: string;
  customerEmail: string;
  seats: number;
  status: 'confirmed' | 'cancelled';
  createdAt: string;
}

const toEvent = (r: EventRow): EventDto => ({
  id: r.id,
  title: r.title,
  description: r.description,
  venue: r.venue,
  startsAt: r.starts_at,
  capacity: r.capacity,
  seatsAvailable: r.capacity - r.booked,
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toBooking = (r: BookingRow): BookingDto => ({
  id: r.id,
  eventId: r.event_id,
  customerEmail: r.customer_email,
  seats: r.seats,
  status: r.status,
  createdAt: r.created_at,
});

const iso = (value: string) => new Date(value).toISOString();
const now = () => new Date().toISOString();

export class EventRepository {
  private readonly findStmt: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    this.findStmt = db.prepare('SELECT * FROM events WHERE id = ?');
  }

  find(id: string): EventDto | undefined {
    const row = this.findStmt.get(id) as EventRow | undefined;
    return row && toEvent(row);
  }

  get(id: string): EventDto {
    const event = this.find(id);
    if (!event) throw ApiError.notFound('Event', id);
    return event;
  }

  list(opts: { limit: number; cursor?: Cursor; from?: string; q?: string }) {
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (opts.from) {
      where.push('starts_at >= ?');
      params.push(iso(opts.from));
    }
    if (opts.q) {
      where.push('(title LIKE ? OR venue LIKE ?)');
      params.push(`%${opts.q}%`, `%${opts.q}%`);
    }
    if (opts.cursor) {
      where.push('(starts_at > ? OR (starts_at = ? AND id > ?))');
      params.push(opts.cursor.startsAt, opts.cursor.startsAt, opts.cursor.id);
    }

    const sql = `SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY starts_at, id LIMIT ?`;
    // Fetch one extra row to know whether another page exists.
    const rows = this.db.prepare(sql).all(...params, opts.limit + 1) as unknown as EventRow[];

    const hasMore = rows.length > opts.limit;
    const page = rows.slice(0, opts.limit).map(toEvent);
    const last = page.at(-1);
    const next: Cursor | undefined = hasMore && last ? { startsAt: last.startsAt, id: last.id } : undefined;
    return { data: page, next };
  }

  create(input: CreateEventInput): EventDto {
    const id = randomUUID();
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO events (id, title, description, venue, starts_at, capacity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.title, input.description, input.venue, iso(input.startsAt), input.capacity, ts, ts);
    return this.get(id);
  }

  /** Updates an event. If expectedVersion is given, the update only applies to that version. */
  update(id: string, input: UpdateEventInput, expectedVersion?: number): EventDto {
    return transaction(this.db, () => {
      const current = this.get(id);
      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        throw new ApiError(412, 'Precondition Failed', 'The event was modified since you last read it');
      }
      const booked = current.capacity - current.seatsAvailable;
      if (input.capacity !== undefined && input.capacity < booked) {
        throw ApiError.conflict(`Capacity cannot be lower than the ${booked} seats already booked`);
      }

      const next = { ...current, ...input };
      this.db
        .prepare(
          `UPDATE events SET title = ?, description = ?, venue = ?, starts_at = ?, capacity = ?,
                  version = version + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(next.title, next.description, next.venue, iso(next.startsAt), next.capacity, now(), id);
      return this.get(id);
    });
  }

  delete(id: string): void {
    transaction(this.db, () => {
      this.get(id);
      const active = this.db
        .prepare("SELECT COUNT(*) AS n FROM bookings WHERE event_id = ? AND status = 'confirmed'")
        .get(id) as { n: number };
      if (active.n > 0) {
        throw ApiError.conflict('Cannot delete an event that has confirmed bookings');
      }
      this.db.prepare('DELETE FROM bookings WHERE event_id = ?').run(id);
      this.db.prepare('DELETE FROM events WHERE id = ?').run(id);
    });
  }
}

export class BookingRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly events: EventRepository,
  ) {}

  get(id: string): BookingDto {
    const row = this.db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as BookingRow | undefined;
    if (!row) throw ApiError.notFound('Booking', id);
    return toBooking(row);
  }

  create(eventId: string, input: CreateBookingInput): BookingDto {
    return transaction(this.db, () => {
      const event = this.events.get(eventId);
      if (new Date(event.startsAt).getTime() <= Date.now()) {
        throw ApiError.conflict('This event has already started');
      }

      // Atomic check-and-reserve: the WHERE clause makes overbooking impossible,
      // even with many concurrent requests.
      const reserved = this.db
        .prepare(
          `UPDATE events SET booked = booked + ?, version = version + 1, updated_at = ?
           WHERE id = ? AND booked + ? <= capacity`,
        )
        .run(input.seats, now(), eventId, input.seats);

      if (reserved.changes === 0) {
        throw new ApiError(409, 'Not Enough Seats', `Only ${event.seatsAvailable} seats are available`, {
          seatsAvailable: event.seatsAvailable,
        });
      }

      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO bookings (id, event_id, customer_email, seats, status, created_at)
           VALUES (?, ?, ?, ?, 'confirmed', ?)`,
        )
        .run(id, eventId, input.customerEmail, input.seats, now());
      return this.get(id);
    });
  }

  cancel(id: string): BookingDto {
    return transaction(this.db, () => {
      const booking = this.get(id);
      if (booking.status === 'cancelled') {
        throw ApiError.conflict('This booking is already cancelled');
      }
      this.db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(id);
      this.db
        .prepare('UPDATE events SET booked = booked - ?, version = version + 1, updated_at = ? WHERE id = ?')
        .run(booking.seats, now(), booking.eventId);
      return this.get(id);
    });
  }
}
