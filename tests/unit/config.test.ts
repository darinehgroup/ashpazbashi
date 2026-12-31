import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { baseUrl, ConfigError, loadConfig } from '../../server/config.ts';

test('loadConfig has defaults, also for empty values', () => {
  const expected = {
    port: 3000,
    host: '127.0.0.1',
    dataDir: resolve('data'),
    publicUrl: null,
    trustProxy: false,
    vapidSubject: 'mailto:admin@example.com',
    sms: { paramMax: 25, dailyCap: 10, account: null },
    ai: { dailyCap: 50, account: null },
    warnings: [],
  };
  assert.deepEqual(loadConfig({}), expected);
  assert.deepEqual(loadConfig({ PORT: '', HOST: ' ', DATA_DIR: '', PUBLIC_URL: '', TRUST_PROXY: '' }), expected);
  const optional = ['VAPID_SUBJECT', 'SMSIR_API_KEY', 'SMSIR_TEMPLATE_CODE', 'SMSIR_TEMPLATE_NEWS', 'SMSIR_BASE_URL', 'SMS_PARAM_MAX', 'SMS_DAILY_CAP', 'AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'AI_VISION_MODEL', 'AI_DAILY_CAP'];
  for (const empty of ['', '  ']) {
    assert.deepEqual(loadConfig(Object.fromEntries(optional.map((name) => [name, empty]))), expected);
  }
  assert.equal(baseUrl(loadConfig({ PORT: '8080' })), 'http://localhost:8080');
});

test('loadConfig reads every variable', () => {
  const env = { PORT: '80', HOST: '0.0.0.0', DATA_DIR: '/x', PUBLIC_URL: 'https://Sabad.example.com/', TRUST_PROXY: '1', VAPID_SUBJECT: ' mailto:me@example.com' };
  const config = loadConfig(env);
  assert.deepEqual(config, {
    port: 80,
    host: '0.0.0.0',
    dataDir: '/x',
    publicUrl: 'https://sabad.example.com',
    trustProxy: true,
    vapidSubject: 'mailto:me@example.com',
    sms: { paramMax: 25, dailyCap: 10, account: null },
    ai: { dailyCap: 50, account: null },
    warnings: [],
  });
  assert.equal(baseUrl(config), 'https://sabad.example.com');
  assert.equal(loadConfig({ PUBLIC_URL: 'https://a.com' }).vapidSubject, 'https://a.com');
  assert.equal(loadConfig({ PUBLIC_URL: 'http://a.com' }).vapidSubject, 'mailto:admin@example.com');
});

const SMS = { SMSIR_API_KEY: ' key-1 ', SMSIR_TEMPLATE_CODE: '100', SMSIR_TEMPLATE_NEWS: '200' };

test('SMS is set up when all three variables are there', () => {
  const account = { apiKey: 'key-1', templateCode: 100, templateNews: 200, baseUrl: 'https://api.sms.ir' };
  assert.deepEqual(loadConfig(SMS).sms, { paramMax: 25, dailyCap: 10, account });
  const other = loadConfig({ ...SMS, SMSIR_BASE_URL: 'http://127.0.0.1:9/', SMS_PARAM_MAX: '40', SMS_DAILY_CAP: '2' });
  assert.deepEqual(other.sms, { paramMax: 40, dailyCap: 2, account: { ...account, baseUrl: 'http://127.0.0.1:9' } });
  assert.deepEqual(other.warnings, []);
});

test('with only some of them SMS stays off, and a warning names the missing ones but no value', () => {
  for (const missing of Object.keys(SMS)) {
    const { sms, warnings } = loadConfig({ ...SMS, [missing]: ' ' });
    assert.equal(sms.account, null);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0]!.includes(missing));
    assert.ok(!warnings[0]!.includes('key-1'));
  }
});

test('the AI needs only a key; the service and its model are known', () => {
  const { ai, warnings } = loadConfig({ AI_API_KEY: ' k-1 ' });
  const usual = { baseUrl: 'https://api.avalai.ir/v1', apiKey: 'k-1', model: 'gpt-6-luna', visionModel: 'gpt-6-luna' };
  assert.deepEqual(ai, { dailyCap: 50, account: usual });
  assert.deepEqual(warnings, []);
  const other = loadConfig({ AI_API_KEY: 'k-1', AI_BASE_URL: 'https://api.avalai.ir/v1/', AI_MODEL: 'maker/words:free', AI_DAILY_CAP: '3' });
  assert.deepEqual(other.ai, { dailyCap: 3, account: { ...usual, model: 'maker/words:free', visionModel: 'maker/words:free' } });
  assert.deepEqual(loadConfig({}).ai, { dailyCap: 50, account: null });
});

