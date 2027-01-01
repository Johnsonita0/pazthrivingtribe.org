import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import {
  authenticatePlatformCredential,
  clearDeviceLockPending,
  clearDevicePinFailures,
  getDevicePinLockout,
  isDeviceLockPending,
  isPlatformAuthenticatorAvailable,
  readDeviceLock,
  recordDevicePinFailure,
  registerPlatformCredential,
  removeDeviceLock,
  saveDeviceLock,
  setDeviceLockPending,
  verifyDevicePin
} from '../security/deviceAppLock';
import './DeviceAppLockGuard.css';

const DEVICE_PIN_LENGTH = 4;

function DevicePinInput({ label, value, onChange, disabled = false, digitCount = DEVICE_PIN_LENGTH }) {
  const inputRefs = useRef([]);
  const digits = Array.from({ length: digitCount }, (_, index) => value[index] || '');

  const handleChange = (index, event) => {
    const enteredDigits = event.target.value.replace(/\D/g, '').slice(0, digitCount - index);
    const nextDigits = [...digits];
    if (enteredDigits) {
      enteredDigits.split('').forEach((digit, offset) => {
        nextDigits[index + offset] = digit;
      });
    } else {
      nextDigits[index] = '';
    }
    onChange(nextDigits.join(''));
    if (enteredDigits) {
      inputRefs.current[Math.min(index + enteredDigits.length, digitCount - 1)]?.focus();
    }
  };

  const handlePaste = (event) => {
    const pastedDigits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, digitCount);
    if (!pastedDigits) return;
    event.preventDefault();
    onChange(pastedDigits);
    inputRefs.current[Math.min(pastedDigits.length, digitCount - 1)]?.focus();
  };

  const handleKeyDown = (index, event) => {
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < digitCount - 1) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    } else if (event.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  return (
    <fieldset className="device-app-lock-pin-input" disabled={disabled}>
      <legend>{label}</legend>
      <div className={`device-app-lock-pin-boxes${digitCount > DEVICE_PIN_LENGTH ? ' is-long' : ''}`} role="group" aria-label={`${label}, up to ${digitCount} digits`}>
        {digits.map((digit, index) => (
          <input
            key={index}
            ref={(element) => { inputRefs.current[index] = element; }}
            className="device-app-lock-pin-digit"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            pattern="[0-9]"
            maxLength={1}
            value={digit}
            onChange={(event) => handleChange(index, event)}
            onKeyDown={(event) => handleKeyDown(index, event)}
            onPaste={handlePaste}
            onFocus={(event) => event.currentTarget.select()}
            required
            aria-label={`${label}, digit ${index + 1} of ${digitCount}`}
          />
        ))}
      </div>
    </fieldset>
  );
}

const protectedPath = (pathname) => pathname === '/vendor'
  || pathname === '/shop'
  || pathname.startsWith('/shop/')
  || pathname === '/paz-world'
  || pathname.startsWith('/paz-world/')
  || pathname === '/planner'
  || pathname.startsWith('/planner/');

const getInitialState = (userId) => {
  if (!userId) return { config: null, locked: false, error: '' };
  try {
    return {
      config: readDeviceLock(userId),
      locked: isDeviceLockPending(userId),
      error: ''
    };
  } catch (error) {
    return { config: null, locked: false, error: error.message || 'Unable to load this device lock.' };
  }
};

