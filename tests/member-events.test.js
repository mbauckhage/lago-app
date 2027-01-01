import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memberEvents } from '../src/member-events.js';
import { DateTime } from 'luxon';import { calendarMonth, overviewEvents } from '../src/overview-events.js';

const events = [
  { id: 3, host_id: 7, guests: [{ id: 7 }], cancelled: true },
  { id: 2, host_id: 8, guests: [{ id: 7, status: 'Declined' }] },
  { id: 1, host_id: 8, guests: [{ id: 7, status: null }] },
  { id: 0, host_id: 9, guests: [] }
];
test('own events use stable member IDs and retain cancelled events', () => {
  assert.deepEqual(memberEvents(events, 7, 'own').map(e => e.id), [3]);
});
test('all events include invitations regardless of response without duplicating hosted events', () => {
  assert.deepEqual(memberEvents(events, 7, 'all').map(e => e.id), [3, 2, 1]);
});
test('unknown and unselected members have no visible events', () => {
  assert.deepEqual(memberEvents(events, 10, 'all'), []);
  assert.deepEqual(memberEvents(events, null, 'own'), []);
});

test('the overview shows the most recently started running event first, then upcoming events', () => {
  const scheduled = [
    { id: 1, startsAt: 300, finished: false },
    { id: 2, startsAt: 40, finished: true },
    { id: 3, startsAt: 80, finished: false },
    { id: 4, startsAt: 100, finished: false },
    { id: 5, startsAt: 200, finished: false }
  ];
  assert.deepEqual(overviewEvents(scheduled, 100).map(event => event.id), [4, 3, 5, 1]);
  assert.deepEqual(scheduled.map(event => event.id), [1, 2, 3, 4, 5]);
});

test('past events remain under all events, including past hosted events', () => {
  const past = { id: 4, host_id: 7, guests: [], finished: true };
  assert.deepEqual(memberEvents([past, ...events], 7, 'all').map(event => event.id), [4, 3, 2, 1]);
  assert.deepEqual(memberEvents([past, ...events], 7, 'own').map(event => event.id), [3]);
});

test('a finished event stays in the month grid and day agenda after leaving the overview', () => {
  const past = { date: '2026-12-05', time: '10:00', finished: true };
  const events = [past, { ...past, date: '2026-11-05' }];
  const month = calendarMonth(events, [], DateTime.fromISO('2026-12-01', { zone: 'Europe/Zurich' }));
  assert.deepEqual(month.days[4].events, [past]);
  assert.deepEqual(month.agenda(past.date), [past]);
  assert.deepEqual(month.agenda(null), [past]);
  assert.deepEqual(overviewEvents(events, Date.parse('2026-12-18')), []);
});

test('unseen invitations precede seen events without changing the date order within each group', () => {
  const scheduled = [
    { id: 1, startsAt: 110, unseen: false },
    { id: 2, startsAt: 400, unseen: true },
    { id: 3, startsAt: 200, unseen: true },
    { id: 4, startsAt: 80, unseen: false },
    { id: 5, startsAt: 50, unseen: true, finished: true },
    { id: 6, startsAt: 120, unseen: true, status: 'Going' },
    { id: 7, startsAt: 130, unseen: true, mine: true }
  ];
  assert.deepEqual(overviewEvents(scheduled, 100).map(e => e.id), [3, 2, 4, 1, 6, 7]);
  scheduled[2].unseen = false;
  assert.deepEqual(overviewEvents(scheduled, 100).map(e => e.id), [2, 4, 1, 6, 7, 3]);
});
