import { type FormEvent, type ReactNode, useState } from 'react';
import type { PanelChanges, PanelCheck, PanelSettings } from '../../../core/panel.ts';
import { latinDigits } from '../../../core/text.ts';
import { Button } from '../components/Button.tsx';
import { Notice } from '../components/Notice.tsx';
import { TextField } from '../components/TextField.tsx';
import { ask } from './ask.ts';
import { usePart } from './usePart.ts';

export function SettingsPart() {
  const { data, error, set } = usePart<PanelSettings>('/settings');
  if (!data) return error ? <Notice tone="problem">{error}</Notice> : <p role="status">در حال خواندن…</p>;
  // A saved form begins again with what the server has now.
  const key = JSON.stringify(data);
  return (
    <div className="panel-part">
      <AiForm key={`ai ${key}`} settings={data} onSaved={set} />
      <OffersForm key={`offers ${key}`} settings={data} onSaved={set} />
      <BazaarForm key={`bazaar ${key}`} settings={data} onSaved={set} />
      <SignupForm settings={data} onSaved={set} />
    </div>
  );
}

type Props = { settings: PanelSettings; onSaved(settings: PanelSettings): void };

/** Fields as text; a number is made of them only when they are sent. */
function useFields<T extends Record<string, string>>(start: T) {
  const [values, setValues] = useState(start);
  const field = (name: keyof T & string) => ({
    name,
    value: values[name],
    dir: 'ltr' as const,
    autoComplete: 'off',
    spellCheck: false,
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setValues((old) => ({ ...old, [name]: value }));
    },
  });
  return { values, field };
}

const numberOf = (text: string) => Number(latinDigits(text).replace(/[,٬\s]/g, ''));

function Form(props: { title: string; note?: ReactNode; changes(): PanelChanges; onSaved(settings: PanelSettings): void; check?: 'ai' | 'bazaar'; children: ReactNode }) {
  const [busy, setBusy] = useState<'save' | 'check' | ''>('');
  const [result, setResult] = useState<{ tone: 'info' | 'problem'; text: string } | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy('save');
    const answer = await ask<PanelSettings>('/settings', props.changes(), 'PATCH');
    setBusy('');
    if (answer.ok) {
      setResult({ tone: 'info', text: 'ذخیره شد.' });
      props.onSaved(answer.data);
    } else setResult({ tone: 'problem', text: answer.status === 400 ? `ذخیره نشد؛ یکی از خانه‌ها درست پر نشده است. ${answer.message}` : answer.message });
  }

  async function check() {
    if (busy) return;
    setBusy('check');
    const answer = await ask<PanelCheck>('/check', { what: props.check });
    setBusy('');
    if (!answer.ok) setResult({ tone: 'problem', text: answer.message });
    else if (answer.data.ok) setResult({ tone: 'info', text: 'وصل است و درست جواب می‌دهد.' });
    else setResult({ tone: 'problem', text: answer.data.message });
  }

  return (
    <form className="card settings-form" noValidate aria-label={props.title} onSubmit={(event) => void save(event)}>
      <h3>{props.title}</h3>
      {props.note && <p className="hint">{props.note}</p>}
      {props.children}
      <div role="status">{result && <Notice tone={result.tone}>{result.text}</Notice>}</div>
      <div className="button-pair">
        <Button variant="primary" type="submit" busy={busy === 'save'}>
          ذخیره
        </Button>
        {props.check && (
          <Button variant="secondary" busy={busy === 'check'} onClick={() => void check()}>
            آزمایش تنظیم ذخیره‌شده
          </Button>
        )}
      </div>
    </form>
  );
}

const secretHint = (end: string | null) => (end ? `یکی ثبت است که به ${end} ختم می‌شود؛ خالی بگذارید تا بماند.` : 'هنوز ثبت نشده است.');

