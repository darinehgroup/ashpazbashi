// Connecting an AI: the user's own key, and the model that they want.
import { type FormEvent, useRef, useState } from 'react';
import type { Actions } from '../actions.tsx';
import { type AiAccount, setAccount, useAccount, USUAL_MODEL, USUAL_URL } from '../ai/account.ts';
import { readAddress } from '../ai/address.ts';
import { type AiProblem, askAi, FAILURES, toProblem } from '../ai/useAi.ts';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { CheckIcon, ChevronDownIcon, SparkIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { SettingsPart } from '../components/SettingsPart.tsx';
import { TextField } from '../components/TextField.tsx';
import type { Kitchen } from '../kitchen/kitchen.ts';

type Errors = Partial<Record<'apiKey' | 'model' | 'address', string>>;
type Check = { step: 'asking' } | { step: 'works' } | { step: 'failed'; problem: AiProblem };

const LATIN = { dir: 'ltr', autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const;

export function AiSettings({ kitchen, actions }: { kitchen: Kitchen; actions: Actions }) {
  const account = useAccount();
  const [apiKey, setApiKey] = useState(account?.apiKey ?? '');
  const [shown, setShown] = useState(false);
  const [isUsual, setUsual] = useState(!account || account.model === USUAL_MODEL);
  const [model, setModel] = useState(account && account.model !== USUAL_MODEL ? account.model : '');
  const [visionModel, setVisionModel] = useState(account?.visionModel ?? '');
  const [address, setAddress] = useState(account?.baseUrl ?? USUAL_URL);
  const [errors, setErrors] = useState<Errors>({});
  const [check, setCheck] = useState<Check | null>(null);
  const [removing, setRemoving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  /** Counts the checks: an answer for a key that has been changed meanwhile says nothing. */
  const checks = useRef(0);

  /** A change of a field makes what was said about the old one void. */
  const change = (set: (value: string) => void, error?: keyof Errors) => (value: string) => {
    set(value);
    if (error) setErrors({ ...errors, [error]: undefined });
    if (check?.step !== 'asking') setCheck(null);
  };

  /** What is in the form, or what is missing in it. */
  function read(): AiAccount | Errors {
    // People copy a key with the spaces and line breaks around it.
    const key = apiKey.replace(/\s/g, '');
    const baseUrl = readAddress(address || USUAL_URL);
    const found: Errors = {};
    if (!baseUrl) found.address = 'نشانی سرویس درست نیست؛ باید با https شروع شود.';
    if (!key && (!baseUrl || baseUrl === USUAL_URL)) found.apiKey = 'کلید را وارد کنید.';
    else if (/[^\x21-\x7e]/.test(key)) found.apiKey = 'کلید فقط حرف و عدد انگلیسی دارد.';
    if (!isUsual && !model.trim()) found.model = 'نام مدل را همان‌طور که سرویس نوشته وارد کنید.';
    if (Object.keys(found).length) return found;
    return { baseUrl: baseUrl!, apiKey: key, model: isUsual ? USUAL_MODEL : model.trim(), visionModel: visionModel.trim() };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (check?.step === 'asking') return;
    const next = read();
    if (!('baseUrl' in next)) {
      setErrors(next);
      // Once the fields show what is wrong with them.
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus());
      return;
    }
    setErrors({});
    // Kept before the check: without a network it is not typed twice.
    setAccount(next);
    setApiKey(next.apiKey);
    setAddress(next.baseUrl);
    const number = ++checks.current;
    setCheck({ step: 'asking' });
    let result: Check = { step: 'works' };
    try {
      await askAi(next, kitchen, (asking, context) => asking.check(context));
    } catch (error) {
      result = { step: 'failed', problem: toProblem(error) };
    }
    if (number === checks.current) setCheck(result);
  }

  function disconnect() {
    checks.current += 1;
    setAccount(null);
    setApiKey('');
    setCheck(null);
    setRemoving(false);
    actions.setToast({ text: 'هوش مصنوعی قطع شد و کلید پاک شد.' });
    form.current?.querySelector<HTMLElement>('input')?.focus();
  }

  return (
    <div className="page settings">
      <p>
        با کلید خودتان، باشی از روی عکس می‌فهمد چه در یخچال دارید، رسپی می‌نویسد و از یک جمله سفره می‌چیند. اگر نخواهید، چیزی کم نمی‌شود: همه‌ی رسپی‌ها، برنامه‌ی پخت و
        فهرست خرید بدون آن کار می‌کند.
      </p>

      <form className="settings-form" ref={form} onSubmit={(event) => void save(event)} noValidate>
        <SettingsPart icon={<SparkIcon />} title="کلید و مدل">
          <div className="password">
            <TextField
              {...LATIN}
              label="کلید AvalAI"
              type={shown ? 'text' : 'password'}
              value={apiKey}
              error={errors.apiKey ?? ''}
              onChange={(event) => change(setApiKey, 'apiKey')(event.target.value)}
            />
            <button type="button" className="password-eye" aria-pressed={shown} onClick={() => setShown(!shown)}>
              {shown ? 'پنهان کن' : 'نشان بده'}
              <span className="visually-hidden"> کلید را</span>
            </button>
          </div>

          <fieldset className="models">
            <legend className="field-label">مدل</legend>
            <label className="model">
              <input type="radio" name="model" checked={isUsual} onChange={() => (setUsual(true), change(() => {})(''))} />
              <span>
                <strong>
                  پیشنهادی: <bdi dir="ltr">luna</bdi>
                </strong>
                <span className="meta">هم متن را می‌خواند، هم عکس را</span>
              </span>
            </label>
            <label className="model">
              <input type="radio" name="model" checked={!isUsual} onChange={() => (setUsual(false), change(() => {})(''))} />
              <span>
                <strong>مدل دیگر</strong>
                <span className="meta">هر مدلی که سرویس شما دارد</span>
              </span>
            </label>
          </fieldset>
          {!isUsual && (
            <TextField
              {...LATIN}
              label="نام مدل"
              value={model}
              error={errors.model ?? ''}
              onChange={(event) => change(setModel, 'model')(event.target.value)}
            />
          )}

          <details className="more-of" open={account !== null && (account.baseUrl !== USUAL_URL || account.visionModel !== '')}>
            <summary>
              <ChevronDownIcon />
              بیشتر
            </summary>
            <div className="settings-body">
              <TextField
                {...LATIN}
                label="مدل عکس‌ها"
                hint="خالی بماند، عکس‌ها را هم همان مدل بالا می‌بیند."
                value={visionModel}
                onChange={(event) => change(setVisionModel)(event.target.value)}
              />
              <TextField
                {...LATIN}
                label="نشانی سرویس"
                inputMode="url"
                hint="هر سرویسی که با OpenAI سازگار باشد کار می‌کند."
                value={address}
                error={errors.address ?? ''}
                onChange={(event) => change(setAddress, 'address')(event.target.value)}
              />
            </div>
          </details>

          <Button variant="primary" type="submit" busy={check?.step === 'asking'}>
            {check?.step === 'asking' ? 'در حال امتحان' : account ? 'ذخیره و امتحان دوباره' : 'وصل کن'}
          </Button>
          <div role="status">
            {check?.step === 'works' && (
              <p className="settings-good">
                <CheckIcon />
                <span>وصل شد و جواب داد.</span>
              </p>
            )}
          </div>
          {check?.step === 'failed' && (
            <Notice tone="problem">
              <p>کلید ذخیره شد، ولی امتحانش جواب نداد. {FAILURES[check.problem.reason]}</p>
              {check.problem.detail && (
                <p className="ai-detail" dir="auto">
                  {check.problem.detail}
                </p>
              )}
            </Notice>
          )}
          {account && (
            <button type="button" className="text-action text-danger" ref={remove} aria-haspopup="dialog" onClick={() => setRemoving(true)}>
              قطع کردن و پاک کردن کلید
            </button>
          )}
        </SettingsPart>
      </form>

      <section aria-labelledby="ai-guide">
        <h2 id="ai-guide">کلید را از کجا بیاورم؟</h2>
        <ol className="guide">
          <li>
            در سایت{' '}
            <a href="https://avalai.ir" target="_blank" rel="noopener noreferrer" dir="ltr">
              avalai.ir
            </a>{' '}
            حساب بسازید و کمی اعتبار بخرید.
          </li>
          <li>
            در{' '}
            <a href="https://ava.al/keys" target="_blank" rel="noopener noreferrer" dir="ltr">
              ava.al/keys
            </a>{' '}
            یک کلید تازه بسازید.
          </li>
          <li>کلید را اینجا بچسبانید و «وصل کن» را بزنید.</li>
        </ol>
        <p className="hint">
          کلید فقط روی همین دستگاه می‌ماند و در فایل پشتیبان هم نمی‌رود. متن و عکسی که برای باشی می‌فرستید مستقیم به همان سرویس می‌رود و هزینه‌اش از اعتبار خودتان کم
          می‌شود.
        </p>
      </section>

      {removing && (
        <ConfirmDialog
          title="قطع هوش مصنوعی"
          text="کلید از این دستگاه پاک شود؟ برای وصل کردن دوباره باید آن را از نو وارد کنید."
          safeLabel="بماند"
          confirmLabel="پاک شود"
          opener={remove}
          onSafe={() => setRemoving(false)}
          onConfirm={disconnect}
        />
      )}
    </div>
  );
}
