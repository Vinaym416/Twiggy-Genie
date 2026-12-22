import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_THRESHOLD,
  approvalsRemaining,
  approvalsRequiredFor,
  isConfirmationExpired,
  requiresSecondConfirmation,
} from '../src/policy/index.js';

test('checkout policy enforces the exact Rs 2000 two-stage boundary', () => {
  assert.equal(HIGH_VALUE_THRESHOLD, 2000);
  assert.equal(CONFIRMATION_TTL_MS, 5 * 60 * 1000);

  assert.equal(requiresSecondConfirmation(0), false);
  assert.equal(requiresSecondConfirmation(1999), false);
  assert.equal(requiresSecondConfirmation(2000), false);
  assert.equal(requiresSecondConfirmation(2001), true);
  assert.equal(requiresSecondConfirmation(2058), true);

  assert.equal(approvalsRequiredFor(2000), 1);
  assert.equal(approvalsRequiredFor(2001), 2);

  assert.equal(approvalsRemaining('INITIAL', 2000), 1);
  assert.equal(approvalsRemaining('INITIAL', 2001), 2);
  assert.equal(approvalsRemaining('SECOND', 2058), 1);
  assert.equal(approvalsRemaining('PLACED', 343), 0);

  assert.throws(() => requiresSecondConfirmation(-1), RangeError);
  assert.throws(() => requiresSecondConfirmation(12.5), RangeError);
  assert.throws(() => approvalsRequiredFor('2000'), RangeError);
});

test('confirmation expiry is inclusive at the expiry instant', () => {
  const expiresAt = new Date('2026-03-01T10:05:00.000Z');

  assert.equal(
    isConfirmationExpired(expiresAt, new Date('2026-03-01T10:04:59.999Z')),
    false
  );
  assert.equal(
    isConfirmationExpired(expiresAt, new Date('2026-03-01T10:05:00.000Z')),
    true
  );
  assert.equal(
    isConfirmationExpired(expiresAt, new Date('2026-03-01T10:05:00.001Z')),
    true
  );
  assert.equal(
    isConfirmationExpired(expiresAt.toISOString(), expiresAt),
    true
  );
  assert.throws(() => isConfirmationExpired('not-a-date', expiresAt), RangeError);
});
