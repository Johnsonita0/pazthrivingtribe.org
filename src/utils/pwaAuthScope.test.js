import assert from 'node:assert/strict';
import test from 'node:test';
import { getPwaAuthScope } from './pwaAuthScope.js';

test('Shop and Vendor share an auth scope without crossing into Planner or PAZ World', () => {
  assert.equal(getPwaAuthScope('/shop/'), 'shop');
  assert.equal(getPwaAuthScope('/shop/vendor'), 'shop');
  assert.equal(getPwaAuthScope('/vendor'), 'shop');
  assert.equal(getPwaAuthScope('/planner/'), 'planner');
  assert.equal(getPwaAuthScope('/paz-world/'), 'world');
  assert.equal(getPwaAuthScope('/'), null);
});
