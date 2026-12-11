import { describe, expect, it } from 'vitest';
import { API_KEY, setup } from './helpers.js';

const booking = (seats: number, email = 'ana@example.com') => ({ customerEmail: email, seats });

describe('bookings', () => {
  it('books seats and reduces availability', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent({ capacity: 10 });

    const res = await api.post(`/events/${event.id}/bookings`).send(booking(3, 'Ana@Example.com'));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ eventId: event.id, seats: 3, status: 'confirmed', customerEmail: 'ana@example.com' });

    const after = await api.get(`/events/${event.id}`);
    expect(after.body.seatsAvailable).toBe(7);
  });

  it('never overbooks', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent({ capacity: 5 });

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => api.post(`/events/${event.id}/bookings`).send(booking(1, `u${i}@x.ro`))),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s === 409)).toHaveLength(3);

    const sold = await api.post(`/events/${event.id}/bookings`).send(booking(1));
    expect(sold.body).toMatchObject({ title: 'Not Enough Seats', seatsAvailable: 0 });
  });

  it('replays the original response for a repeated Idempotency-Key', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent({ capacity: 10 });
    const send = () =>
      api.post(`/events/${event.id}/bookings`).set('Idempotency-Key', 'order-42').send(booking(2));

    const first = await send();
    const retry = await send();

    expect(retry.status).toBe(201);
    expect(retry.body.id).toBe(first.body.id);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect((await api.get(`/events/${event.id}`)).body.seatsAvailable).toBe(8); // booked once
  });

  it('rejects an Idempotency-Key reused with a different body', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent();
    await api.post(`/events/${event.id}/bookings`).set('Idempotency-Key', 'k1').send(booking(1));

    const res = await api.post(`/events/${event.id}/bookings`).set('Idempotency-Key', 'k1').send(booking(2));
    expect(res.status).toBe(422);
  });

  it('cancels a booking and releases the seats', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent({ capacity: 4 });
    const { body } = await api.post(`/events/${event.id}/bookings`).send(booking(4));

    const cancelled = await api.post(`/bookings/${body.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect((await api.get(`/events/${event.id}`)).body.seatsAvailable).toBe(4);

    expect((await api.post(`/bookings/${body.id}/cancel`)).status).toBe(409);
  });

  it('validates the booking request', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent();
    const res = await api.post(`/events/${event.id}/bookings`).send({ customerEmail: 'nope', seats: 50 });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveLength(2);
  });

  it('returns 400 for malformed JSON', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent();
    const res = await api
      .post(`/events/${event.id}/bookings`)
      .set('Content-Type', 'application/json')
      .send('{"seats": ');
    expect(res.status).toBe(400);
    expect(res.body.title).toBe('Malformed JSON');
  });

  it('cannot delete an event with confirmed bookings', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent();
    const { body } = await api.post(`/events/${event.id}/bookings`).send(booking(1));

    expect((await api.delete(`/events/${event.id}`).set('X-API-Key', API_KEY)).status).toBe(409);
    await api.post(`/bookings/${body.id}/cancel`);
    expect((await api.delete(`/events/${event.id}`).set('X-API-Key', API_KEY)).status).toBe(204);
  });

  it('returns 404 for unknown bookings', async () => {
    const { api } = setup();
    expect((await api.get('/bookings/unknown')).status).toBe(404);
  });
});
