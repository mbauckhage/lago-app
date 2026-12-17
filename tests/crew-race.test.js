import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRaceCourse, project, unproject } from '../src/crew-race/illustration.js';
import { Vector3 } from 'three';
import { cameraRail, coursePosition, flightAt, makeFlightPlan, occupiedPositions, retimeFlight, worldXZ } from '../src/crew-race/flight-path.js';
import { angleDelta, geographic, radius, surfacePoint } from '../src/crew-race/geodesy.js';
import { explorer, flightCamera } from '../src/crew-race/atlas-camera.js';
import { courseTunnels } from '../src/crew-race/tunnels.js';
import { vehicles } from '../src/crew-race/models.js';

test('ridge crossings have paired portals, a buried floor and no surface kart; mountain passes stay open',()=>{
  const c=createRaceCourse(true),field={at:()=>1},net=courseTunnels(c,field);
  const nearest=ll=>{const [x,z]=worldXZ(ll);let best=Infinity,index=0;net.points.forEach(([a,b],i)=>{
    const d=Math.hypot(a-x,b-z);if(d<best) {best=d;index=i;}
  });return c.progressAtIndex(index);};
  const road=net.at(nearest([8.9004,46.4281])),train=net.at((c.railStart+c.railEnd)/2);
  assert.equal(road.kind,'road');assert.equal(train.kind,'rail');
  for(const ll of [[8.385,46.478],[9.17,46.49],[9.728,46.472],[10.336,46.817]]) assert.equal(net.at(nearest(ll)),undefined);
  for(const b of net.spans) {
    assert.equal(net.mouths.filter(m=>m.bore===b).length,2);
    assert.ok(b.start>=c.waterEnd && b.start<b.end);
    assert.equal(net.floor(b,b.start,b.y0),b.y0);assert.equal(net.floor(b,b.end,b.y1),b.y1);
    assert.ok(net.floor(b,(b.start+b.end)/2,2.75)<2.62);
    assert.equal(net.covered[b.first],0);assert.equal(net.covered[b.first+1],1);
  }
  assert.equal(vehicles(c,field,[{progress:(road.start+road.end)/2,bore:road,riders:[{id:1,color:'#fff'}]}]).children.length,0);
});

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

test('ordinary flight gains equal map distance on climbs, flats and bends with a high, quiet camera',()=>{
  const c=createRaceCourse(true),field=(x,z)=>1.4+.9*Math.sin(x*.31)*Math.cos(z*.27);
  const rail=cameraRail(c,field),plan=makeFlightPlan([],rail.timing(.5)),shot=plan.shots.find(s=>s.kind==='course');
  let last,totalYaw=0,peakYaw=0;
  for(let t=0;t<shot.duration;t+=.1) {
    const q=rail.pose(flightAt(plan,shot.start+t).progress),[x,y,z]=q.eye;
    assert.ok(y-field(x,z)>3);
    const toRider=Math.atan2(q.anchor[0]-x,z-q.anchor[2]);
    assert.ok(Math.abs(angleDelta(q.heading,toRider))<.20,'keep the road in a narrow portrait view');
    if(last) {
      const speed=Math.hypot(x-last.eye[0],z-last.eye[2])/.1;
      assert.ok(Math.abs(speed-5)<.065,`cruise ${speed} km/s`);
      assert.ok(Math.abs(y-last.eye[1])/.1<.93,'do not bob over local terrain');
      const turn=Math.abs(angleDelta(last.heading,q.heading));
      totalYaw+=turn;peakYaw=Math.max(peakYaw,turn/.1);
    }
    last=q;
  }
  assert.ok(totalYaw<16 && peakYaw<.47,'no street-by-street steering, including at the Sent reversal');
});

test('only an in-frame landmark moderates cruise; overlapping sights do not stack or stop it',()=>{
  const course=createRaceCourse(true),ground=()=>0,p=.25;
  const view=cameraRail(course,ground).pose(p),right=[Math.cos(view.heading),Math.sin(view.heading)];
  const x=view.anchor[0]+right[0]*5.2,z=view.anchor[2]+right[1]*5.2;
  const marker={name:'Spire',xz:[x,z],height:.16,reach:22};
  const behind={...marker,name:'Behind',xz:[view.eye[0]-4*Math.sin(view.heading),view.eye[2]+4*Math.cos(view.heading)]};
  const rail=cameraRail(course,ground,[marker,{...marker,name:'Second spire'},behind]);
  const desktop=rail.timing(1.8),phone=rail.timing(.42);
  const speed=t=>(rail.distanceAt(p+.0001)-rail.distanceAt(p-.0001))/(t.timeAt(p+.0001)-t.timeAt(p-.0001));
  assert.equal(desktop.landmarkAt(p),'Spire');
  assert.equal(phone.landmarkAt(p),null);
  assert.ok(speed(desktop)>=3.84 && speed(desktop)<4.8);
  assert.ok(Math.abs(speed(phone)-5)<.001);
  const rx=.07*view.eye[0]+.93*x,rz=.07*view.eye[2]+.93*z;
  const ridge=(x,z)=>Math.hypot(x-rx,z-rz)<.7?3:0;
  assert.equal(cameraRail(course,ridge,[marker]).timing(1.8).landmarkAt(p),null,'do not slow for a spire behind a ridge');
});

test('only the short approach and departure around occupied positions interrupt cruise',()=>{
  const pace={timeAt:p=>p*100,progressAt:s=>s/100};
  const plan=makeFlightPlan(occupiedPositions([{progress:.1},{progress:.88},{progress:.8801}]),pace);
  for(const s of plan.shots.filter(s=>s.kind==='course' && s.duration>4)) {
    for(const t of [1.9,s.duration/2,s.duration-1.9]) {
      const delta=flightAt(plan,s.start+t+.05).progress-flightAt(plan,s.start+t).progress;
      assert.ok(Math.abs(delta-.0005)<1e-10,'cruise speed is independent of the spacing between members');
    }
  }
  const tiny=plan.shots.find(s=>s.kind==='course' && s.from===.88);
  assert.ok(tiny.duration<1);
  const mid=tiny.start+tiny.duration/2;
  assert.ok(flightAt(plan,mid+.01).progress-flightAt(plan,mid).progress<.00005,'no burst of speed between adjacent riders');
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
  const plan=makeFlightPlan([],rail.timing(1.7)),delta=.002;
  for(const s of plan.shots.filter(s=>s.kind==='course'||s.kind==='pullback')) {
    const eye=t=>fly(flightAt(plan,t),overview).eye;
    const left=eye(s.start).sub(eye(s.start-delta)).divideScalar(delta);
    const right=eye(s.start+delta).sub(eye(s.start)).divideScalar(delta);
    assert.ok(left.distanceTo(right)<.12,'enter and leave the lap already moving at cruise speed');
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
