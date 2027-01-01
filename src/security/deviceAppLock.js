const LOCK_STORAGE_PREFIX = 'paz-device-lock-v1:';
const LOCKOUT_STORAGE_PREFIX = 'paz-device-lock-attempts-v1:';
const LOCK_PENDING_KEY = 'paz-device-lock-pending';
const PIN_ITERATIONS = 220000;

const toBase64Url = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const fromBase64Url = (value) => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const getStorageKey = (prefix, userId) => `${prefix}${userId}`;

const validatePin = (pin) => {
  if (!/^\d{4}$/.test(pin)) {
    throw new Error('Choose a 4-digit PIN.');
  }
};

const sameBytes = (left, right) => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
};

export async function hashDevicePin(pin) {
  validatePin(pin);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PIN_ITERATIONS },
    key,
    256
  );
  return {
    algorithm: 'PBKDF2-SHA256',
    iterations: PIN_ITERATIONS,
    pinLength: 4,
    salt: toBase64Url(salt),
    hash: toBase64Url(hash)
  };
}

export async function verifyDevicePin(pin, pinRecord) {
  const isCurrentPin = pinRecord?.pinLength === 4 && /^\d{4}$/.test(pin);
  const isLegacyPin = pinRecord?.pinLength === undefined && /^\d{6,12}$/.test(pin);
  if ((!isCurrentPin && !isLegacyPin) || pinRecord?.algorithm !== 'PBKDF2-SHA256'
    || !Number.isInteger(pinRecord.iterations) || pinRecord.iterations < 100000 || pinRecord.iterations > 1000000
    || typeof pinRecord.salt !== 'string' || typeof pinRecord.hash !== 'string') {
    return false;
  }
  const salt = fromBase64Url(pinRecord.salt);
  const expectedHash = fromBase64Url(pinRecord.hash);
  if (salt.length !== 16 || expectedHash.length !== 32) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const actualHash = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: pinRecord.iterations },
    key,
    expectedHash.length * 8
  ));
  return sameBytes(actualHash, expectedHash);
}

export function readDeviceLock(userId) {
  const saved = window.localStorage.getItem(getStorageKey(LOCK_STORAGE_PREFIX, userId));
  if (!saved) return null;
  const record = JSON.parse(saved);
  if (record?.version !== 1 || record.pin?.algorithm !== 'PBKDF2-SHA256'
    || !Number.isInteger(record.pin.iterations) || record.pin.iterations < 100000 || record.pin.iterations > 1000000
    || (record.pin.pinLength !== undefined && record.pin.pinLength !== 4)
    || typeof record.pin.salt !== 'string'
    || typeof record.pin.hash !== 'string') {
    throw new Error('The saved device lock is invalid. Reset it on this device to continue.');
  }
  if (record.credential && (
    typeof record.credential.credentialId !== 'string'
    || typeof record.credential.publicKey !== 'string'
    || record.credential.algorithm !== -7
    || record.credential.origin !== window.location.origin
    || record.credential.rpId !== window.location.hostname
  )) {
    throw new Error('The saved biometric credential is not valid for this site. Reset the device lock to continue.');
  }
  return record;
}

export function saveDeviceLock(userId, pin, credential) {
  const record = { version: 1, pin, credential: credential || null };
  window.localStorage.setItem(getStorageKey(LOCK_STORAGE_PREFIX, userId), JSON.stringify(record));
  return record;
}

export function removeDeviceLock(userId) {
  window.localStorage.removeItem(getStorageKey(LOCK_STORAGE_PREFIX, userId));
  window.localStorage.removeItem(getStorageKey(LOCKOUT_STORAGE_PREFIX, userId));
  window.localStorage.removeItem(getStorageKey(LOCK_PENDING_KEY, userId));
  window.localStorage.removeItem(LOCK_PENDING_KEY);
}

export function isDeviceLockPending(userId) {
  return window.localStorage.getItem(getStorageKey(LOCK_PENDING_KEY, userId)) === 'locked';
}

export function setDeviceLockPending(userId) {
  window.localStorage.setItem(getStorageKey(LOCK_PENDING_KEY, userId), 'locked');
  window.localStorage.setItem(LOCK_PENDING_KEY, 'true');
}

export function clearDeviceLockPending(userId) {
  window.localStorage.removeItem(getStorageKey(LOCK_PENDING_KEY, userId));
  window.localStorage.removeItem(LOCK_PENDING_KEY);
}

export function getDevicePinLockout(userId) {
  const saved = window.localStorage.getItem(getStorageKey(LOCKOUT_STORAGE_PREFIX, userId));
  if (!saved) return { failures: 0, blockedUntil: 0 };
  const state = JSON.parse(saved);
  if (!Number.isInteger(state?.failures) || state.failures < 0
    || !Number.isFinite(state.blockedUntil) || state.blockedUntil < 0) {
    throw new Error('The device lock attempt state is invalid. Sign out and reset this device lock.');
  }
  return state;
}

