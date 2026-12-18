import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRaceCourse, project, unproject } from '../src/crew-race/illustration.js';
import { Box3,Group,Vector3 } from 'three';
import { cameraRail, coursePosition, flightAt, makeFlightPlan, occupiedPositions, retimeFlight, worldXZ } from '../src/crew-race/flight-path.js';
import { angleDelta, geographic, radius, surfacePoint } from '../src/crew-race/geodesy.js';
import { clearance, explorer, flightCamera } from '../src/crew-race/atlas-camera.js';
import { courseTunnels } from '../src/crew-race/tunnels.js';
import { tunnelSection } from '../src/crew-race/tunnel-cutaways.js';
import { vehicles } from '../src/crew-race/models.js';
import { buildCourse } from '../src/crew-race/track.js';

test('the inset and uploaded boat, road and tunnel geometry end at the exact leader, not the next sample',()=>{
  const c=createRaceCourse(true),field={at:()=>0,cover:()=>6,coordinates:()=>[8,47]},net=courseTunnels(c,field);
  const key=(x,z)=>`${Math.fround(x)},${Math.fround(z)}`;
  for(const end of [0,c.waterEnd*.43,.21,c.railStart+(c.railEnd-c.railStart)*.347,1]) {
    const group=new Group(),trace=buildCourse(group,c,field,{value:0},net,end);trace(20);
    if(!end) {assert.equal(group.children.length,0);continue;}
    const {x,y}=c.pose(end),last=worldXZ(unproject([x,y])),tip=key(...last),allowed=new Set(c.prefix(end).map(pt=>key(...worldXZ(unproject(pt)))));
    assert.deepEqual(c.prefix(end,12).at(-1),[x,y]);
    let ribbonTip=false,lineTip=false,mouths=0;
    for(const obj of group.children) {
      if(obj.isInstancedMesh) mouths+=obj.count;
      const {spine,instanceStart,instanceEnd}=obj.geometry.attributes;
      for(const attr of [spine,instanceStart,instanceEnd].filter(Boolean)) for(let i=0;i<attr.count;i++) {
        const k=key(attr.getX(i),attr.getZ(i));assert.ok(allowed.has(k),'route vertex beyond the leader');
        if(k===tip) {if(attr===spine) ribbonTip=true;else lineTip=true;}
      }
    }
    assert.ok(ribbonTip && lineTip);
    assert.equal(mouths,net.mouths.filter(m=>c.progressAtIndex(m.index)<=end).length);
  }
});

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
  for(const bore of [road,train]) {
    let height=1;
    const terrain={at:()=>height},tunnels=courseTunnels(c,terrain);
    height=2.75;
    const p=(bore.start+bore.end)/2,position=tunnels.position(p);
    const g={progress:p,riders:[{id:1,color:'#fff'},{id:2,color:'#ed7'}],position};
    assert.equal(position.y,1);
    const model=new Box3().setFromObject(vehicles(c,terrain,[g]));
    assert.ok(model.min.y>=position.y && model.max.y<position.ground-.5,'all wheels and the loaded shuttle are underground');
    for(const entry of [bore.start,bore.end]) {
      const portal=tunnels.position(entry);assert.equal(portal.bore,undefined);assert.equal(portal.y,portal.ground);
    }
  }
});

test('a tunnel cutaway follows the bore floor and ends at a leader inside the bore',()=>{
  const c=createRaceCourse(true),field={at:()=>1},net=courseTunnels(c,field);
  for(const bore of [net.spans[0],net.spans.find(b=>b.kind==='rail')]) {
    for(const f of [.001,.53,.999]) {
      const p=bore.start+(bore.end-bore.start)*f,position=net.position(p),g={position,progress:p,riders:[{id:1}]};
      const surface=tunnelSection(c,net,g,p).children[1].geometry.getAttribute('position');
      const tip=new Vector3().fromBufferAttribute(surface,surface.count-4)
        .lerp(new Vector3().fromBufferAttribute(surface,surface.count-3),.5);
      assert.ok(tip.distanceTo(new Vector3(position.x,position.y+.012,position.z))<.00002);
      const box=new Box3().setFromBufferAttribute(surface);
      assert.ok(box.getSize(new Vector3()).length()<1,'neither an entire tunnel nor the future course is unmasked');
      assert.ok(net.position(p).y<position.ground);
    }
  }
});

