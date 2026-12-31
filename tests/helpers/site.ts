// The built pages in dist/web, given out as any host for static files does it, and an AI that only pretends.
import { createServer, type RequestListener } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import type { TestContext } from 'node:test';

const ROOT = join(import.meta.dirname, '../../dist/web');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

async function listen(t: TestContext, listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const stop = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  t.after(stop);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop };
}

/** npm run test:e2e builds the pages first. */
export function startSite(t: TestContext, root = ROOT) {
  return listen(t, async (request, response) => {
    const { pathname } = new URL(request.url!, 'http://site');
    const file = normalize(pathname === '/' ? '/index.html' : decodeURIComponent(pathname));
    try {
      const body = await readFile(join(root, file));
      response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
}

type Asked = { key: string | undefined; model: string; text: string; images: number };
type Answer = { status?: number; body: unknown };

/** Speaks as an OpenAI compatible service does. answer gets each question, and gives what the model says. */
export async function startAi(t: TestContext, answer: (asked: Asked) => Answer | Promise<Answer>) {
  const asked: Asked[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  const { url } = await listen(t, async (request, response) => {
    if (request.method === 'OPTIONS') return void response.writeHead(204, cors).end();
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const { model, messages } = JSON.parse(Buffer.concat(parts).toString()) as {
      model: string;
      messages: { content: string | { type: string; text?: string }[] }[];
    };
    const contents = messages.flatMap(({ content }) => (typeof content === 'string' ? [{ type: 'text', text: content }] : content));
    const question: Asked = {
      key: request.headers.authorization?.replace('Bearer ', ''),
      model,
      text: contents.flatMap(({ text }) => text ?? []).join('\n'),
      images: contents.filter(({ type }) => type === 'image_url').length,
    };
    asked.push(question);
    const { status = 200, body } = await answer(question);
    const content = typeof body === 'string' ? body : JSON.stringify(body);
    const reply = status === 200 ? { choices: [{ message: { content }, finish_reason: 'stop' }] } : body;
    response.writeHead(status, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(reply));
  });
  return { url: `${url}/v1`, asked };
}
