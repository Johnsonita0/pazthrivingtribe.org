const storageKey = 'paz-pwa-oauth-return';
const maxAgeMs = 15 * 60 * 1000;
const pwaScopes = ['/shop', '/planner', '/paz-world'];

const isPwaPath = (pathname) => pwaScopes.some((scope) => pathname === scope || pathname.startsWith(`${scope}/`));

export const rememberPwaOAuthReturn = (returnTo) => {
  const destination = new URL(returnTo, window.location.origin);
  if (destination.origin !== window.location.origin || !isPwaPath(destination.pathname)) {
    throw new Error('The sign-in return address must stay within a PAZ app.');
  }

  window.localStorage.setItem(storageKey, JSON.stringify({
    destination: `${destination.pathname}${destination.search}${destination.hash}`,
    createdAt: Date.now()
  }));
};

export const clearPwaOAuthReturn = () => {
  window.localStorage.removeItem(storageKey);
};

export const consumePwaOAuthReturn = () => {
  const storedValue = window.localStorage.getItem(storageKey);
  if (!storedValue) return null;
  clearPwaOAuthReturn();

  let pendingReturn;
  try {
    pendingReturn = JSON.parse(storedValue);
  } catch (error) {
    console.warn('Ignoring invalid PAZ sign-in return data:', error);
    return null;
  }

  const now = Date.now();
  if (
    typeof pendingReturn?.destination !== 'string'
    || !Number.isFinite(pendingReturn.createdAt)
    || pendingReturn.createdAt > now
    || now - pendingReturn.createdAt > maxAgeMs
  ) {
    return null;
  }

  try {
    const destination = new URL(pendingReturn.destination, window.location.origin);
    if (destination.origin !== window.location.origin || !isPwaPath(destination.pathname)) return null;
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch (error) {
    console.warn('Ignoring invalid PAZ sign-in return address:', error);
    return null;
  }
};