test('boat, road, and underground stops frame riders closely; short hops and the final pullback stay continuous',()=>{
  const c=createRaceCourse(true),field={height:()=>1,at:(x,z)=>Math.sqrt((radius+1)**2-x*x-z*z)-radius},net=courseTunnels(c,field),rail=cameraRail(c,field.at);
  const tunnelStops=[net.spans[0],net.spans.find(b=>b.kind==='rail')].map(b=>(b.start+b.end)/2);
  const groups=[c.waterEnd/2,.18,.1804,...tunnelStops].map(progress=>{
    const position=net.position(progress),{x,y,z}=position;
    return {progress,position,anchor:new Vector3(x,y+.16,z),riders:[{id:1}]};
  });
  const plan=makeFlightPlan(groups,rail.timing(.5,groups)),nav=flightCamera(rail,field,new Vector3()),overview={eye:new Vector3(15,340,90),look:new Vector3(),anchor:new Vector3()};
  const pose=t=>nav(flightAt(plan,t),overview,.5);
  for(const s of plan.shots.filter(s=>s.kind==='rider')) {
    const mid=pose(s.start+(s.enterClose?3.2:0)+1.4);
    assert.ok(mid.look.distanceTo(s.stop.anchor)<1e-8 && mid.eye.distanceTo(mid.look)<2 && clearance(mid.eye,field)>=.249);
    for(const t of [s.start,s.start+s.duration]) {
      const a=pose(t-.0001),b=pose(t+.0001);
      assert.ok(a.eye.distanceTo(b.eye)<.001 && a.look.distanceTo(b.look)<.001);
    }
  }
  const last=plan.shots.at(-1),start=pose(last.start);
  assert.ok(start.look.distanceTo(groups.at(-1).anchor)<1e-8 && start.eye.distanceTo(start.look)<2);
  const hop=plan.shots.find(s=>s.kind==='course' && s.from===.18),half=pose(hop.start+hop.duration/2);
  assert.ok(half.eye.distanceTo(half.look)<1 && half.look.distanceTo(groups[1].anchor)>.01,'move to the next rider without climbing away');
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
  for (const progress of [.05,.4,.74]) {
    const t=retimeFlight({kind:'rider',progress,t:.5},next);
    const shot=flightAt(next,t);
    assert.equal(shot.kind,'course');
    assert.ok(Math.abs(shot.progress-progress)<1e-8);
  }
  const back=flightAt(next,retimeFlight({kind:'course',progress:.91,t:.2},next));
  assert.equal(back.kind,'rider');assert.equal(back.progress,.75);
});

test('seasonal flights stop at tied leaders and pull back from there; only an explicit full preview continues',()=>{
  const groups=occupiedPositions([{id:1,progress:.1623},{id:2,progress:.1623},{id:3,progress:.05}]);
  const hidden=makeFlightPlan(groups),full=makeFlightPlan(groups,undefined,1);
  for(let t=0;t<=hidden.duration+1;t+=.037) {
    const shot=flightAt(hidden,t);assert.ok(shot.progress<=.1623+1e-10 && shot.rolling===undefined);
  }
  assert.equal(hidden.shots.at(-2).stop.riders.length,2);
  assert.equal(hidden.shots.at(-1).from,.1623);assert.equal(full.shots.at(-2).to,1);
  assert.ok(!makeFlightPlan([]).shots.some(s=>s.kind==='course'));
});