function DeviceAppLockGuard({ session, sessionLoaded, authClient = supabase }) {
  const location = useLocation();
  const user = session?.user;
  const userId = user?.id || '';
  const isProtectedRoute = protectedPath(location.pathname);
  const [lockState, setLockState] = useState(() => getInitialState(userId));
  const [lockStateUserId, setLockStateUserId] = useState(userId);
  const [unlockMethod, setUnlockMethod] = useState('biometric');
  const [canUseBiometrics, setCanUseBiometrics] = useState(false);
  const [biometricCapabilityChecked, setBiometricCapabilityChecked] = useState(false);
  const [useBiometrics, setUseBiometrics] = useState(true);
  const [setupPin, setSetupPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [unlockPin, setUnlockPin] = useState('');
  const [legacyPinVerified, setLegacyPinVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [accountPinAvailable, setAccountPinAvailable] = useState(false);
  const [accountPinStatusLoaded, setAccountPinStatusLoaded] = useState(false);

  useEffect(() => {
    const metadataAvatarUrl = String(user?.user_metadata?.avatar_url
      || user?.user_metadata?.picture
      || user?.user_metadata?.photo_url
      || '').trim();
    setAvatarUrl(metadataAvatarUrl);
    if (!userId) return undefined;
    let active = true;
    authClient.from('customer_profiles')
      .select('avatar_url')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.error('Could not load the device lock profile picture:', error);
          return;
        }
        const profileAvatarUrl = String(data?.avatar_url || '').trim();
        if (profileAvatarUrl) setAvatarUrl(profileAvatarUrl);
      })
      .catch((error) => {
        if (active) console.error('Could not load the device lock profile picture:', error);
      });
    return () => { active = false; };
  }, [authClient, userId, user?.user_metadata?.avatar_url, user?.user_metadata?.picture, user?.user_metadata?.photo_url]);

  useEffect(() => {
    if (!userId || !sessionLoaded) return undefined;
    let active = true;
    setAccountPinStatusLoaded(false);
    const loadAccountPinStatus = async () => {
      const { data, error } = await authClient.auth.getSession();
      if (error) throw error;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error('Sign in again to check your account PIN.');
      const response = await fetch('/api/device-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ action: 'status' })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not check your account PIN.');
      if (active) {
        setAccountPinAvailable(Boolean(payload.hasPin));
        setAccountPinStatusLoaded(true);
      }
    };
    loadAccountPinStatus().catch((error) => {
      if (!active) return;
      console.error('Could not check the account device PIN:', error);
      setAccountPinAvailable(false);
      setAccountPinStatusLoaded(true);
      setActionError(error.message || 'Could not check your account PIN.');
    });
    return () => { active = false; };
  }, [authClient, userId, sessionLoaded]);

  useEffect(() => {
    const localPin = lockState.config?.pin;
    if (!userId || !sessionLoaded || !localPin) return undefined;
    let active = true;
    const syncAccountPin = async () => {
      const { data, error } = await authClient.auth.getSession();
      if (error) throw error;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error('Sign in again to sync your account PIN.');
      const response = await fetch('/api/device-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ action: 'sync', pin: localPin })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not sync your account PIN.');
      if (active) setAccountPinAvailable(true);
    };
    syncAccountPin().catch((error) => {
      if (active) console.error('Could not sync the account device PIN:', error);
    });
    return () => { active = false; };
  }, [authClient, userId, sessionLoaded, lockState.config?.pin]);

  useEffect(() => {
    const nextLockState = getInitialState(userId);
    setLockState(nextLockState);
    setLockStateUserId(userId);
    setUnlockMethod(nextLockState.config?.credential ? 'biometric' : 'pin');
    setUnlockPin('');
    setLegacyPinVerified(false);
    setActionError('');
  }, [userId]);

  useEffect(() => {
    if (!sessionLoaded) return;
    if (!userId) {
      try {
        window.localStorage.removeItem('paz-device-lock-pending');
      } catch (error) {
        console.error('Could not clear the PAZ device lock marker.', error);
      }
      document.documentElement.removeAttribute('data-paz-app-locked');
      return;
    }
    try {
      if (lockState.locked) {
        window.localStorage.setItem('paz-device-lock-pending', 'true');
        document.documentElement.setAttribute('data-paz-app-locked', 'true');
      } else {
        window.localStorage.removeItem('paz-device-lock-pending');
        document.documentElement.removeAttribute('data-paz-app-locked');
      }
    } catch (error) {
      console.error('Could not synchronize the PAZ device lock marker.', error);
    }
  }, [userId, sessionLoaded, lockState.locked]);

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    isPlatformAuthenticatorAvailable()
      .then((available) => {
        if (!active) return;
        setCanUseBiometrics(available);
        setBiometricCapabilityChecked(true);
        if (!available) setUseBiometrics(false);
      })
      .catch((error) => {
        if (!active) return;
        setCanUseBiometrics(false);
        setBiometricCapabilityChecked(true);
        setUseBiometrics(false);
        setActionError(error.message || 'Could not check device biometric support. PIN unlock is available.');
      });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!userId || !lockState.config) return undefined;
    const lock = () => {
      setLockState((current) => ({ ...current, locked: true }));
      document.documentElement.setAttribute('data-paz-app-locked', 'true');
      try {
        setDeviceLockPending(userId);
      } catch (error) {
        setLockState((current) => ({ ...current, error: error.message || 'Could not save the device lock state.' }));
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') lock();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', lock);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', lock);
    };
  }, [userId, lockState.config]);

  const finishUnlock = () => {
    clearDevicePinFailures(userId);
    if (lockState.config?.pin.pinLength !== DEVICE_PIN_LENGTH) {
      setLegacyPinVerified(true);
      setUnlockPin('');
      setActionError('');
      return;
    }
    clearDeviceLockPending(userId);
    setLockState((current) => ({ ...current, locked: false }));
    setLegacyPinVerified(false);
    setUnlockPin('');
    setActionError('');
    document.documentElement.removeAttribute('data-paz-app-locked');
  };

  const handleSetup = async (event) => {
    event.preventDefault();
    setActionError('');
    if (!/^\d{4}$/.test(setupPin)) {
      setActionError('Choose a 4-digit PIN.');
      return;
    }
    if (setupPin !== confirmPin) {
      setActionError('The PIN entries do not match.');
      return;
    }
    setBusy(true);
    try {
      const credentialPromise = useBiometrics && canUseBiometrics
        ? registerPlatformCredential(user)
        : Promise.resolve(null);
      const credential = await credentialPromise;
      const { data, error } = await authClient.auth.getSession();
      if (error) throw error;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error('Sign in again to set your account PIN.');
      const response = await fetch('/api/device-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ action: 'sync', pin: setupPin })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not save your account PIN.');
      if (!payload.pin) throw new Error('Your account PIN could not be created.');
      const config = saveDeviceLock(userId, payload.pin, credential);
      clearDeviceLockPending(userId);
      setLockState({ config, locked: false, error: '' });
      setSetupPin('');
      setConfirmPin('');
      document.documentElement.removeAttribute('data-paz-app-locked');
    } catch (error) {
      setActionError(error.message || 'Could not set up the device lock. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleBiometricUnlock = async () => {
    if (!lockState.config?.credential) return;
    setBusy(true);
    setActionError('');
    try {
      await authenticatePlatformCredential(lockState.config.credential);
      finishUnlock();
    } catch (error) {
      setActionError(error.message || 'Biometric unlock failed. Use your PIN or try again.');
    } finally {
      setBusy(false);
    }
  };

  const handlePinUnlock = async (event) => {
    event.preventDefault();
    if (!lockState.config) return;
    const isLegacyPin = lockState.config.pin.pinLength !== DEVICE_PIN_LENGTH;
    if (isLegacyPin && !/^\d{6,12}$/.test(unlockPin)) {
      setActionError('Enter your existing 6–12 digit PIN to continue.');
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      const lockout = getDevicePinLockout(userId);
      if (lockout.blockedUntil > Date.now()) {
        const seconds = Math.ceil((lockout.blockedUntil - Date.now()) / 1000);
        setActionError(`Too many incorrect attempts. Try again in ${seconds} seconds.`);
        return;
      }
      if (!await verifyDevicePin(unlockPin, lockState.config.pin)) {
        const nextLockout = recordDevicePinFailure(userId);
        setActionError(nextLockout.blockedUntil > Date.now()
          ? `Too many incorrect attempts. Try again in ${Math.ceil((nextLockout.blockedUntil - Date.now()) / 1000)} seconds.`
          : 'That PIN is incorrect.');
        return;
      }
      finishUnlock();
    } catch (error) {
      if (error.message?.includes('attempt state is invalid')) {
        setLockState((current) => ({ ...current, error: error.message }));
      } else {
        setActionError(error.message || 'Could not verify the PIN. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExistingAccountPin = async (event) => {
    event.preventDefault();
    setBusy(true);
    setActionError('');
    try {
      const { data, error } = await authClient.auth.getSession();
      if (error) throw error;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error('Sign in again to verify your account PIN.');
      const response = await fetch('/api/device-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ action: 'verify', pin: unlockPin })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'That PIN is incorrect.');
      const pinRecord = payload.pin;
      if (!pinRecord) throw new Error('Your account PIN could not be loaded.');
      const config = saveDeviceLock(userId, pinRecord, null);
      clearDeviceLockPending(userId);
      clearDevicePinFailures(userId);
      setLockState({ config, locked: false, error: '' });
      setUnlockPin('');
      document.documentElement.removeAttribute('data-paz-app-locked');
    } catch (error) {
      setActionError(error.message || 'Could not verify the existing account PIN.');
    } finally {
      setBusy(false);
    }
  };

  const handleLegacyPinUpgrade = async (event) => {
    event.preventDefault();
    setActionError('');
    if (!legacyPinVerified || !lockState.config) return;
    if (!/^\d{4}$/.test(setupPin)) {
      setActionError('Choose a 4-digit PIN.');
      return;
    }
    if (setupPin !== confirmPin) {
      setActionError('The PIN entries do not match.');
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await authClient.auth.getSession();
      if (error) throw error;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error('Sign in again to update your account PIN.');
      const response = await fetch('/api/device-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ action: 'sync', pin: setupPin })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not update your account PIN.');
      if (!payload.pin) throw new Error('Your account PIN could not be updated.');
      const config = saveDeviceLock(userId, payload.pin, lockState.config.credential);
      clearDeviceLockPending(userId);
      clearDevicePinFailures(userId);
      setLockState({ config, locked: false, error: '' });
      setLegacyPinVerified(false);
      setSetupPin('');
      setConfirmPin('');
      document.documentElement.removeAttribute('data-paz-app-locked');
    } catch (error) {
      setActionError(error.message || 'Could not update your device PIN. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    try {
      removeDeviceLock(userId);
      setLockState({ config: null, locked: false, error: '' });
      setActionError('');
      setSetupPin('');
      setConfirmPin('');
      setUnlockPin('');
      setLegacyPinVerified(false);
      document.documentElement.removeAttribute('data-paz-app-locked');
    } catch (error) {
      setActionError(error.message || 'Could not reset the device lock.');
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setActionError('');
    try {
      const { error } = await authClient.auth.signOut();
      if (error) throw error;
    } catch (error) {
      setActionError(error.message || 'Could not sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const lockStateReady = lockStateUserId === userId;
  const shouldShowExistingAccountPin = Boolean(userId && sessionLoaded && isProtectedRoute && lockStateReady && accountPinStatusLoaded && !lockState.config && accountPinAvailable && !lockState.error);
  const shouldShowSetup = Boolean(userId && sessionLoaded && isProtectedRoute && lockStateReady && accountPinStatusLoaded && !lockState.config && !accountPinAvailable && !lockState.error);
  const shouldShowUnlock = Boolean(userId && sessionLoaded && isProtectedRoute && lockStateReady && lockState.config && lockState.locked);
  const shouldShowError = Boolean(userId && sessionLoaded && isProtectedRoute && lockStateReady && lockState.error);

  if (!shouldShowExistingAccountPin && !shouldShowSetup && !shouldShowUnlock && !shouldShowError) return null;

  return (
    <div className="device-app-lock-backdrop">
      <section className={`device-app-lock-card${shouldShowUnlock ? ' is-unlock' : ''}`} role="dialog" aria-modal="true" aria-labelledby="device-lock-title">
        {shouldShowUnlock && avatarUrl ? (
          <img
            className="device-app-lock-avatar"
            src={avatarUrl}
            alt=""
            onError={() => setAvatarUrl('')}
          />
        ) : (
          <div className="device-app-lock-brand" aria-hidden="true">PAZ</div>
        )}
        {shouldShowExistingAccountPin ? (
          <>
            <h1 id="device-lock-title">Enter your account PIN</h1>
            <p>This account already has a 4-digit PIN from another device. Enter it to set up this device.</p>
            <form className="device-app-lock-form" onSubmit={handleExistingAccountPin}>
              <DevicePinInput label="Use your existing 4-digit PIN" value={unlockPin} onChange={setUnlockPin} disabled={busy} />
              {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
              <button className="device-app-lock-primary" type="submit" disabled={busy}>
                {busy ? 'Checking...' : 'Use existing account PIN'}
              </button>
            </form>
            <button className="device-app-lock-secondary" type="button" onClick={handleSignOut} disabled={busy}>Sign out instead</button>
          </>
        ) : shouldShowSetup ? (
          <>
            <h1 id="device-lock-title">Protect this device</h1>
            <p>Set a PIN to lock your PAZ account when you leave the app. On supported devices, fingerprint or face verification will be used first.</p>
            <form className="device-app-lock-form" onSubmit={handleSetup}>
              <DevicePinInput label="Create a 4-digit PIN" value={setupPin} onChange={setSetupPin} disabled={busy} />
              <DevicePinInput label="Confirm your PIN" value={confirmPin} onChange={setConfirmPin} disabled={busy} />
              <label className="device-app-lock-biometric-option">
                <input
                  type="checkbox"
                  checked={useBiometrics && canUseBiometrics}
                  disabled={!canUseBiometrics || !biometricCapabilityChecked}
                  onChange={(event) => setUseBiometrics(event.target.checked)}
                />
                <span>
                  <strong>Use fingerprint or face unlock first</strong>
                  <small>{biometricCapabilityChecked && canUseBiometrics
                    ? 'Your device verifies your biometric. PAZ does not receive or store fingerprint data.'
                    : 'Device biometrics are unavailable here. PIN unlock will be used.'}</small>
                </span>
              </label>
              {lockState.error && <p className="device-app-lock-error" role="alert">{lockState.error}</p>}
              {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
              <button className="device-app-lock-primary" type="submit" disabled={busy || !biometricCapabilityChecked}>
                {busy ? 'Setting up...' : !biometricCapabilityChecked ? 'Checking device...' : 'Set up device lock'}
              </button>
            </form>
            <button className="device-app-lock-secondary" type="button" onClick={handleSignOut} disabled={busy}>Sign out instead</button>
          </>
        ) : shouldShowUnlock ? (
          <>
            {legacyPinVerified ? (
              <>
                <h1 id="device-lock-title">Update your device PIN</h1>
                <p>Your previous unlock was verified. Set a new 4-digit PIN to continue using this device.</p>
                <form className="device-app-lock-form" onSubmit={handleLegacyPinUpgrade}>
                  <DevicePinInput label="Create a 4-digit PIN" value={setupPin} onChange={setSetupPin} disabled={busy} />
                  <DevicePinInput label="Confirm your new PIN" value={confirmPin} onChange={setConfirmPin} disabled={busy} />
                  {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
                  <button className="device-app-lock-primary" type="submit" disabled={busy}>
                    {busy ? 'Updating...' : 'Save new PIN and unlock'}
                  </button>
                </form>
              </>
            ) : (
              <>
                <h1 id="device-lock-title">Welcome back</h1>
                <p>Unlock your PAZ account to continue.</p>
                {lockState.config.credential && unlockMethod === 'biometric' ? (
                  <>
                    {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
                    <button className="device-app-lock-primary" type="button" onClick={handleBiometricUnlock} disabled={busy}>
                      {busy ? 'Verifying...' : 'Unlock with fingerprint or face'}
                    </button>
                    <button className="device-app-lock-secondary" type="button" onClick={() => { setUnlockMethod('pin'); setActionError(''); }}>
                      Use PIN instead
                    </button>
                  </>
                ) : (
                  <>
                    <form className="device-app-lock-form" onSubmit={handlePinUnlock}>
                      <DevicePinInput
                        label={lockState.config.pin.pinLength === DEVICE_PIN_LENGTH ? 'Use your 4-digit PIN' : 'Enter your existing 6–12 digit PIN'}
                        value={unlockPin}
                        onChange={setUnlockPin}
                        disabled={busy}
                        digitCount={lockState.config.pin.pinLength === DEVICE_PIN_LENGTH ? DEVICE_PIN_LENGTH : 12}
                      />
                      {lockState.config.pin.pinLength !== DEVICE_PIN_LENGTH ? (
                        <p className="device-app-lock-hint">After verifying your existing PIN, you’ll set a new 4-digit PIN. Biometric unlock remains enabled.</p>
                      ) : null}
                      {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
                      <button className="device-app-lock-primary" type="submit" disabled={busy}>
                        {busy ? 'Checking...' : lockState.config.pin.pinLength === DEVICE_PIN_LENGTH ? 'Unlock with PIN' : 'Verify existing PIN'}
                      </button>
                    </form>
                    {lockState.config.credential && (
                      <button className="device-app-lock-secondary" type="button" onClick={() => { setUnlockMethod('biometric'); setActionError(''); }}>
                        Use fingerprint or face instead
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            <button className="device-app-lock-secondary" type="button" onClick={handleSignOut} disabled={busy}>Sign out</button>
          </>
        ) : (
          <>
            <h1 id="device-lock-title">Device lock needs attention</h1>
            <p className="device-app-lock-error" role="alert">{lockState.error}</p>
            {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
            <button className="device-app-lock-primary" type="button" onClick={handleReset} disabled={busy}>Reset this device lock</button>
            <button className="device-app-lock-secondary" type="button" onClick={handleSignOut} disabled={busy}>Sign out</button>
          </>
        )}
      </section>
    </div>
  );
}

export default DeviceAppLockGuard;
