// "Members and invites". Everything about managing is made only for the admin; the server checks again.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Invite, Invites, Member, NewInvite, State } from '../../../core/api.ts';
import { NEEDS_NET } from '../actions.tsx';
import { call, type Failure } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { ClockIcon } from '../components/icons.tsx';
import { Envelope } from '../components/illustrations.tsx';
import { InviteCard } from '../components/InviteCard.tsx';
import { Notice } from '../components/Notice.tsx';
import type { ToastMessage } from '../components/Toast.tsx';
import { Dots } from '../components/Waiting.tsx';
import { createdLabel, dayLabel, leftLabel, timeLabel } from '../format.ts';
import { useCut, useLeaveGuard } from '../hooks.ts';
import { memberCodePath } from '../route.ts';

const HOUR = 60 * 60 * 1000;

type Props = {
  state: State | null;
  loadError: Failure | null;
  /** Asks the server for the home again. */
  onReload(): void;
  onRemoved(memberId: number): void;
  onToast(message: ToastMessage): void;
  /** The server's time. */
  now(): number;
  /** With a wide window, the button that makes a link sits beside the title, in this element. */
  wide: boolean;
  titleSlot: HTMLElement | null;
  /** The member whose code page was just left. */
  from: number | null;
};

export function Members(props: Props) {
  const { state, loadError, onReload, from } = props;

  // Others may have joined since the last look.
  useEffect(onReload, []);

  const members = state?.members
    .filter((member) => !member.removed)
    .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin') || a.id - b.id);

  if (!state || !members?.length) {
    if (!loadError && !state) return <p className="members waiting" role="status">در حال دریافت اعضای خانه…</p>;
    return (
      <div className="members">
        <div className="stack">
          <Notice tone="problem">اعضای خانه دریافت نشدند.</Notice>
          <Button variant="secondary" onClick={onReload}>
            تلاش دوباره
          </Button>
        </div>
      </div>
    );
  }
  if (state.me.role !== 'admin') {
    return (
      <div className="members">
        <MemberList members={members} me={state.me} from={from} />
      </div>
    );
  }
  return <Managed {...props} state={state} members={members} />;
}

type Removal = { kind: 'remove'; member: Member; busy: boolean; error: string; uncertain: boolean };
type Revocation = { kind: 'revoke'; invite: Invite; busy: boolean; error: string };
/** There is one dialog at most: another question takes the place of the open one. */
type Question = Removal | Revocation | { kind: 'leave'; leave: (() => void) | null };

