import assert from 'node:assert/strict';
import test from 'node:test';
import { derEcdsaSignatureToRaw, hashDevicePin, verifyDevicePin } from './deviceAppLock.js';

test('device PIN hashes verify only the matching PIN', async () => {
  const record = await hashDevicePin('042681');

  assert.equal(await verifyDevicePin('042681', record), true);
  assert.equal(await verifyDevicePin('042682', record), false);
});

test('device PIN hashing rejects PINs outside the supported format', async () => {
  await assert.rejects(hashDevicePin('12345'), /6 to 12 digits/);
  assert.equal(await verifyDevicePin('12x456', { algorithm: 'PBKDF2-SHA256' }), false);
});

test('WebAuthn ECDSA signatures convert from DER to fixed-width raw values', () => {
  const raw = derEcdsaSignatureToRaw(Uint8Array.from([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]));

  assert.equal(raw.length, 64);
  assert.equal(raw[31], 1);
  assert.equal(raw[63], 2);
  assert.throws(() => derEcdsaSignatureToRaw(Uint8Array.from([0x30, 0x00])), /Invalid biometric signature/);
});
