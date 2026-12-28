import type { OutgoingHttpHeaders } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.ts';

export function streamRoutes(api: FastifyInstance, { streams }: AppContext) {
  // A HEAD request would open a stream that nobody reads.
  api.get('/stream', { exposeHeadRoute: false }, (request, reply) => {
    reply.header('content-type', 'text/event-stream');
    // no-store as everywhere under /api; no-cache is what proxies look for in a stream.
    reply.header('cache-control', 'no-cache, no-store');
    reply.header('x-accel-buffering', 'no');
    // From here on the answer belongs to the streams, not to Fastify.
    reply.hijack();
    reply.raw.writeHead(200, reply.getHeaders() as OutgoingHttpHeaders);
    streams.open(request.session!, reply.raw);
  });
}
