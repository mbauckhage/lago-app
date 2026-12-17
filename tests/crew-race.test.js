import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRaceCourse, project, unproject } from '../src/crew-race/illustration.js';
import { coursePosition, flightAt, makeFlightPlan, occupiedPositions, retimeFlight, worldXZ } from '../src/crew-race/flight-path.js';

test('the flight, kart map and inset meet at the start, dock and Vereina stations', () => {
  const c = createRaceCourse(true);
  for (const [t, ll] of [[0,[8.815,47.226]],[c.waterEnd,[8.780,47.204]],
    [c.railStart,[10.096,46.762]],[c.railEnd,[9.884,46.856]],[1,[8.815,47.226]]]) {
    const actual = coursePosition(c,t), expected = worldXZ(ll);
    assert.ok(Math.hypot(actual[0]-expected[0],actual[1]-expected[1]) < 1e-8);
    const {x,y}=c.pose(t);
    assert.deepEqual(project(unproject([x,y])).map(Math.round),[x,y].map(Math.round));
  }
});

test('the camera reaches every occupied distance in order, holds ties together and pulls back even with no riders', () => {
  const rows = [{id:1,progress:1},{id:2,progress:.4},{id:3,progress:.4},{id:4,progress:0}];
  const plan=makeFlightPlan(occupiedPositions(rows));
  assert.deepEqual(plan.shots.map(s=>s.kind),['orbit','arrival','rider','course','rider','course','rider','pullback']);
  const stop=plan.shots.find(s=>s.stop?.progress===.4);
  assert.deepEqual(stop.stop.riders.map(r=>r.id),[2,3]);
  assert.equal(flightAt(plan,stop.start+1).progress,.4);
  const v=flightAt(plan,stop.start-.01).progress;
  assert.ok(.4-v<.00001);
  for (const p of [plan,makeFlightPlan([])]) assert.equal(flightAt(p,p.duration).kind,'overview');
});

test('live score changes preserve current along-track distance without replaying the opening', () => {
  const next=makeFlightPlan(occupiedPositions([{id:1,progress:.75}]));
  for (const progress of [.05,.4,.76,.999]) {
    const t=retimeFlight({kind:'rider',progress,t:.5},next);
    const shot=flightAt(next,t);
    assert.equal(shot.kind,'course');
    assert.ok(Math.abs(shot.progress-progress)<1e-8);
  }
});
