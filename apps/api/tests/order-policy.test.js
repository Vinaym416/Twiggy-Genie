import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANCELABLE_ORDER_STATUSES,
  ORDER_STATUSES,
  ORDER_TIMELINE_STEPS,
  buildOrderTimeline,
  deriveOrderStatus,
  isOrderCancelable,
} from '../src/policy/index.js';

const T0 = new Date('2026-12-22T10:00:00.000Z');
const at = (seconds) => new Date(T0.getTime() + seconds * 1000);

test('compressed simulator timeline matches the contract offsets', () => {
  assert.deepEqual(
    ORDER_TIMELINE_STEPS.map((step) => [step.status, step.offsetSeconds]),
    [
      ['PLACED', 0],
      ['ACCEPTED', 10],
      ['PREPARING', 25],
      ['OUT_FOR_DELIVERY', 55],
      ['DELIVERED', 90],
    ]
  );
  assert.deepEqual(ORDER_STATUSES, [
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]);
  assert.deepEqual(CANCELABLE_ORDER_STATUSES, ['PLACED', 'ACCEPTED']);
});

test('deriveOrderStatus advances monotonically from persisted createdAt', () => {
  const expected = [
    [-5, 'PLACED'],
    [0, 'PLACED'],
    [9.999, 'PLACED'],
    [10, 'ACCEPTED'],
    [24.999, 'ACCEPTED'],
    [25, 'PREPARING'],
    [54.999, 'PREPARING'],
    [55, 'OUT_FOR_DELIVERY'],
    [89.999, 'OUT_FOR_DELIVERY'],
    [90, 'DELIVERED'],
    [3600, 'DELIVERED'],
  ];

  const rank = new Map(ORDER_TIMELINE_STEPS.map((step, i) => [step.status, i]));
  let previousRank = -1;
  for (const [seconds, status] of expected) {
    const derived = deriveOrderStatus(T0, null, at(seconds));
    assert.equal(derived, status, `at ${seconds}s`);
    const currentRank = rank.get(derived);
    assert.ok(currentRank >= previousRank, `monotonic at ${seconds}s`);
    previousRank = currentRank;
  }

  assert.equal(deriveOrderStatus(T0.toISOString(), null, at(25)), 'PREPARING');
});

test('cancelledAt is terminal regardless of elapsed time', () => {
  const cancelledAt = at(12);
  for (const seconds of [12, 25, 55, 90, 5000]) {
    assert.equal(
      deriveOrderStatus(T0, cancelledAt, at(seconds)),
      'CANCELLED',
      `at ${seconds}s`
    );
  }
  assert.equal(deriveOrderStatus(T0, at(0), at(0)), 'CANCELLED');
  assert.equal(isOrderCancelable('CANCELLED'), false);
});

test('only PLACED and ACCEPTED can be cancelled', () => {
  assert.equal(isOrderCancelable('PLACED'), true);
  assert.equal(isOrderCancelable('ACCEPTED'), true);
  for (const status of [
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]) {
    assert.equal(isOrderCancelable(status), false, status);
  }
});

test('active timeline exposes deterministic completed flags and ISO times', () => {
  assert.deepEqual(buildOrderTimeline(T0, null, at(24)), [
    {
      status: 'PLACED',
      offset_seconds: 0,
      at: '2026-12-22T10:00:00.000Z',
      completed: true,
    },
    {
      status: 'ACCEPTED',
      offset_seconds: 10,
      at: '2026-12-22T10:00:10.000Z',
      completed: true,
    },
    {
      status: 'PREPARING',
      offset_seconds: 25,
      at: '2026-12-22T10:00:25.000Z',
      completed: false,
    },
    {
      status: 'OUT_FOR_DELIVERY',
      offset_seconds: 55,
      at: '2026-12-22T10:00:55.000Z',
      completed: false,
    },
    {
      status: 'DELIVERED',
      offset_seconds: 90,
      at: '2026-12-22T10:01:30.000Z',
      completed: false,
    },
  ]);
});

test('cancelled timeline stops at the cancellation event', () => {
  const timeline = buildOrderTimeline(T0, at(12), at(500));
  assert.deepEqual(
    timeline.map((event) => [event.status, event.offset_seconds, event.completed]),
    [
      ['PLACED', 0, true],
      ['ACCEPTED', 10, true],
      ['CANCELLED', 12, true],
    ]
  );
  assert.equal(timeline[2].at, '2026-12-22T10:00:12.000Z');

  const cancelledAtEntry = buildOrderTimeline(T0, at(0), at(100));
  assert.deepEqual(
    cancelledAtEntry.map((event) => [event.status, event.offset_seconds]),
    [
      ['PLACED', 0],
      ['CANCELLED', 0],
    ]
  );

  const lateCancel = buildOrderTimeline(T0, at(20), at(100));
  assert.deepEqual(
    lateCancel.map((event) => [event.status, event.offset_seconds]),
    [
      ['PLACED', 0],
      ['ACCEPTED', 10],
      ['CANCELLED', 20],
    ]
  );
});

test('order policy rejects invalid timestamps', () => {
  assert.throws(() => deriveOrderStatus('not-a-date', null, T0), RangeError);
  assert.throws(() => deriveOrderStatus(T0, null, 'nope'), RangeError);
  assert.throws(() => deriveOrderStatus(T0, 'nope', T0), RangeError);
  assert.throws(() => buildOrderTimeline(T0, 'nope', T0), RangeError);
});
