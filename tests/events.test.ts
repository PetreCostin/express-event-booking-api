import { describe, expect, it } from 'vitest';
import { API_KEY, setup } from './helpers.js';

describe('events', () => {
  it('creates an event and returns Location and ETag headers', async () => {
    const { api, inDays } = setup();
    const res = await api
      .post('/events')
      .set('X-API-Key', API_KEY)
      .send({ title: 'Devfest', venue: 'Cluj', startsAt: inDays(10), capacity: 100 });

    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/events/${res.body.id}`);
    expect(res.headers.etag).toBe('"v1"');
    expect(res.body).toMatchObject({ title: 'Devfest', seatsAvailable: 100, version: 1 });
  });

  it('requires an API key for writes', async () => {
    const { api, inDays } = setup();
    const body = { title: 'x', venue: 'y', startsAt: inDays(1), capacity: 1 };

    expect((await api.post('/events').send(body)).status).toBe(401);
    expect((await api.post('/events').set('X-API-Key', 'wrong').send(body)).status).toBe(401);
  });

  it('returns RFC 7807 validation errors', async () => {
    const { api } = setup();
    const res = await api
      .post('/events')
      .set('X-API-Key', API_KEY)
      .send({ title: '', venue: 'v', startsAt: '2001-01-01T00:00:00Z', capacity: 0 });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body.title).toBe('Validation Failed');
    const paths = res.body.errors.map((e: { path: string }) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['title', 'startsAt', 'capacity']));
  });

  it('answers 304 when the ETag still matches', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent();

    const first = await api.get(`/events/${event.id}`);
    const second = await api.get(`/events/${event.id}`).set('If-None-Match', first.headers.etag!);
    expect(second.status).toBe(304);
  });

  it('uses If-Match for optimistic concurrency', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent();

    const ok = await api
      .patch(`/events/${event.id}`)
      .set('X-API-Key', API_KEY)
      .set('If-Match', '"v1"')
      .send({ title: 'Renamed' });
    expect(ok.status).toBe(200);
    expect(ok.headers.etag).toBe('"v2"');

    const stale = await api
      .patch(`/events/${event.id}`)
      .set('X-API-Key', API_KEY)
      .set('If-Match', '"v1"')
      .send({ title: 'Lost update' });
    expect(stale.status).toBe(412);
  });

  it('paginates with an opaque cursor in start-date order', async () => {
    const { api, createEvent, inDays } = setup();
    for (const day of [5, 1, 3, 2, 4]) {
      await createEvent({ title: `Day ${day}`, startsAt: inDays(day) });
    }

    const titles: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await api.get('/events').query({ limit: 2, ...(cursor ? { cursor } : {}) });
      titles.push(...res.body.data.map((e: { title: string }) => e.title));
      cursor = res.body.nextCursor;
    } while (cursor);

    expect(titles).toEqual(['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5']);
  });

  it('rejects a tampered cursor', async () => {
    const { api } = setup();
    expect((await api.get('/events?cursor=garbage')).status).toBe(400);
  });

  it('searches by title or venue', async () => {
    const { api, createEvent } = setup();
    await createEvent({ title: 'React Day', venue: 'Iasi' });
    await createEvent({ title: 'Go Meetup', venue: 'Timisoara' });

    const res = await api.get('/events?q=timis');
    expect(res.body.data.map((e: { title: string }) => e.title)).toEqual(['Go Meetup']);
  });

  it('refuses to shrink capacity below booked seats', async () => {
    const { api, createEvent } = setup();
    const event = await createEvent({ capacity: 5 });
    await api.post(`/events/${event.id}/bookings`).send({ customerEmail: 'a@b.ro', seats: 4 });

    const res = await api.patch(`/events/${event.id}`).set('X-API-Key', API_KEY).send({ capacity: 3 });
    expect(res.status).toBe(409);
  });

  it('returns a problem response for unknown routes and events', async () => {
    const { api } = setup();
    expect((await api.get('/nope')).status).toBe(404);
    const res = await api.get('/events/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.requestId).toBeTruthy();
  });

  it('propagates X-Request-Id', async () => {
    const { api } = setup();
    const res = await api.get('/health').set('X-Request-Id', 'trace-123');
    expect(res.headers['x-request-id']).toBe('trace-123');
  });

  it('rate limits per client', async () => {
    const { api } = setup({ rateLimitPerMinute: 2 });
    await api.get('/health');
    await api.get('/health');
    const res = await api.get('/health');
    expect(res.status).toBe(429);
    expect(res.headers['ratelimit']).toBeDefined();
  });
});
