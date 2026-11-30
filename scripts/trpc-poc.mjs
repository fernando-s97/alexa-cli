import console from 'node:console';
import assert from 'node:assert/strict';
import { initTRPC, TRPCError } from '@trpc/server';
import { z } from 'zod';

const input = z.strictObject({ device: z.string().min(1), volume: z.number().int().min(0).max(100) });
const output = z.object({ success: z.boolean() });
const t = initTRPC.context().meta().create();
let sessions = 0;
let effects = 0;
const guarded = t.procedure
  .meta({ permission: 'devices:write' })
  .input(input)
  .use(({ ctx, meta, input: validated, next }) => {
    if (!ctx.permissions.has(meta.permission) || validated.device !== 'Kitchen') {
      throw new TRPCError({ code: 'FORBIDDEN' });
    }
    sessions++;
    return next({ ctx: { session: 'fixture' } });
  })
  .output(output)
  .mutation(({ ctx }) => {
    assert.equal(ctx.session, 'fixture');
    effects++;
    return { success: true };
  });
const router = t.router({ setVolume: guarded });
const caller = t.createCallerFactory(router);
const allowed = caller({ permissions: new Set(['devices:write']) });
const denied = caller({ permissions: new Set() });
await assert.rejects(() => allowed.setVolume({ device: 'Kitchen', volume: 101 }), { code: 'BAD_REQUEST' });
await assert.rejects(() => denied.setVolume({ device: 'Kitchen', volume: 30 }), { code: 'FORBIDDEN' });
await assert.rejects(() => allowed.setVolume({ device: 'Other', volume: 30 }), { code: 'FORBIDDEN' });
assert.equal(sessions, 0);
assert.equal(effects, 0);
assert.deepEqual(await allowed.setVolume({ device: 'Kitchen', volume: 30 }), { success: true });
assert.equal(sessions, 1);
assert.equal(effects, 1);
console.log('tRPC local caller PoC passed: validated input, policy, session and effect; no listener.');