/** The page as the admin has it. */
function Managed(props: Props & { state: State; members: Member[] }) {
  const { state, members, onReload, onRemoved, onToast, now, wide, titleSlot, from } = props;
  const { timezone, name: homeName } = state.home;
  const invites = useInvites(state.rev);
  const off = useCut() !== null;
  const explain = off ? () => onToast({ text: NEEDS_NET }) : undefined;
  const [link, setLink] = useState<NewInvite | null>(null);
  /** Copied, sent or over: closing loses nothing that is still wanted. */
  const [spent, setSpent] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [question, setQuestion] = useState<Question | null>(null);
  /** Where the focus goes once the screen shows the result. */
  const [focusOn, setFocusOn] = useState<{ selector: string } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);

  /** "leave" makes the move that was held back; the card's own button has none to make. */
  function askToLeave(leave: (() => void) | null) {
    // A request that is on its way gets its answer first.
    if (sending.current) return;
    // Taking the place of another question, the focus still goes back to what opened that one.
    if (!question) opener.current = document.activeElement as HTMLElement;
    setQuestion({ kind: 'leave', leave });
  }

  useLeaveGuard(link !== null && !spent, askToLeave);

  useEffect(() => {
    if (focusOn) document.querySelector<HTMLElement>(focusOn.selector)?.focus();
  }, [focusOn]);

  async function create() {
    if (creating) return;
    setCreating(true);
    setCreateError('');
    const result = await call<NewInvite>('/api/invites', {});
    setCreating(false);
    if (result.ok) {
      setSpent(false);
      setLink(result.data);
    } else {
      const { status, message } = result.failure;
      if (status === 0) setCreateError('ساخت پیوند تأیید نشد. دعوت‌های باز را بررسی کنید.');
      else setCreateError(status >= 500 ? 'پیوند دعوت ساخته نشد. دوباره امتحان کنید.' : message);
    }
    // Also after a failure: an invite whose link got lost can be cancelled there.
    void invites.load();
  }

  function dropLink() {
    setLink(null);
    setQuestion(null);
    setFocusOn({ selector: '.invite-create' });
  }

  async function revoke() {
    if (question?.kind !== 'revoke' || sending.current) return;
    const { invite } = question;
    sending.current = true;
    setQuestion({ ...question, busy: true, error: '' });
    const result = await call(`/api/invites/${invite.id}`, {}, 'DELETE');
    sending.current = false;
    if (!result.ok && result.failure.error !== 'invite_not_found') {
      const { status, message } = result.failure;
      const error = status === 0 || status >= 500 ? 'دعوت لغو نشد. دوباره امتحان کنید.' : message;
      return setQuestion({ ...question, busy: false, error });
    }
    // Used, cancelled or over in the meantime: it is gone either way, and someone may have joined with it.
    if (!result.ok) {
      onToast({ text: invite.expiresAt <= now() ? 'مهلت این دعوت تمام شده است.' : result.failure.message });
      onReload();
    } else onToast({ text: 'دعوت لغو شد' });
    const rows = invites.list ?? [];
    const next = rows[rows.findIndex((other) => other.id === invite.id) + 1];
    invites.drop(invite.id);
    if (link?.id === invite.id) setLink(null);
    setQuestion(null);
    setFocusOn({ selector: next ? `[data-revoke="${next.id}"]` : '#invites-title' });
    void invites.load();
  }

  async function remove() {
    if (question?.kind !== 'remove' || sending.current) return;
    const { member } = question;
    const name = <bdi dir="auto">{member.name}</bdi>;
    sending.current = true;
    setQuestion({ ...question, busy: true, error: '' });
    const result = await call(`/api/members/${member.id}`, {}, 'DELETE');
    sending.current = false;
    // After an answer that never came, "no such member" means that the first try did it.
    const gone = !result.ok && result.failure.error === 'member_not_found';
    if (!result.ok && !gone) {
      const { status, message } = result.failure;
      const uncertain = status === 0 || status >= 500;
      const error = uncertain ? `حذف ${member.name} تأیید نشد. اتصال اینترنت را بررسی کنید.` : message;
      return setQuestion({ ...question, busy: false, error, uncertain });
    }
    onToast({
      text:
        gone && !question.uncertain ? <>{name} دیگر عضو این خانه نیست.</> : <>{name} حذف شد</>,
    });
    const next = members[members.findIndex((other) => other.id === member.id) + 1];
    onRemoved(member.id);
    setQuestion(null);
    setFocusOn({ selector: next ? `[data-code="${next.id}"]` : '#members-title' });
    onReload();
  }

  const createArea = !link && (
    <Button
      variant="primary"
      className="invite-create"
      ref={createButton}
      busy={creating}
      offline={explain}
      onClick={create}
    >
      {creating ? 'در حال ساختن پیوند…' : 'ساختن پیوند دعوت'}
    </Button>
  );

  return (
    <div className="members">
      {wide ? titleSlot && createPortal(createArea, titleSlot) : createArea}
      <p className="visually-hidden" role="status">
        {creating ? 'در حال ساختن پیوند…' : ''}
      </p>
      {createError && <Notice tone="problem">{createError}</Notice>}
      {link && (
        <InviteCard
          key={link.id}
          invite={link}
          homeName={homeName}
          now={now}
          onSpent={() => setSpent(true)}
          onOver={() => {
            setSpent(true);
            onReload();
            void invites.load();
          }}
          onClose={() => (spent ? dropLink() : askToLeave(null))}
        />
      )}

      <MemberList
        members={members}
        me={state.me}
        from={from}
        offline={explain}
        onRemove={(member, button) => {
          opener.current = button;
          setQuestion({ kind: 'remove', member, busy: false, error: '', uncertain: false });
        }}
      />

      <InviteList
        invites={invites}
        now={now}
        timeZone={timezone}
        offline={explain}
        onRevoke={(invite, button) => {
          opener.current = button;
          setQuestion({ kind: 'revoke', invite, busy: false, error: '' });
        }}
      />

      {question?.kind === 'leave' && (
        <ConfirmDialog
          title="پیوند را می‌بندید؟"
          text="بعد از بستن، دیگر نمی‌توانید این پیوند را ببینید. دعوت تا پایان مهلتش معتبر می‌ماند."
          safeLabel="برگشتن به پیوند"
          confirmLabel="بستن پیوند"
          confirmVariant="secondary"
          busyLabel=""
          busy={false}
          error=""
          opener={opener}
          onSafe={() => setQuestion(null)}
          onConfirm={() => {
            dropLink();
            question.leave?.();
          }}
        />
      )}
      {question?.kind === 'revoke' && (
        <ConfirmDialog
          title="این دعوت را لغو می‌کنید؟"
          text="با این پیوند دیگر کسی نمی‌تواند به خانه بپیوندد."
          detail={`ساخته‌شده در ${dayLabel(question.invite.createdAt, timezone).replace(/ \S+$/, '')}، ساعت ${timeLabel(question.invite.createdAt, timezone)}`}
          safeLabel="نگه داشتن دعوت"
          confirmLabel={question.error ? 'تلاش دوباره' : 'لغو دعوت'}
          busyLabel="در حال لغو…"
          busy={question.busy}
          error={question.error}
          offline={off}
          opener={opener}
          onSafe={() => setQuestion(null)}
          onConfirm={revoke}
        />
      )}
      {question?.kind === 'remove' && (
        <ConfirmDialog
          title={
            <>
              <bdi dir="auto">{question.member.name}</bdi> را از خانه حذف می‌کنید؟
            </>
          }
          text={
            <>
              <bdi dir="auto">{question.member.name}</bdi> دیگر فهرست را نمی‌بیند و از همه‌ی دستگاه‌هایش خارج می‌شود. نامش
              در تاریخچه می‌ماند.
            </>
          }
          safeLabel={
            <>
              نگه داشتن <bdi dir="auto">{question.member.name}</bdi>
            </>
          }
          confirmLabel={question.error ? 'تلاش دوباره' : 'حذف از خانه'}
          busyLabel="در حال حذف…"
          busy={question.busy}
          error={question.error}
          offline={off}
          opener={opener}
          onSafe={() => setQuestion(null)}
          onConfirm={remove}
        />
      )}
    </div>
  );
}

