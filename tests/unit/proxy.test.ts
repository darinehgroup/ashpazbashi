import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trustOneProxy } from '../../server/proxy.ts';

test('trustOneProxy trusts only the direct peer, and only on a private address', () => {
  for (const address of ['127.0.0.1', '::1', '172.18.0.3', '::ffff:172.18.0.3', '10.1.2.3', 'fd00::5']) {
    assert.equal(trustOneProxy(address, 0), true, address);
    assert.equal(trustOneProxy(address, 1), false, address);
  }
  for (const address of ['203.0.113.7', '::ffff:203.0.113.7', '2001:db8::1']) {
    assert.equal(trustOneProxy(address, 0), false, address);
  }
});
