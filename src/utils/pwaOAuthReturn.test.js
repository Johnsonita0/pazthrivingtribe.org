import assert from 'node:assert/strict';
import test from 'node:test';
import { clearPwaOAuthReturn, consumePwaOAuthReturn, rememberPwaOAuthReturn } from './pwaOAuthReturn.js';

test('PWA OAuth return targets stay in-scope, retain route state, and expire', () => {
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    location: { origin: 'https://pazthrivingtribe.org' },
    localStorage: {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key)
    }
  };

  const originalNow = Date.now;
  try {
    rememberPwaOAuthReturn('https://pazthrivingtribe.org/planner/?year=2027&mentorStep=welcome');
    assert.equal(consumePwaOAuthReturn(), '/planner/?year=2027&mentorStep=welcome');
    assert.equal(consumePwaOAuthReturn(), null);
    assert.throws(() => rememberPwaOAuthReturn('https://example.com/shop/'), /within a PAZ app/);

    Date.now = () => 1_000;
    rememberPwaOAuthReturn('/shop/');
    Date.now = () => 1_000 + 15 * 60 * 1000 + 1;
    assert.equal(consumePwaOAuthReturn(), null);
  } finally {
    Date.now = originalNow;
    clearPwaOAuthReturn();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
