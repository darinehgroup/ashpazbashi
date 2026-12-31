// The new invite link. It lives only in the memory of this card: closed or left, it cannot be had again.
import { useEffect, useRef, useState } from 'react';
import type { NewInvite } from '../../../core/api.ts';
import { useFocusOnMount } from '../hooks.ts';
import { useCodeStatus } from '../useCodeStatus.ts';
import { Button } from './Button.tsx';
import { CopyIcon, ShareIcon } from './icons.tsx';

const OVER = {
  used: 'این دعوت استفاده شد.',
  expired: 'مهلت این دعوت تمام شد.',
  revoked: 'این دعوت لغو شده است.',
  invalid: 'این دعوت دیگر معتبر نیست.',
};

type Props = {
  invite: NewInvite;
  homeName: string;
  now(): number;
  /** The link has been copied or sent. */
  onSpent(): void;
  /** The invite can no longer be used. */
  onOver(): void;
  onClose(): void;
};

export function InviteCard({ invite, homeName, now, onSpent, onOver, onClose }: Props) {
  const { status } = useCodeStatus('invite', invite.code);
  const [expired, setExpired] = useState(false);
  const [message, setMessage] = useState('');
  const link = useRef<HTMLParagraphElement>(null);
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const over = status !== 'valid' ? OVER[status] : expired ? OVER.expired : '';
  const canShare = 'share' in navigator;

  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, invite.expiresAt - now()));
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (over) onOver();
  }, [over]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.link);
      setMessage('کپی شد');
      onSpent();
    } catch {
      // Without a clipboard the link is at least selected.
      getSelection()?.selectAllChildren(link.current!);
      setMessage('پیوند کپی نشد. آن را انتخاب و کپی کنید.');
    }
  }

  async function share() {
    try {
      await navigator.share({ text: `برای پیوستن به «${homeName}» در آشپزباشی، این پیوند را باز کنید.`, url: invite.link });
      setMessage('');
      onSpent();
    } catch (error) {
      // Closing the share sheet is not a failure.
      if ((error as Error).name !== 'AbortError') setMessage('پیوند فرستاده نشد. می‌توانید آن را کپی کنید.');
    }
  }

  return (
    <section className="secret invite-card" aria-labelledby="invite-ready">
      <h2 id="invite-ready" ref={heading} tabIndex={-1}>
        پیوند دعوت آماده است
      </h2>
      {over ? (
        <p className="secret-over" role="status">
          {over}
        </p>
      ) : (
        <>
          <p>این پیوند فقط برای یک نفر و تا ۴۸ ساعت کار می‌کند و فقط همین حالا دیده می‌شود.</p>
          {/* Focusable, so that it can be selected and copied with the keyboard. */}
          <p className="link" dir="ltr" tabIndex={0} ref={link} onCopy={onSpent}>
            {invite.link}
          </p>
          <div className="secret-actions">
            <Button variant="primary" onClick={copy}>
              <CopyIcon />
              <span>کپی</span>
            </Button>
            {canShare && (
              <Button variant="secondary" onClick={share}>
                <ShareIcon />
                <span>فرستادن</span>
              </Button>
            )}
          </div>
          {!canShare && <p className="secret-note">پیوند را کپی کنید و برای عضو تازه بفرستید.</p>}
        </>
      )}
      <p className="copy-result" role="status">
        {over ? '' : message}
      </p>
      <Button variant="quiet" className="secret-close" onClick={onClose}>
        بستن پیوند
      </Button>
    </section>
  );
}
