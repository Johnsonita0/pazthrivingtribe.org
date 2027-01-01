import assert from 'node:assert/strict';
import test from 'node:test';
import { derEcdsaSignatureToRaw, hashDevicePin, verifyDevicePin } from './deviceAppLock.js';

test('device PIN hashes verify only the matching PIN', async () => {
  const record = await hashDevicePin('0426');

  assert.equal(record.pinLength, 4);
  assert.equal(await verifyDevicePin('0426', record), true);
  assert.equal(await verifyDevicePin('0427', record), false);
});

test('device PIN hashing requires exactly four digits', async () => {
  await assert.rejects(hashDevicePin('123'), /4-digit PIN/);
  await assert.rejects(hashDevicePin('12345'), /4-digit PIN/);
  assert.equal(await verifyDevicePin('12x4', { algorithm: 'PBKDF2-SHA256' }), false);
});

test('legacy device PINs remain verifiable until the user upgrades', async () => {
  const pin = '042681';
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 220000 },
    key,
    256
  );
  const encode = (bytes) => Buffer.from(bytes).toString('base64url');
  const legacyRecord = {
    algorithm: 'PBKDF2-SHA256',
    iterations: 220000,
    salt: encode(salt),
    hash: encode(hash)
  };

  assert.equal(await verifyDevicePin(pin, legacyRecord), true);
  assert.equal(await verifyDevicePin('042682', legacyRecord), false);
});

test('WebAuthn ECDSA signatures convert from DER to fixed-width raw values', () => {
  const raw = derEcdsaSignatureToRaw(Uint8Array.from([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]));

  assert.equal(raw.length, 64);
  assert.equal(raw[31], 1);
  assert.equal(raw[63], 2);
  assert.throws(() => derEcdsaSignatureToRaw(Uint8Array.from([0x30, 0x00])), /Invalid biometric signature/);
});