export function recordDevicePinFailure(userId) {
  const previous = getDevicePinLockout(userId);
  const failures = previous.failures + 1;
  const delayIndex = Math.floor((failures - 5) / 3);
  const delay = failures < 5 ? 0 : Math.min(30000 * (2 ** delayIndex), 900000);
  const next = { failures, blockedUntil: delay ? Date.now() + delay : 0 };
  window.localStorage.setItem(getStorageKey(LOCKOUT_STORAGE_PREFIX, userId), JSON.stringify(next));
  return next;
}

export function clearDevicePinFailures(userId) {
  window.localStorage.removeItem(getStorageKey(LOCKOUT_STORAGE_PREFIX, userId));
}

export async function isPlatformAuthenticatorAvailable() {
  if (!window.isSecureContext || !window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable) return false;
  return window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
}

export function registerPlatformCredential(user) {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create) {
    throw new Error('This browser does not support device biometric unlock.');
  }
  const userId = new TextEncoder().encode(user.id);
  if (userId.length > 64) throw new Error('This account cannot be registered for device biometric unlock.');
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const creation = navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { id: window.location.hostname, name: 'PAZ Thriving Tribe' },
      user: {
        id: userId,
        name: user.email || user.id,
        displayName: user.user_metadata?.full_name || user.user_metadata?.name || user.email || 'PAZ account'
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'discouraged',
        userVerification: 'required'
      },
      timeout: 60000,
      attestation: 'none'
    }
  });
  return creation.then((credential) => {
    if (!credential || !window.AuthenticatorAttestationResponse
      || !(credential.response instanceof window.AuthenticatorAttestationResponse)) {
      throw new Error('The device did not return a biometric credential.');
    }
    const publicKey = credential.response.getPublicKey?.();
    const algorithm = credential.response.getPublicKeyAlgorithm?.();
    if (!publicKey || algorithm !== -7) {
      throw new Error('This browser cannot safely save the device credential. Use the PIN fallback.');
    }
    return {
      credentialId: toBase64Url(credential.rawId),
      publicKey: toBase64Url(publicKey),
      algorithm,
      rpId: window.location.hostname,
      origin: window.location.origin
    };
  });
}

export const derEcdsaSignatureToRaw = (signature) => {
  const bytes = new Uint8Array(signature);
  let offset = 0;
  const readLength = () => {
    const first = bytes[offset++];
    if (first < 0x80) return first;
    const count = first & 0x7f;
    if (!count || count > 2 || offset + count > bytes.length) throw new Error('Invalid biometric signature.');
    let length = 0;
    for (let index = 0; index < count; index += 1) length = (length << 8) | bytes[offset++];
    return length;
  };
  const readInteger = () => {
    if (bytes[offset++] !== 0x02) throw new Error('Invalid biometric signature.');
    const length = readLength();
    let integer = bytes.slice(offset, offset + length);
    offset += length;
    while (integer.length > 32 && integer[0] === 0) integer = integer.slice(1);
    if (!integer.length || integer.length > 32) throw new Error('Invalid biometric signature.');
    const padded = new Uint8Array(32);
    padded.set(integer, 32 - integer.length);
    return padded;
  };

  if (bytes[offset++] !== 0x30) throw new Error('Invalid biometric signature.');
  const sequenceLength = readLength();
  if (offset + sequenceLength !== bytes.length) throw new Error('Invalid biometric signature.');
  const r = readInteger();
  const s = readInteger();
  if (offset !== bytes.length) throw new Error('Invalid biometric signature.');
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return raw;
};

export async function authenticatePlatformCredential(credentialRecord) {
  if (!window.isSecureContext || !navigator.credentials?.get) {
    throw new Error('Device biometric unlock is not available in this browser.');
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: credentialRecord.rpId,
      allowCredentials: [{ type: 'public-key', id: fromBase64Url(credentialRecord.credentialId) }],
      userVerification: 'required',
      timeout: 60000
    }
  });
  if (!assertion || !window.AuthenticatorAssertionResponse
    || !(assertion.response instanceof window.AuthenticatorAssertionResponse)) {
    throw new Error('The device did not complete biometric verification.');
  }

  const response = assertion.response;
  const clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON));
  if (clientData.type !== 'webauthn.get'
    || clientData.challenge !== toBase64Url(challenge)
    || clientData.origin !== credentialRecord.origin) {
    throw new Error('Biometric verification did not match this PAZ device.');
  }

  const authenticatorData = new Uint8Array(response.authenticatorData);
  if (authenticatorData.length < 37 || !(authenticatorData[32] & 0x01) || !(authenticatorData[32] & 0x04)) {
    throw new Error('The device did not confirm user verification.');
  }
  const expectedRpIdHash = new Uint8Array(await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(credentialRecord.rpId)
  ));
  if (!sameBytes(authenticatorData.slice(0, 32), expectedRpIdHash)) {
    throw new Error('Biometric verification came from a different site.');
  }

  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', response.clientDataJSON));
  const signedData = new Uint8Array(authenticatorData.length + clientDataHash.length);
  signedData.set(authenticatorData);
  signedData.set(clientDataHash, authenticatorData.length);
  const publicKey = await crypto.subtle.importKey(
    'spki',
    fromBase64Url(credentialRecord.publicKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  const verified = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    derEcdsaSignatureToRaw(response.signature),
    signedData
  );
  if (!verified) throw new Error('Biometric verification failed. Try again or use your PIN.');
}
