import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeVapidPublicKey } from './webPush.js';

test('VAPID public keys decode from base64url with or without padding', () => {
  assert.deepEqual([...decodeVapidPublicKey('AQID')], [1, 2, 3]);
  assert.deepEqual([...decodeVapidPublicKey('AQI=')], [1, 2]);
  assert.throws(() => decodeVapidPublicKey('not a key'), /public key is invalid/);
});
