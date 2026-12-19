import assert from 'node:assert/strict';
import { test } from 'node:test';
import { raceStandings } from '../src/crew-race/standings.js';
import { tileCourse } from '../src/crew-race/tile.js';

const date = { year: 2026, ordinal: 292, daysInYear: 365 };
const member = (id, points) => ({ id, name: 'Anna' + id + ' Test', race_year: date.year, race_points: points });
const layout = riders => tileCourse(riders, 208, 120, name => name.length * 7);

test('crew tile ends at the leader and uses the race progress for this season', () => {
  assert.equal(layout([]), null);
  const riders = raceStandings([member(1, 10), member(2, 20), member(3, -5), { ...member(4, 30), race_year: 2025 }], date);
  assert.deepEqual(riders.map(r => r.progress), [.8, .4, 0, 0]);
  const { dots, line, start } = layout(riders);
  assert.equal(dots[0].name, 'Anna2');
  assert.equal(line.split(' ').at(-1), dots[0].x.toFixed(1) + ',' + dots[0].y.toFixed(1));
  assert.equal(dots[3].x, start.x);
  assert.equal(dots[3].y, start.y);
});

test('tied leaders retain one position and separate first-name bubbles', () => {
  const { dots, labels } = layout(raceStandings(Array.from({ length: 20 }, (_, i) => member(i, 0)), date));
  assert.equal(dots.length, 20);
  assert.ok(dots.every(d => d.leader && d.x === dots[0].x && d.y === dots[0].y));
  assert.ok(labels.length >= 5);
  for (const [i, a] of labels.entries()) {
    assert.ok(a.x >= a.half && a.x + a.half <= 208 && a.y >= 10 && a.y <= 110);
    for (const b of labels.slice(i+1)) {
      assert.ok(Math.abs(a.y-b.y) >= 20 || Math.abs(a.x-b.x) >= a.half + b.half);
    }
  }
});