function AiForm({ settings: { ai }, onSaved }: Props) {
  const { values, field } = useFields({
    baseUrl: ai.baseUrl,
    model: ai.model,
    visionModel: ai.visionModel,
    apiKey: '',
    priceIn: String(ai.priceIn),
    priceOut: String(ai.priceOut),
    dailyCap: String(ai.dailyCap),
  });
  return (
    <Form
      title="هوش مصنوعی"
      note="کلید فقط روی سرور می‌ماند؛ اپ و اعضا هیچ‌وقت نه کلید را می‌بینند نه نشانی سرویس را."
      check="ai"
      onSaved={onSaved}
      changes={() => ({
        ai: {
          baseUrl: values.baseUrl,
          model: values.model,
          visionModel: values.visionModel || values.model,
          priceIn: numberOf(values.priceIn),
          priceOut: numberOf(values.priceOut),
          dailyCap: numberOf(values.dailyCap),
          ...(values.apiKey ? { apiKey: values.apiKey.trim() } : {}),
        },
      })}
    >
      <TextField {...field('apiKey')} label="کلید AvalAI" type="password" autoComplete="new-password" hint={secretHint(ai.keyEnd)} />
      <div className="settings-row">
        <TextField {...field('model')} label="مدل" />
        <TextField {...field('visionModel')} label="مدل عکس‌ها" />
      </div>
      <TextField {...field('baseUrl')} label="نشانی سرویس" hint="با عوض شدن نشانی، کلید هم باید دوباره وارد شود." />
      <div className="settings-row">
        <TextField {...field('dailyCap')} label="سقف روزانه‌ی همه‌ی خانه‌ها با هم" inputMode="numeric" hint="برای اینکه هزینه از دست در نرود" />
        <TextField {...field('priceIn')} label="قیمت ورودی" inputMode="decimal" hint="دلار برای یک میلیون توکن" />
        <TextField {...field('priceOut')} label="قیمت خروجی" inputMode="decimal" hint="دلار برای یک میلیون توکن" />
      </div>
    </Form>
  );
}

function OffersForm({ settings: { offers }, onSaved }: Props) {
  const { values, field } = useFields(
    Object.fromEntries(
      offers.flatMap(({ id, title, aiDaily, productId, price }) => [
        [`${id}.title`, title],
        [`${id}.aiDaily`, String(aiDaily)],
        [`${id}.productId`, productId ?? ''],
        [`${id}.price`, price],
      ]),
    ) as Record<string, string>,
  );
  return (
    <Form
      title="پلن‌ها"
      note="شناسه‌ی محصول باید همان اشتراکی باشد که در پیشخان بازار ساخته‌اید. قیمت را اپ از خود بازار می‌گیرد؛ اینجا فقط برای نمایش در وب است."
      onSaved={onSaved}
      changes={() => ({
        offers: offers.map(({ id }) => ({
          id,
          title: values[`${id}.title`]!,
          aiDaily: numberOf(values[`${id}.aiDaily`]!),
          productId: values[`${id}.productId`]!.trim() || null,
          price: values[`${id}.price`]!,
        })),
      })}
    >
      {offers.map(({ id, title }) => (
        <fieldset key={id} className="settings-row">
          <legend>{title}</legend>
          <TextField {...field(`${id}.title`)} dir="rtl" label="نام" />
          <TextField {...field(`${id}.aiDaily`)} label="AI در روز" inputMode="numeric" />
          {id !== 'free' && <TextField {...field(`${id}.productId`)} label="شناسه‌ی محصول" />}
          {id !== 'free' && <TextField {...field(`${id}.price`)} dir="rtl" label="قیمت برای نمایش" />}
        </fieldset>
      ))}
    </Form>
  );
}

function BazaarForm({ settings: { bazaar }, onSaved }: Props) {
  const { values, field } = useFields({ packageName: bazaar.packageName, apiSecret: '' });
  return (
    <Form
      title="کافه‌بازار"
      note="توکن را از پیشخان بازار، بخش «API پیشخان بازار» بگیرید. سرور هر خرید را با همین از خود بازار می‌پرسد."
      check="bazaar"
      onSaved={onSaved}
      changes={() => ({
        bazaar: { ...(values.packageName ? { packageName: values.packageName } : {}), ...(values.apiSecret ? { apiSecret: values.apiSecret.trim() } : {}) },
      })}
    >
      <div className="settings-row">
        <TextField {...field('packageName')} label="نام بسته‌ی اپ" placeholder="com.darineh.ashpazbashi" />
        <TextField {...field('apiSecret')} label="توکن API پیشخان" type="password" autoComplete="new-password" hint={secretHint(bazaar.secretEnd)} />
      </div>
    </Form>
  );
}

function SignupForm({ settings, onSaved }: Props) {
  const [open, setOpen] = useState(settings.signupOpen);
  return (
    <Form title="ثبت‌نام" onSaved={onSaved} changes={() => ({ signupOpen: open })}>
      <label className="settings-check">
        <input type="checkbox" checked={open} onChange={(event) => setOpen(event.target.checked)} />
        هر کسی بتواند حساب تازه بسازد
      </label>
    </Form>
  );
}
