import type { ServerResponse } from 'node:http';
import type { Changed, Member } from '../core/api.ts';
import type { Clock } from './clock.ts';
import type { Db } from './db.ts';

const MAX_PER_MEMBER = 5;
const BEAT_MS = 25 * 1000;

/** Who listens. */
type Session = { tokenHash: string; member: Member };

type Stream = {
  session: Session;
  response: ServerResponse;
  /** The last rev it was told. */
  rev: number;
  beat: NodeJS.Timeout;
};

export type Streams = ReturnType<typeof createStreams>;

/** The open answers of GET /api/stream. They only tell that something changed, never what. */
export function createStreams(db: Db, clock: Clock) {
  // The oldest comes first.
  const streams = new Set<Stream>();

  function write(stream: Stream, text: string) {
    // False means that the device has not been reading for a long time, or is gone.
    if (!stream.response.write(text)) close(stream);
  }

  function tell(stream: Stream, rev: number) {
    if (rev <= stream.rev) return;
    stream.rev = rev;
    write(stream, `event: changed\ndata: ${JSON.stringify({ rev } satisfies Changed)}\n\n`);
  }

  /** Keeps the connection open, and ends it when the session has run out in the meantime. */
  function beat(stream: Stream) {
    const row = db.getSession(stream.session.tokenHash);
    if (!row || row.expires_at <= clock.now()) close(stream);
    else write(stream, ':\n\n');
  }

  function close(stream: Stream) {
    forget(stream);
    // end() would wait for a device that does not read, and hold up the shutdown.
    if (stream.response.writableLength > 0) stream.response.destroy();
    else stream.response.end();
  }

  function forget(stream: Stream) {
    clearInterval(stream.beat);
    streams.delete(stream);
  }

  function closeWhere(matches: (session: Session) => boolean) {
    for (const stream of [...streams]) if (matches(stream.session)) close(stream);
  }

  return {
    /** Takes over a response whose headers are written, and tells it the current rev. */
    open(session: Session, response: ServerResponse) {
      const mine = [...streams].filter((other) => other.session.member.id === session.member.id);
      if (mine.length >= MAX_PER_MEMBER) close(mine[0]!);
      const stream: Stream = { session, response, rev: -1, beat: setInterval(() => beat(stream), BEAT_MS) };
      streams.add(stream);
      response.on('close', () => forget(stream));
      tell(stream, db.getRev());
    },
    /** Call it after the commit of every transaction that may have changed rev. */
    publish() {
      const rev = db.getRev();
      for (const stream of [...streams]) tell(stream, rev);
    },
    count: () => streams.size,
    closeSession: (tokenHash: string) => closeWhere((session) => session.tokenHash === tokenHash),
    closeMember: (memberId: number, except?: string) =>
      closeWhere((session) => session.member.id === memberId && session.tokenHash !== except),
    closeAll: () => closeWhere(() => true),
  };
}
