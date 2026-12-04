import { z } from 'zod';

export const deviceNameInput = z.string()
  .refine(value => !/\p{C}/u.test(value), 'Device name must not contain control characters')
  .trim().min(1).max(64);
