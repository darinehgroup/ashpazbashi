// A page for the tests only: the shared components that no screen of this step shows yet.
import '../../web/src/css/index.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StatusBadge } from '../../web/src/components/StatusBadge.tsx';
import { Toast, type ToastMessage } from '../../web/src/components/Toast.tsx';

function Gallery() {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const [undone, setUndone] = useState(0);
  return (
    <main className="page">
      <StatusBadge status="out" />
      <StatusBadge status="low" />
      <StatusBadge status="have" />
      <button type="button" onClick={() => setMessage({ text: 'پیام ساده' })}>
        ساده
      </button>
      <button
        type="button"
        onClick={() => setMessage({ text: 'خرید ثبت شد.', action: { label: 'برگردان', run: () => setUndone(undone + 1) } })}
      >
        با کنش
      </button>
      <button type="button" onClick={() => setMessage(null)}>
        برداشتن
      </button>
      <button
        type="button"
        onClick={() => setMessage({ text: 'پیام اول', action: { label: 'ادامه', run: () => setMessage({ text: 'پیام بعدی' }) } })}
      >
        زنجیره
      </button>
      <output>{undone}</output>
      <Toast message={message} onDone={() => setMessage(null)} />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Gallery />);