test('long gaps accelerate away from occupied positions without speeding through short gaps or whipping around bends',()=>{
  const c=createRaceCourse(true),field=(x,z)=>1.4+.9*Math.sin(x*.31)*Math.cos(z*.27);
  const rail=cameraRail(c,field),stops=[{progress:.18},{progress:.19},{progress:.6}];
  const pace=rail.timing(.5,stops),plan=makeFlightPlan([],pace,1),shot=plan.shots.find(s=>s.kind==='course');
  let last,totalYaw=0,peakYaw=0,fastest=0;
  for(let t=0;t<shot.duration;t+=.1) {
    const p=flightAt(plan,shot.start+t).progress,q=rail.pose(p),[x,y,z]=q.eye;
    assert.ok(y-field(x,z)>3);
    const toRider=Math.atan2(q.anchor[0]-x,z-q.anchor[2]);
    assert.ok(Math.abs(angleDelta(q.heading,toRider))<.20,'keep the road in a narrow portrait view');
    if(last) {
      const speed=Math.hypot(x-last.eye[0],z-last.eye[2])/.1;
      fastest=Math.max(fastest,speed);
      assert.ok(speed>4.9 && speed<11.15,`cruise ${speed} km/s`);
      if(stops.some(s=>Math.abs(rail.distanceAt(s.progress)-rail.distanceAt(p))<8)) assert.ok(Math.abs(speed-5)<.075);
      assert.ok(Math.abs(y-last.eye[1])/(speed*.1)<.19,'do not bob over local terrain');
      const turn=Math.abs(angleDelta(last.heading,q.heading));
      totalYaw+=turn;peakYaw=Math.max(peakYaw,turn/.1);
    }
    last=q;
  }
  assert.ok(fastest>10.9 && pace.timeAt(1)<rail.length/5*.80,'long empty stretches take materially less time');
  assert.ok(totalYaw<16 && peakYaw<.47,'no street-by-street steering, including at the Sent reversal');
});

test('only an in-frame landmark moderates cruise; overlapping sights do not stack or stop it',()=>{
  const course=createRaceCourse(true),ground=()=>0,p=.25;
  const view=cameraRail(course,ground).pose(p),right=[Math.cos(view.heading),Math.sin(view.heading)];
  const x=view.anchor[0]+right[0]*5.2,z=view.anchor[2]+right[1]*5.2;
  const marker={name:'Spire',xz:[x,z],height:.16,reach:22};
  const behind={...marker,name:'Behind',xz:[view.eye[0]-4*Math.sin(view.heading),view.eye[2]+4*Math.cos(view.heading)]};
  const rail=cameraRail(course,ground,[marker,{...marker,name:'Second spire'},behind]);
  const desktop=rail.timing(1.8,[{progress:p}]),phone=rail.timing(.42,[{progress:p}]);
  const speed=t=>(rail.distanceAt(p+.0001)-rail.distanceAt(p-.0001))/(t.timeAt(p+.0001)-t.timeAt(p-.0001));
  assert.equal(desktop.landmarkAt(p),'Spire');
  assert.equal(phone.landmarkAt(p),null);
  assert.ok(speed(desktop)>=3.84 && speed(desktop)<4.8);
  assert.ok(Math.abs(speed(phone)-5)<.001);
  assert.ok(speed(rail.timing(1.8))<speed(rail.timing(.42))-1,'visible sights also moderate the faster transfer');
  const rx=.07*view.eye[0]+.93*x,rz=.07*view.eye[2]+.93*z;
  const ridge=(x,z)=>Math.hypot(x-rx,z-rz)<.7?3:0;
  assert.equal(cameraRail(course,ridge,[marker]).timing(1.8).landmarkAt(p),null,'do not slow for a spire behind a ridge');
});

test('stop ramps preserve the supplied pace and never burst between adjacent riders',()=>{
  const pace={timeAt:p=>p*100,progressAt:s=>s/100};
  const plan=makeFlightPlan(occupiedPositions([{progress:.1},{progress:.88},{progress:.8801}]),pace);
  for(const s of plan.shots.filter(s=>s.kind==='course' && s.duration>4)) {
    for(const t of [1.9,s.duration/2,s.duration-1.9]) {
      const delta=flightAt(plan,s.start+t+.05).progress-flightAt(plan,s.start+t).progress;
      assert.ok(Math.abs(delta-.0005)<1e-10,'do not apply the stop ramp outside the approach and departure');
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
  const plan=makeFlightPlan([],rail.timing(1.7),1),delta=.002;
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
