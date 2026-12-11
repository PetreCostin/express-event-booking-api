import { z } from 'zod';

const futureDate = z
  .string()
  .datetime({ offset: true })
  .refine((value) => new Date(value).getTime() > Date.now(), 'must be in the future');

export const createEventSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).default(''),
  venue: z.string().trim().min(1).max(200),
  startsAt: futureDate,
  capacity: z.number().int().min(1).max(100_000),
});

export const updateEventSchema = createEventSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);

export const listEventsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  q: z.string().trim().max(100).optional(),
});

export const createBookingSchema = z.object({
  customerEmail: z.string().trim().toLowerCase().email(),
  seats: z.number().int().min(1).max(10),
});

export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type CreateBookingInput = z.infer<typeof createBookingSchema>;
