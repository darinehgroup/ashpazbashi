// The live connection, the sense of a lost one, and the time of the last update.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updatedLabel } from '../../web/src/format.ts';
import { createLive, REOPEN_MS, SILENCE_MS } from '../../web/src/live.ts';
import { BAR_DELAY_MS, cut, isDown, report } from '../../web/src/net.ts';

class FakeSource extends EventTarget {
  readyState = 0;
  closed = false;
  close() {
    this.closed = true;
  }
  send(type: string, data?: string) {
    this.dispatchEvent(Object.assign(new Event(type), { data }));
  }
}

function open(t: Parameters<NonNullable<Parameters<typeof test>[0]>>[0]) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sources: FakeSource[] = [];
  const heard: unknown[] = [];
  const live = createLive(
    { onChanged: (rev) => heard.push(rev), onOpen: () => heard.push('open'), onLost: () => heard.push('lost') },
    () => {
      sources.push(new FakeSource());
      return sources.at(-1) as unknown as EventSource;
    },
  );
  live.start();
  return { live, sources, heard };
}

test('the stream tells of changes, and is opened again after 40 silent seconds', (t) => {
  const { sources, heard, live } = open(t);
  assert.equal(SILENCE_MS, 40_000);
  sources[0]!.send('open');
  sources[0]!.send('changed', '{"rev":7}');
  assert.deepEqual(heard, ['open', 7]);

  t.mock.timers.tick(SILENCE_MS - 1);
  sources[0]!.send('changed', '{"rev":8}');
  t.mock.timers.tick(SILENCE_MS - 1);
  assert.equal(sources.length, 1);
  t.mock.timers.tick(1);
  assert.equal(sources.length, 2);
  assert.equal(sources[0]!.closed, true);

  live.stop();
  assert.equal(sources[1]!.closed, true);
  t.mock.timers.tick(SILENCE_MS * 2);
  assert.equal(sources.length, 2);
});

test('a stream that the browser gave up on is opened again after a moment', (t) => {
  const { sources, heard } = open(t);
  sources[0]!.readyState = 2;
  sources[0]!.send('error');
  assert.deepEqual(heard, ['lost']);
  t.mock.timers.tick(REOPEN_MS);
  assert.equal(sources.length, 2);
});

test('one lost request is not said at once, and the first answer ends it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  report(true);
  report(false);
  assert.equal(isDown(), true);
  assert.equal(cut(), null);
  t.mock.timers.tick(BAR_DELAY_MS - 1);
  assert.equal(cut(), null);
  t.mock.timers.tick(1);
  assert.equal(cut(), 'server');
  report(true);
  assert.equal(isDown(), false);
  assert.equal(cut(), null);
});

test('the time of the last update says as much of the date as is needed', () => {
  const zone = 'Asia/Tehran';
  // 28 December 2026, 14:32 in Tehran: 7 Dey 1405.
  const now = Date.UTC(2026, 11, 28, 11, 2);
  const day = 24 * 60 * 60 * 1000;
  assert.equal(updatedLabel(now, now, zone), 'امروز ۱۴:۳۲');
  assert.equal(updatedLabel(now - day, now, zone), 'دیروز ۱۴:۳۲');
  assert.equal(updatedLabel(now - 2 * day, now, zone), 'شنبه ۵ دی، ۱۴:۳۲');
  assert.equal(updatedLabel(now - 367 * day, now, zone), '۵ دی ۱۴۰۴، ۱۴:۳۲');
});