type ListProps = {
  members: Member[];
  me: Member;
  from: number | null;
  /** Given only to the admin; without it there are no actions at all. */
  onRemove?(member: Member, button: HTMLElement): void;
  /** Set without a connection: the actions look so, and only say why. */
  offline?: (() => void) | undefined;
};

function MemberList({ members, me, from, onRemove, offline }: ListProps) {
  const fresh = useNewIds(members);
  const list = useRef<HTMLUListElement>(null);

  // Also scrolls back to the row.
  useEffect(() => {
    if (from) list.current?.querySelector<HTMLElement>(`[data-code="${from}"]`)?.focus();
  }, []);

  return (
    <section aria-labelledby="members-title">
      <h2 id="members-title" tabIndex={-1}>
        اعضای خانه
      </h2>
      <ul className="member-list" ref={list}>
        {members.map((member) => (
          <li key={member.id} className={fresh.includes(member.id) ? 'member flash' : 'member'}>
            <p className="member-name">
              <bdi dir="auto">{member.name}</bdi>
              {member.role === 'admin' && <span className="role">مدیر</span>}
              {member.id === me.id && <span className="you">شما</span>}
            </p>
            {onRemove && member.id !== me.id && (
              <div className="member-actions">
                <a
                  className={offline ? 'text-action is-off' : 'text-action'}
                  href={memberCodePath(member.id)}
                  data-code={member.id}
                  aria-label={`کد ورود برای دستگاه تازه برای ${member.name}`}
                  aria-disabled={offline ? true : undefined}
                  onClick={(event) => {
                    if (!offline) return;
                    event.preventDefault();
                    offline();
                  }}
                >
                  کد ورود برای دستگاه تازه
                </a>
                <button
                  type="button"
                  className={offline ? 'text-action text-danger is-off' : 'text-action text-danger'}
                  aria-label={`حذف ${member.name} از خانه`}
                  aria-haspopup="dialog"
                  aria-disabled={offline ? true : undefined}
                  onClick={(event) => (offline ? offline() : onRemove(member, event.currentTarget))}
                >
                  حذف از خانه
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The members who appeared while this list was on the screen, for a moment. */
function useNewIds(members: Member[]): number[] {
  const known = useRef(new Set(members.map((member) => member.id)));
  const [fresh, setFresh] = useState<number[]>([]);
  useEffect(() => {
    const added = members.map((member) => member.id).filter((id) => !known.current.has(id));
    if (!added.length) return;
    for (const id of added) known.current.add(id);
    setFresh(added);
  }, [members.map((member) => member.id).join()]);
  useEffect(() => {
    if (!fresh.length) return;
    const timer = setTimeout(() => setFresh([]), 1500);
    return () => clearTimeout(timer);
  }, [fresh]);
  return fresh;
}

/** The invites that still work, asked again whenever the home has changed and on coming back. */
function useInvites(rev: number) {
  const [list, setList] = useState<Invite[] | null>(null);
  const [failed, setFailed] = useState(false);
  // A late answer must not bring back what a newer one has dropped.
  const asked = useRef(0);

  async function load() {
    const request = ++asked.current;
    const result = await call<Invites>('/api/invites');
    if (request !== asked.current) return;
    setFailed(!result.ok);
    if (result.ok) setList(result.data.invites);
  }

  useEffect(() => void load(), [rev]);

  useEffect(() => {
    const refresh = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, []);

  return {
    list,
    failed,
    load,
    drop(id: number) {
      asked.current++;
      setList((old) => old && old.filter((invite) => invite.id !== id));
    },
  };
}

type InviteListProps = {
  invites: ReturnType<typeof useInvites>;
  now(): number;
  timeZone: string;
  onRevoke(invite: Invite, button: HTMLElement): void;
  offline?: (() => void) | undefined;
};

function InviteList({ invites, now, timeZone, onRevoke, offline }: InviteListProps) {
  // Redrawn now and then, so the time left stays right and an invite leaves when it is over.
  const [, setTick] = useState(0);
  useEffect(() => {
    const redraw = () => setTick((tick) => tick + 1);
    const timer = setInterval(redraw, 5000);
    document.addEventListener('visibilitychange', redraw);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', redraw);
    };
  }, []);

  const time = now();
  const open = invites.list?.filter((invite) => invite.expiresAt > time);
  let content: ReactNode = null;
  if (invites.failed) {
    content = (
      <div className="stack">
        <Notice tone="problem">دعوت‌های باز دریافت نشدند.</Notice>
        <Button variant="secondary" onClick={() => void invites.load()}>
          تلاش دوباره
        </Button>
      </div>
    );
  } else if (!open) {
    content = (
      <p className="waiting" role="status">
        در حال دریافت دعوت‌های باز… <Dots />
      </p>
    );
  } else if (!open.length) {
    content = (
      <div className="no-invites">
        <Envelope />
        <p>دعوت بازی نیست</p>
      </div>
    );
  }

  return (
    <section aria-labelledby="invites-title">
      <h2 id="invites-title" tabIndex={-1}>
        دعوت‌های باز
      </h2>
      {content}
      {open && open.length > 0 && (
        <ul className="invite-list">
          {open.map((invite) => {
            const left = invite.expiresAt - time;
            const made = createdLabel(invite.createdAt, time, timeZone);
            return (
              <li key={invite.id} className="invite">
                <div className="invite-times">
                  <p>{made}</p>
                  <p className={left < HOUR ? 'invite-left soon' : 'invite-left'}>
                    {left < HOUR && <ClockIcon />}
                    {leftLabel(left)}
                  </p>
                </div>
                <Button
                  variant="quiet"
                  className="text-danger"
                  data-revoke={invite.id}
                  aria-label={`لغو دعوت ساخته‌شده ${made}`}
                  aria-haspopup="dialog"
                  offline={offline}
                  onClick={(event) => onRevoke(invite, event.currentTarget)}
                >
                  لغو
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
