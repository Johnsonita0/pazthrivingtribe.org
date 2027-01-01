import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import {
  authenticatePlatformCredential,
  clearDeviceLockPending,
  clearDevicePinFailures,
  getDevicePinLockout,
  hashDevicePin,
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

function DeviceAppLockGuard({ session, sessionLoaded }) {
  const location = useLocation();
  const user = session?.user;
  const userId = user?.id || '';
  const isProtectedRoute = protectedPath(location.pathname);
  const [lockState, setLockState] = useState(() => getInitialState(userId));
  const [canUseBiometrics, setCanUseBiometrics] = useState(false);
  const [biometricCapabilityChecked, setBiometricCapabilityChecked] = useState(false);
  const [useBiometrics, setUseBiometrics] = useState(true);
  const [setupPin, setSetupPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [unlockPin, setUnlockPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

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
    clearDeviceLockPending(userId);
    clearDevicePinFailures(userId);
    setLockState((current) => ({ ...current, locked: false }));
    setUnlockPin('');
    setActionError('');
    document.documentElement.removeAttribute('data-paz-app-locked');
  };

  const handleSetup = async (event) => {
    event.preventDefault();
    setActionError('');
    if (!/^\d{6,12}$/.test(setupPin)) {
      setActionError('Choose a PIN with 6 to 12 digits.');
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
      const pinRecord = await hashDevicePin(setupPin);
      const credential = await credentialPromise;
      const config = saveDeviceLock(userId, pinRecord, credential);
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

  const handleReset = () => {
    try {
      removeDeviceLock(userId);
      setLockState({ config: null, locked: false, error: '' });
      setActionError('');
      setSetupPin('');
      setConfirmPin('');
      document.documentElement.removeAttribute('data-paz-app-locked');
    } catch (error) {
      setActionError(error.message || 'Could not reset the device lock.');
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setActionError('');
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch (error) {
      setActionError(error.message || 'Could not sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const shouldShowSetup = Boolean(userId && sessionLoaded && isProtectedRoute && !lockState.config && !lockState.error);
  const shouldShowUnlock = Boolean(userId && sessionLoaded && lockState.config && lockState.locked);
  const shouldShowError = Boolean(userId && sessionLoaded && lockState.error);

  if (!shouldShowSetup && !shouldShowUnlock && !shouldShowError) return null;

  return (
    <div className="device-app-lock-backdrop">
      <section className="device-app-lock-card" role="dialog" aria-modal="true" aria-labelledby="device-lock-title">
        <div className="device-app-lock-brand" aria-hidden="true">PAZ</div>
        {shouldShowSetup ? (
          <>
            <h1 id="device-lock-title">Protect this device</h1>
            <p>Set a PIN to lock your PAZ account when you leave the app. On supported devices, fingerprint or face verification will be used first.</p>
            <form className="device-app-lock-form" onSubmit={handleSetup}>
              <label>
                Create a PIN
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]{6,12}"
                  minLength={6}
                  maxLength={12}
                  value={setupPin}
                  onChange={(event) => setSetupPin(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  required
                  aria-label="Create a 6 to 12 digit PIN"
                />
              </label>
              <label>
                Confirm PIN
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]{6,12}"
                  minLength={6}
                  maxLength={12}
                  value={confirmPin}
                  onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  required
                  aria-label="Confirm your PIN"
                />
              </label>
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
            <h1 id="device-lock-title">Welcome back</h1>
            <p>Unlock your PAZ account to continue.</p>
            {lockState.config.credential && (
              <button className="device-app-lock-primary" type="button" onClick={handleBiometricUnlock} disabled={busy}>
                {busy ? 'Verifying...' : 'Unlock with fingerprint or face'}
              </button>
            )}
            <form className="device-app-lock-form" onSubmit={handlePinUnlock}>
              <label>
                Use your PIN
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  pattern="[0-9]{6,12}"
                  minLength={6}
                  maxLength={12}
                  value={unlockPin}
                  onChange={(event) => setUnlockPin(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  required
                  aria-label="Enter your device PIN"
                />
              </label>
              {actionError && <p className="device-app-lock-error" role="alert">{actionError}</p>}
              <button className="device-app-lock-primary" type="submit" disabled={busy}>
                {busy ? 'Checking...' : 'Unlock with PIN'}
              </button>
            </form>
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
