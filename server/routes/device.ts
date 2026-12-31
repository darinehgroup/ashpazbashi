import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DeviceReport } from '../../core/api.ts';
import { assertAllowed, readSession } from '../auth.ts';
import { parseBody } from '../errors.ts';
import type { Shared } from '../homes.ts';

/** A device that has never been here before is made in the database; one address cannot make them without end. */
const NEW_DEVICES_OF_ADDRESS = 200;

const deviceBody = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['web', 'pwa', 'android']),
  version: z.string().regex(/^[\w.+-]{1,40}$/),
}) satisfies z.ZodType<DeviceReport>;

/** Counts the devices, for the panel of the owner. The id is made up by the device and says nothing about it. */
export function deviceRoutes(api: FastifyInstance, shared: Shared) {
  const { central, clock, limiter } = shared;

  api.post('/device', { logLevel: 'warn' }, (request, reply) => {
    const device = parseBody(deviceBody, request.body);
    const session = readSession(shared, request, reply);
    const homeId = session?.home.homeId ?? null;
    const accountId = (session && central.findAccountOf(session.home.homeId, session.member.id)?.id) ?? null;
    if (!central.hasDevice(device.id)) {
      const key = `device:${request.ip}`;
      assertAllowed(shared, reply, key, NEW_DEVICES_OF_ADDRESS);
      limiter.fail(key);
    }
    central.tx(() => central.deviceSeen({ ...device, accountId, homeId }, clock.now()));
    return { ok: true };
  });
}
