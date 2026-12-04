import { z } from 'zod';

export const deviceNameInput = z.string().trim().min(1).max(64)
  .refine(value => !/\p{C}/u.test(value), 'Device name must not contain control characters');