test('another service may need no key, and its one model reads photos too unless there is another', () => {
  const atHome = { AI_BASE_URL: 'http://localhost:11434/v1', AI_MODEL: 'm' };
  const { ai, warnings } = loadConfig(atHome);
  assert.deepEqual(ai.account, { baseUrl: 'http://localhost:11434/v1', apiKey: null, model: 'm', visionModel: 'm' });
  assert.deepEqual(warnings, []);
  assert.equal(loadConfig({ ...atHome, AI_VISION_MODEL: 'eyes' }).ai.account!.visionModel, 'eyes');
});

test('the address of the AI may be the whole one from the manual of the service', () => {
  for (const url of ['https://a.com/v1', 'https://a.com/v1/', 'https://a.com/v1/chat/completions', 'https://a.com/v1/chat/completions/']) {
    assert.equal(loadConfig({ AI_BASE_URL: url, AI_MODEL: 'm' }).ai.account!.baseUrl, 'https://a.com/v1', url);
  }
  assert.equal(loadConfig({ AI_BASE_URL: 'https://a.com', AI_MODEL: 'm' }).ai.account!.baseUrl, 'https://a.com');
});

test('an AI that is only half set up stays off, and one without HTTPS works; both give a warning', () => {
  const half: [Record<string, string>, RegExp][] = [
    [{ AI_MODEL: 'm' }, /AI_API_KEY$/],
    [{ AI_VISION_MODEL: 'm' }, /AI_API_KEY$/],
    [{ AI_BASE_URL: 'https://a.com/v1' }, /AI_MODEL$/],
    [{ AI_BASE_URL: 'https://a.com/v1', AI_API_KEY: 'k-1' }, /AI_MODEL$/],
  ];
  for (const [env, missing] of half) {
    const { ai, warnings } = loadConfig(env);
    assert.equal(ai.account, null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, missing);
    assert.ok(!warnings[0]!.includes('k-1'));
  }
  const { ai, warnings } = loadConfig({ AI_BASE_URL: 'http://192.168.1.10:11434/v1', AI_MODEL: 'm' });
  assert.ok(ai.account);
  assert.match(warnings.join('\n'), /^AI_BASE_URL .*رمز/);
});

test('a public address without HTTPS gives a warning, except on this device', () => {
  for (const url of ['http://sabad.example.com', 'http://192.168.1.10:3000', 'http://localhost.example.com']) {
    const { warnings } = loadConfig({ PUBLIC_URL: url });
    assert.equal(warnings.length, 1, url);
    assert.match(warnings[0]!, /HTTPS/);
  }
  for (const url of ['https://sabad.example.com', 'http://localhost', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
    assert.deepEqual(loadConfig({ PUBLIC_URL: url }).warnings, [], url);
  }
});

const wrong: [string, string[]][] = [
  ['PORT', ['0', '65536', 'abc', '-1', '3.5']],
  ['TRUST_PROXY', ['2', 'true']],
  ['VAPID_SUBJECT', ['me@example.com', 'http://a.com', 'mailto:', 'mailto:me', 'https://']],
  ['SMSIR_API_KEY', ['a b', 'کلید', 'a\nb']],
  ['SMSIR_TEMPLATE_CODE', ['abc', '0', '-1', '1.5']],
  ['SMSIR_TEMPLATE_NEWS', ['abc', '۱۲']],
  ['SMSIR_BASE_URL', ['api.sms.ir', 'http://api.sms.ir', 'https://api.sms.ir/v1', 'http://localhost.evil.example']],
  ['SMS_PARAM_MAX', ['14', '101', 'x']],
  ['SMS_DAILY_CAP', ['0', '1001', '-5']],
  ['AI_BASE_URL', ['api.openai.com/v1', 'ftp://a.com', 'https://', 'https://u:p@a.com/v1', 'https://a.com/v1?key=1', 'https://a.com/#x']],
  ['AI_API_KEY', ['a b', 'کلید']],
  ['AI_MODEL', ['two words', 'مدل']],
  ['AI_VISION_MODEL', ['two words', 'مدل']],
  ['AI_DAILY_CAP', ['0', '10001', 'x']],
  ['PUBLIC_URL', ['sabad.example.com', 'ftp://a.com', 'https://a.com/path', 'https://a.com/?q=1', 'https://a.com/#x', 'https://u:p@a.com', 'https://']],
];

for (const [name, values] of wrong) {
  test(`loadConfig refuses a wrong ${name} with a Persian message`, () => {
    for (const value of values) {
      assert.throws(
        () => loadConfig({ [name]: value }),
        (error) => error instanceof ConfigError && error.message.includes(name) && /[آ-ی]/.test(error.message),
        value,
      );
    }
  });
}
