import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRaceCourse, project, unproject } from '../src/crew-race/illustration.js';
import { Vector3 } from 'three';
import { cameraRail, coursePosition, flightAt, makeFlightPlan, occupiedPositions, retimeFlight, worldXZ } from '../src/crew-race/flight-path.js';
import { angleDelta, geographic, radius, surfacePoint } from '../src/crew-race/geodesy.js';
import { explorer, flightCamera } from '../src/crew-race/atlas-camera.js';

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

test('a forward rail stays above terrain and turns at a bounded rate through bends and a tied stop',()=>{
  const c=createRaceCourse(true),field=(x,z)=>1.4+.9*Math.sin(x*.31)*Math.cos(z*.27);
  const rail=cameraRail(c,field),plan=makeFlightPlan(occupiedPositions([{id:1,progress:.80},{id:2,progress:.80}]),rail);
  let last,change=0,framed=0;
  for(let sec=0;sec<plan.duration;sec+=.07) {
    const shot=flightAt(plan,sec);if(!['rider','course'].includes(shot.kind)) continue;
    const q=rail.pose(shot.progress),[x,y,z]=q.eye,dx=q.anchor[0]-x,dz=q.anchor[2]-z;
    assert.ok(y-field(x,z)>=.298);
    if(Math.hypot(dx,dz)>.28) {
      assert.ok(Math.cos(angleDelta(Math.atan2(dx,-dz),q.heading))>.94,'camera does not face the road ahead');framed++;
    }
    if(last!==undefined) change=Math.max(change,Math.abs(angleDelta(last,q.heading))/.07);
    last=q.heading;
  }
  assert.ok(change<.95 && framed>1000);
});

test('shot boundaries and the first manual orbit preserve the rendered eye and sightline',()=>{
  const h=1.3,field={height:()=>h},ground=(x,z)=>(2*radius*h+h*h-x*x-z*z)/(Math.sqrt((radius+h)**2-x*x-z*z)+radius);
  const c=createRaceCourse(true),rail=cameraRail(c,ground),[x,z]=coursePosition(c,0);
  const home=new Vector3(x,ground(x,z)+.13,z),fly=flightCamera(rail,field,home);
  const overview={eye:new Vector3(15,340,90),look:new Vector3(0,h,0),anchor:new Vector3(0,h,0)};
  const at=(kind,p,t)=>fly({kind,progress:p,t},overview);
  for(const [a,b] of [[at('orbit',0,1),at('arrival',0,0)],[at('arrival',0,1),at('course',0,0)],
    [at('course',.8,1),at('rider',.8,0)],[at('rider',.8,1),at('course',.8,0)],
    [at('course',1,1),at('pullback',1,0)],[at('pullback',1,1),overview]]) {
    assert.ok(a.eye.distanceTo(b.eye)<1e-6 && a.look.distanceTo(b.look)<1e-6);
  }
  const a=at('course',.80,.4),nav=explorer(field);
  nav.adopt(a.eye,a.look);
  const b=nav.pose(.016);
  assert.ok(a.eye.distanceTo(b.eye)<.001);
  assert.ok(a.look.clone().sub(a.eye).angleTo(b.look.clone().sub(b.eye))<.0001);
  const uphill=a.eye.clone().add(new Vector3(3,.7,1));
  nav.adopt(a.eye,uphill);nav.rotate(0,0,700);
  const airborne=nav.pose(.016);
  assert.ok(airborne.eye.distanceTo(a.eye)<.001,'no terrain hit must not snap the pivot to ground');
  assert.ok(airborne.look.clone().sub(airborne.eye).angleTo(uphill.sub(a.eye))<.0001);
});

test('globe navigation preserves geography beyond the Alps and across the antimeridian',()=>{
  const nav=explorer({height:()=>.4});
  for(const ll of [[-122.42,37.77],[138.73,35.36],[-179.98,-17.9],[179.98,68.4]]) {
    const q=geographic(...surfacePoint(...ll,3.8));
    assert.ok(Math.hypot(q[0]-ll[0],q[1]-ll[1])<1e-8);
    nav.set(ll,100,Math.PI,1.1);nav.pan(-300,0,600);
    const a=nav.pose(.016).anchor, shifted=geographic(a.x,a.y,a.z);
    assert.ok(Math.abs(angleDelta(shifted[0]*Math.PI/180,ll[0]*Math.PI/180))>.004);
  }
});
