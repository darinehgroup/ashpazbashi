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
  };
  assert.deepEqual(loadConfig({}), expected);
  assert.deepEqual(loadConfig({ PORT: '', HOST: ' ', DATA_DIR: '', PUBLIC_URL: '', TRUST_PROXY: '' }), expected);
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
  });
  assert.equal(baseUrl(config), 'https://sabad.example.com');
  assert.equal(loadConfig({ PUBLIC_URL: 'https://a.com' }).vapidSubject, 'https://a.com');
  assert.equal(loadConfig({ PUBLIC_URL: 'http://a.com' }).vapidSubject, 'mailto:admin@example.com');
});

const wrong: [string, string[]][] = [
  ['PORT', ['0', '65536', 'abc', '-1', '3.5']],
  ['TRUST_PROXY', ['2', 'true']],
  ['VAPID_SUBJECT', ['me@example.com', 'http://a.com', 'mailto:', 'mailto:me', 'https://']],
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
