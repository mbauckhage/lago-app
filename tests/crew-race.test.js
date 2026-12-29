import { test } from 'node:test';
import { sceneDay } from '../src/crew-race/sun.js';
import { promoScores } from '../vite.config.js';
import { racePreview, raceProgress, raceStandings } from '../src/crew-race/standings.js';
import assert from 'node:assert/strict';
import { createRaceCourse, project, unproject } from '../src/crew-race/illustration.js';
import { Box3,Group,Matrix4,PerspectiveCamera,Vector3 } from 'three';
import { cameraRail, coursePlaces, coursePosition, flightAt, flightFov, makeFlightPlan, occupiedPositions, retimeFlight, worldXZ } from '../src/crew-race/flight-path.js';
import { angleDelta, geographic, radius, surfacePoint } from '../src/crew-race/geodesy.js';
import { clearance, explorer, flightCamera, riderCamera } from '../src/crew-race/atlas-camera.js';
import { courseTunnels } from '../src/crew-race/tunnels.js';
import { tunnelSection } from '../src/crew-race/tunnel-cutaways.js';
import { vehicles } from '../src/crew-race/models.js';
import { seedamm } from '../src/crew-race/seedamm.js';
import { buildCourse } from '../src/crew-race/track.js';
import { kerb,mappedStreetMetres,raceRoad } from '../src/crew-race/race-road.js';

test('the inset and uploaded road and tunnel geometry end at the exact leader, not the next sample',()=>{
  const c=createRaceCourse(),field={at:(x,z)=>Math.sqrt(radius**2-x*x-z*z)-radius,cover:()=>6,coordinates:()=>[8,47]},net=courseTunnels(c,field);
  const key=(x,z)=>`${Math.fround(x)},${Math.fround(z)}`;
  const [a,b]=c.seedamm.spans[1];
  for(const end of [0,c.progressAtIndex(1)*.43,(c.progressAtIndex(a)+c.progressAtIndex(b))/2,.21,c.railStart+(c.railEnd-c.railStart)*.347,1]) {
    const group=new Group(),road=raceRoad(c,field,net),trace=buildCourse(group,c,field,{value:0},net,end,road);trace(20);
    if(!end) {assert.equal(group.children.length,0);continue;}
    const {x,y}=c.pose(end),last=worldXZ(unproject([x,y])),tip=key(...last),allowed=new Set(c.prefix(end).map(pt=>key(...worldXZ(unproject(pt)))));
    for(let i=0;i<c.indexAt(end)+(end>c.progressAtIndex(c.indexAt(end))?1:0);i++) {
      if(i>=c.railStartIndex && i<c.railEndIndex) continue;
      for(const row of road.section(i,end)) allowed.add(key(row.x,row.z));
    }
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
    assert.ok(ribbonTip && lineTip,`progress ${end}: ribbon ${ribbonTip}, line ${lineTip}`);
    assert.equal(mouths,net.mouths.filter(m=>c.progressAtIndex(m.index)<=end).length);
  }
});

test('a crew tied at zero gets a moving pass over the cars on the Seedamm starting grid without revealing unearned track',()=>{
  const c=createRaceCourse(),field={height:()=>1,at:(x,z)=>Math.sqrt((radius+1)**2-x*x-z*z)-radius};
  const net=courseTunnels(c,field),rail=cameraRail(c,field.at,[],net);
  const road=raceRoad(c,field,net),position=net.position(0),anchor=new Vector3(position.x,position.y+.003,position.z);
  const g={position,anchor,progress:0,riders:[{id:1,color:'#fff'},{id:2,color:'#ed7'}]};
  const [mesh]=vehicles(c,[g],road).children,centres=[];
  assert.equal(mesh.count,12);
  for(let i=0;i<mesh.count;i+=6) {
    assert.ok(carSize(mesh,i).distanceTo(new Vector3(9.4,3.2,4))<.03);
    const m=new Matrix4();mesh.getMatrixAt(i,m);
    const body=new Vector3().setFromMatrixPosition(m);
    assert.ok(body.distanceTo(anchor)<.025 && body.y>field.at(body.x,body.z));
    centres.push(body);
  }
  const focus=riderCamera(rail,field,g);
  assert.ok(focus.eye.distanceTo(focus.look)<.09 && focus.look.equals(anchor));
  for(const aspect of [.5,1.8]) {
    const timing=rail.timing(aspect,[g]),plan=makeFlightPlan([g],timing),fly=flightCamera(rail,field,anchor);
    const course=plan.shots.find(s=>s.kind==='course'),cam=new PerspectiveCamera(flightFov,aspect,.0025,2000);
    let seen=0,last;
    for(let t=course.start;t<course.start+course.duration;t+=.04) {
      const shot=flightAt(plan,t),q=fly(shot,null);
      assert.equal(shot.progress,0);
      assert.equal(shot.stop,g);
      cam.position.copy(q.eye);cam.up.copy(q.anchor).add(new Vector3(0,radius,0)).normalize();
      cam.lookAt(q.look);cam.updateMatrixWorld();
      if(q.eye.distanceTo(anchor)<.13 && centres.every(centre=>{
        const v=centre.clone().project(cam);
        return Math.abs(v.x)<.85&&Math.abs(v.y)<.85&&v.z>0&&v.z<1;
      })) seen+=.04;
      if(last) assert.ok(q.eye.distanceTo(last)>.0001,'do not stop beside a zero-point group');
      last=q.eye;
    }
    assert.ok(seen>2,`only ${seen}s of starting-grid framing at aspect ${aspect}`);
    assert.equal(plan.end,0);
  }
});

function carSize(mesh,first) {
  const m=new Matrix4();mesh.getMatrixAt(first,m);
  const origin=new Vector3().setFromMatrixPosition(m),axes=[0,1,2].map(j=>new Vector3().setFromMatrixColumn(m,j).normalize());
  const box=new Box3(),vertices=mesh.geometry.attributes.position;
  for(let i=first;i<first+6;i++) {
    mesh.getMatrixAt(i,m);
    for(let j=0;j<vertices.count;j++) {
      const v=new Vector3().fromBufferAttribute(vertices,j).applyMatrix4(m).sub(origin);
      box.expandByPoint(new Vector3(...axes.map(axis=>axis.dot(v))));
    }
  }
  return box.getSize(new Vector3()).multiplyScalar(1000);
}

test('double-size cars stay on the original asphalt and stagger without overlap, including over Seedamm',()=>{
  const c=createRaceCourse(),field={at:()=>0,cover:()=>0,coordinates:()=>[8,47]},net=courseTunnels(c,field),road=raceRoad(c,field,net);
  const [a,b]=c.seedamm.spans[0];
  const townBend=c.progressNear(project([8.818676,47.225742]));
  const groups=[[352/365*9/73,1],[352/365*57/73,2],[(c.progressAtIndex(a)+c.progressAtIndex(b))/2,4],[townBend,4]]
    .map(([progress,n])=>({progress,position:net.position(progress),riders:Array.from({length:n},()=>({color:'#fff'}))}));
  const layer=new Group(),update=buildCourse(layer,c,field,{value:0},net,1,road);
  const mesh=layer.children.find(o=>o.geometry?.name==='RaceroadRibbon');
  const trace=layer.children.find(o=>o.name==='RaceroadTrace');
  const {spine,position}=mesh.geometry.attributes;
  for(const g of groups) {
    const {x,z}=g.position,car=vehicles(c,[g],road).children[0],count=g.riders.length;
    const bridge=net.deckAt(c.indexAt(g.progress))!==undefined;
    assert.equal(car.count,count*6);
    for(let i=0;i<count;i++) {
      const m=new Matrix4(),origin=new Vector3();car.getMatrixAt(i*6,m);origin.setFromMatrixPosition(m);
      const size=carSize(car,i*6);
      // Instance translations are Float32 in world coordinates of hundreds of kilometres.
      assert.ok(size.distanceTo(new Vector3(9.4,3.2,4))<.03,JSON.stringify(size.toArray()));
      if(i) {
        car.getMatrixAt((i-1)*6,m);
        const meters=origin.distanceTo(new Vector3().setFromMatrixPosition(m))*1000;
        assert.ok(meters>Math.hypot(9.4,4)&&meters<(g.progress===townBend?30:16),`tied cars are ${meters} m apart`);
      }
      if(bridge) {
        const row=road.formation(g.progress,count)[i];
        assert.ok(row.left>g.position.ground && origin.y>row.left,'the body sits on the raised bridge');
      }
    }
    assert.equal(road.halfWidth(g.progress)*2,bridge?.007:g.progress===townBend?.006:.0065);
    for(const range of [.055,.22,1.25,4,50,400]) {
      update(range);
      assert.ok(trace.material.visible,'the distant portion of the road retains its trace');
      const factor=mesh.material.uniforms.widthFactor.value;
      const edge=i=>new Vector3().fromBufferAttribute(spine,i).lerp(new Vector3().fromBufferAttribute(position,i),
        factor+(1-factor)*spine.getW(i));
      const triangles=[];
      let prev=null;
      for(let i=0;i<spine.count;i+=2) {
        if(Math.hypot(spine.getX(i)-x,spine.getZ(i)-z)>1) {prev=null;continue;}
        const l=edge(i),r=edge(i+1),inset=kerb/l.distanceTo(r),pair=[l.clone().lerp(r,inset),r.clone().lerp(l,inset)];
        if(prev) triangles.push([prev[0],prev[1],pair[0]],[prev[1],pair[1],pair[0]]);
        prev=pair;
      }
      const cross=(p,a,b)=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
      for(let i=0;i<car.count;i++) {
        const matrix=new Matrix4();car.getMatrixAt(i,matrix);
        for(const lx of [-.5,.5]) for(const lz of [-.5,.5]) {
          const point=new Vector3(lx,0,lz).applyMatrix4(matrix);
          const support=triangles.find(([a,b,c])=>{
            const s=[cross(point,a,b),cross(point,b,c),cross(point,c,a)];
            return s.every(k=>k>=0)||s.every(k=>k<=0);
          });
          assert.ok(support,`rider outside asphalt at ${g.progress}, camera range ${range}`);
          if(bridge&&i%6>=2) {
            const [a,b,c]=support;
            const height=(a.y*cross(point,b,c)+b.y*cross(point,c,a)+c.y*cross(point,a,b))/cross(c,a,b);
            assert.ok(Math.abs(point.y-height)<.00005,'tyre does not touch the bridge deck');
          }
        }
      }
    }
  }
  assert.equal(mappedStreetMetres({width:'8.2 m',lanes:2,class:'primary'}),8.2);
  assert.equal(mappedStreetMetres({lanes:2,class:'primary'}),6.5);
  assert.equal(mappedStreetMetres({width:'unknown',class:'residential'}),5.5);
  const land=c.progressAtIndex(c.seedamm.last);
  assert.equal(road.halfWidth(c.progressAtIndex(b))*2,.007);
  assert.ok(Math.abs(road.halfWidth(land+.001/c.lengthKm)-road.halfWidth(land))<.000001);
});

test('street asphalt and tyres follow relief between widely spaced regional route vertices',()=>{
  const c=createRaceCourse(),i=c.indexAt(.75305);
  const flat=courseTunnels(c,{at:()=>0}),[a,b]=flat.points.slice(i,i+2);
  const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz),at=(x,z)=>{
    const t=((x-a[0])*dx+(z-a[1])*dz)/l**2;
    return .008*Math.max(0,1-2*Math.abs(t-.5));
  };
  const field={at,cover:()=>0,coordinates:()=>[8,47]},net=courseTunnels(c,field),road=raceRoad(c,field,net);
  const p=(c.progressAtIndex(i)+c.progressAtIndex(i+1))/2,row=road.sample(p);
  const group=new Group();buildCourse(group,c,field,{value:0},net,c.progressAtIndex(i+1),road);
  const {spine,position}=group.children.find(o=>o.geometry?.name==='RaceroadRibbon').geometry.attributes;
  for(let j=0;j<position.count;j++) {
    const x=position.getX(j),z=position.getZ(j);
    if(Math.hypot(spine.getX(j)-row.x,spine.getZ(j)-row.z)<l*.5)
      assert.ok(position.getY(j)>at(x,z),'the ground must not cut through the asphalt');
  }
  assert.ok(row.left>.007&&row.right>.007,'the car must ride over the sampled rise');
});

test('ridge crossings have paired portals, a buried floor and no surface kart; mountain passes stay open',()=>{
  const c=createRaceCourse(),field={at:()=>1},net=courseTunnels(c,field);
  const nearest=ll=>{const [x,z]=worldXZ(ll);let best=Infinity,index=0;net.points.forEach(([a,b],i)=>{
    const d=Math.hypot(a-x,b-z);if(d<best) {best=d;index=i;}
  });return c.progressAtIndex(index);};
  const road=net.at(nearest([8.9004,46.4281])),train=net.at((c.railStart+c.railEnd)/2);
  assert.equal(road.kind,'road');assert.equal(train.kind,'rail');
  for(const ll of [[8.385,46.478],[9.17,46.49],[9.728,46.472],[10.336,46.817]]) assert.equal(net.at(nearest(ll)),undefined);
  for(const b of net.spans) {
    assert.equal(net.mouths.filter(m=>m.bore===b).length,2);
    assert.ok(b.start>c.progressAtIndex(c.seedamm.last) && b.start<b.end);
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
    const fleet=vehicles(c,[g],raceRoad(c,terrain,tunnels)),mesh=fleet.children[0];
    const firstCar=mesh.count-6*g.riders.length;
    for(let i=firstCar;i<mesh.count;i+=6) {
      assert.ok(carSize(mesh,i).distanceTo(new Vector3(9.4,3.2,4))<.03,`wrong ${bore.kind} car size`);
      const m=new Matrix4();mesh.getMatrixAt(i+2,m);
      let floor=position.y+.012;
      if(bore.kind==='rail') {
        mesh.getMatrixAt(1,m); // The shuttle deck, not the locomotive roof.
        const deck=new Vector3().setFromMatrixColumn(m,0).length();
        assert.ok(Math.abs(deck-.42)<1e-6,'the train itself is not enlarged');
        floor=new Vector3(0,1,0).applyMatrix4(m).y;
        mesh.getMatrixAt(i+2,m);
      }
      assert.ok(Math.abs(m.elements[13]-floor)<.00001,'tyres must rest on the road or the shuttle deck');
    }
    const model=new Box3().setFromObject(fleet);
    assert.ok(model.min.y>=position.y && model.max.y<position.ground-.5,'all wheels and the loaded shuttle are underground');
    for(const entry of [bore.start,bore.end]) {
      const portal=tunnels.position(entry);assert.equal(portal.bore,undefined);assert.equal(portal.y,portal.ground);
    }
  }
});

test('a tunnel cutaway follows the bore floor and ends at a leader inside the bore',()=>{
  const c=createRaceCourse(),field={at:()=>1},net=courseTunnels(c,field);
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

test('bridge, road and underground riders receive moving low passes on the same forward camera path',()=>{
  const c=createRaceCourse(),field={height:()=>1,at:(x,z)=>Math.sqrt((radius+1)**2-x*x-z*z)-radius},net=courseTunnels(c,field),rail=cameraRail(c,field.at);
  const tunnelStops=[net.spans[0],net.spans.find(b=>b.kind==='rail')].map(b=>(b.start+b.end)/2);
  const groups=[c.progressAtIndex(c.seedamm.spans[0][1])/2,.18,.1804,...tunnelStops].map(progress=>{
    const position=net.position(progress),{x,y,z}=position;
    return {progress,position,anchor:new Vector3(x,y+.16,z),riders:[{id:1}]};
  });
  for(const aspect of [.5,1.8]) {
    const timing=rail.timing(aspect,groups),plan=makeFlightPlan(groups,timing),nav=flightCamera(rail,field,new Vector3());
    const overview={eye:new Vector3(15,340,90),look:new Vector3(),anchor:new Vector3()};
    const pose=t=>nav(flightAt(plan,t),overview,aspect);
    let previous;
    for(let t=10.4;t<plan.shots.at(-1).start;t+=.08) {
      const shot=flightAt(plan,t),q=pose(t),high=rail.pose(rail.progressAtDistance(timing.distanceAt(shot.progress)));
      if(previous) assert.ok(shot.progress>previous,'the camera must keep advancing even beside a member');
      previous=shot.progress;
      assert.ok(Math.hypot(q.eye.x-high.eye[0],q.eye.z-high.eye[2])<.56,'lowering must stay near the generalized course');
      assert.ok(clearance(q.eye,field)>=.033);
    }
    for(const g of groups) {
      const t=10.4+timing.timeAt(g.progress),q=pose(t),high=rail.pose(rail.progressAtDistance(timing.distanceAt(g.progress)));
      assert.ok(q.eye.y<high.eye[1]-1,'pass lower near every member');
      assert.ok(pose(t+.05).look.distanceTo(q.look)>.0005,'the sightline advances instead of locking onto the rider');
      assert.ok(pose(t+.05).eye.distanceTo(q.eye)>.0005,'no stationary close-up');
    }
    const t=plan.shots.at(-1).start,a=pose(t-.001),b=pose(t+.001);
    assert.ok(a.eye.distanceTo(b.eye)<.02 && a.look.distanceTo(b.look)<.02,'flow directly into the overview pullback');
    assert.ok(pose(t+.01).eye.distanceTo(pose(t).eye)>.001,'the final pass must not pause before pulling back');
  }
});

test('a slowed pass on the Mauensee bend follows the road and frames the vehicle, not just its pin',()=>{
  const c=createRaceCourse(),field={at:()=>0,height:()=>0},rail=cameraRail(c,field.at);
  const net=courseTunnels(c,field),progress=c.progressNear(project([8.11141,47.15669])),position=net.position(progress);
  const g={progress,position,anchor:new Vector3(position.x,position.y+.003,position.z),riders:[{id:105,color:'#ffa860'}]};
  const kart=vehicles(c,[g],raceRoad(c,field,net)),vertices=[];
  kart.traverse(mesh=>{
    if(!mesh.isInstancedMesh)return;
    for(let i=0;i<mesh.count;i++) {
      const m=new Matrix4();mesh.getMatrixAt(i,m);
      const a=mesh.geometry.attributes.position;
      for(let j=0;j<a.count;j++) vertices.push(new Vector3().fromBufferAttribute(a,j).applyMatrix4(m));
    }
  });

  for(const [w,h] of [[384,749],[1280,719]]) {
    const aspect=w/h,timing=rail.timing(aspect,[g]),plan=makeFlightPlan([g],timing,progress+.01);
    const fly=flightCamera(rail,field,new Vector3()),cam=new PerspectiveCamera(flightFov,aspect,.018,70000);
    function framed(q) {
      cam.position.copy(q.eye);cam.up.copy(q.anchor).add(new Vector3(0,radius,0)).normalize();
      cam.lookAt(q.look);cam.updateMatrixWorld();
      const box=new Box3().setFromPoints(vertices.map(v=>v.clone().project(cam)));
      return q.eye.distanceTo(g.anchor)<.16 && box.min.z>0 && box.max.z<1 &&
        Math.max(Math.abs(box.min.x),Math.abs(box.max.x),Math.abs(box.min.y),Math.abs(box.max.y))<.85 &&
        (box.max.x-box.min.x)*w/2>12;
    }
    let best=0,streak=0;
    for(let t=10.4;t<plan.shots.at(-1).start;t+=.05) {
      const shot=flightAt(plan,t);
      let forward=false;
      if(timing.passAt(shot.progress).slow>.8&&framed(fly(shot,null,aspect))) {
        forward=[.035,.080,.15].every(d=>{
          const [x,z]=coursePosition(c,rail.progressAtDistance(rail.distanceAt(shot.progress)+d));
          const v=new Vector3(x,0,z).project(cam);
          return Math.abs(v.x)<.90&&Math.abs(v.y)<.9&&v.z>-1&&v.z<1;
        });
      }
      streak=forward?streak+.05:0;
      best=Math.max(best,streak);
    }
    assert.ok(best>=3,`only ${best.toFixed(2)} seconds of close car framing at ${w}px`);
    const km=rail.distanceAt(progress);
    const timeAt=d=>timing.timeAt(rail.progressAtDistance(km+d));
    const approach=timeAt(-.1)-timeAt(-2),departure=timeAt(2)-timeAt(.1);
    assert.ok(approach<=5 && departure<=5,
      `outside the close pass, approach took ${approach.toFixed(2)} s and departure took ${departure.toFixed(2)} s at ${w}px`);
    const rate=d=>{
      const t=timeAt(d);
      return (timing.distanceAt(timing.progressAt(t+.02))-timing.distanceAt(timing.progressAt(t-.02)))/.04;
    };
    const speeds=[-5,-2,-.4,-.08].map(rate);
    assert.ok(speeds.every((v,i)=>!i||v<speeds[i-1]),`progressive braking: ${speeds}`);
    assert.ok(rate(0)>.019&&rate(0)<.030&&rate(.4)>rate(.08)*3,'roll past the member, then regain speed');
    assert.ok(framed(riderCamera(rail,field,g)));
  }
});

test('the rounded eye path stays in the local road corridor, even through hairpins',()=>{
  const c=createRaceCourse(),rail=cameraRail(c,()=>0);
  const n=8192,road=Array.from({length:n},(_,i)=>coursePosition(c,i/n));
  for(let i=0;i<n;i++) {
    const [x,,z]=rail.pose(i/n).eye;
    let nearest=Infinity;
    // Measure against the incoming local road, not an unrelated nearby leg.
    for(let j=i-20;j<=i;j++) {
      const [a,b]=road[(j+n)%n],[u,v]=road[(j+n+1)%n],dx=u-a,dz=v-b;
      const t=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz||1)));
      nearest=Math.min(nearest,Math.hypot(x-a-dx*t,z-b-dz*t));
    }
    assert.ok(nearest<.27,`eye left the 270 m road corridor at ${i/n}: ${nearest} km`);
  }
});

test('road and rail tunnel passes slow while the riders are framed, including on phones',()=>{
  const c=createRaceCourse(),field={height:()=>1,at:(x,z)=>Math.sqrt((radius+1)**2-x*x-z*z)-radius},net=courseTunnels(c,field),rail=cameraRail(c,field.at);
  const groups=net.spans.map(bore=>{
    const progress=(bore.start+bore.end)/2,position=net.position(progress),{x,y,z}=position;
    return {progress,position,anchor:new Vector3(x,y+.16,z),riders:[{id:1}]};
  });
  for(const aspect of [.5,1.8]) {
    const timing=rail.timing(aspect,groups),plan=makeFlightPlan(groups,timing,1),fly=flightCamera(rail,field,new Vector3());
    const camera=new PerspectiveCamera(flightFov,aspect,.018,70000),streak=new Map(),best=new Map();
    for(let t=10.4;t<plan.shots.at(-1).start;t+=.05) {
      const shot=flightAt(plan,t),q=fly(shot,null,aspect),pass=timing.passAt(shot.progress);
      camera.position.copy(q.eye);camera.up.copy(q.anchor).add(new Vector3(0,radius,0)).normalize();
      camera.lookAt(q.look);camera.updateMatrixWorld();
      for(const group of groups) {
        const p=group.anchor.clone().project(camera),visible=pass.slow>.98 && Math.abs(p.x)<.8 && Math.abs(p.y)<.8 && p.z>-1 && p.z<1;
        const length=visible?(streak.get(group)??0)+.05:0;
        streak.set(group,length);best.set(group,Math.max(length,best.get(group)??0));
      }
    }
    for(const group of groups) assert.ok(best.get(group)>1.5,`${group.position.bore.name} at ${group.progress}: only ${best.get(group)} seconds framed at aspect ${aspect}`);
  }
});

test('the flight, kart map and inset start and finish at the northern Seedamm abutment and retain the Vereina stations', () => {
  const c = createRaceCourse();
  const bridge=[8.813315,47.223662],places=coursePlaces(c);
  assert.deepEqual(places[0].xy,project(bridge));
  assert.equal(places[0].progress,0);
  assert.ok(!places.some(p=>p.name==='Insel Lützelau'));
  for (const [t, ll] of [[0,bridge],[c.railStart,[10.096,46.762]],[c.railEnd,[9.884,46.856]],[1,bridge]]) {
    const actual = coursePosition(c,t), expected = worldXZ(ll);
    assert.ok(Math.hypot(actual[0]-expected[0],actual[1]-expected[1]) < 1e-8);
    const {x,y}=c.pose(t);
    assert.deepEqual(project(unproject([x,y])).map(Math.round),[x,y].map(Math.round));
  }
});

test('the detailed course follows mapped street vertices in order and takes the Seedamm road deck, not the footbridge',()=>{
  const c=createRaceCourse(),net=courseTunnels(c,{at:(x,z)=>Math.sqrt((radius+.59)**2-x*x-z*z)-radius});
  assert.equal(c.seedamm.spans[0][0],0);
  assert.deepEqual(net.position(1),net.position(0));
  const deck=seedamm(c.seedamm,net);
  assert.ok(deck.geometry.attributes.position.array.every(Number.isFinite));
  const controls=[[8.813315,47.223662],[8.812066,47.222633],
    [8.808536,47.219715],[8.807657,47.218990],[8.799732,47.213554],[8.7937,47.207183],
    [8.890529,47.231022],[8.858712,47.229614],[8.83292,47.229137],[8.816437,47.225264],[8.81362,47.223915],[8.813315,47.223662]];
  let last=-1;
  for(const ll of controls) {
    const xy=project(ll),i=c.path.findIndex(([x,y],j)=>j>last && Math.hypot(x-xy[0],y-xy[1])<1e-8);
    assert.ok(i>last && c.localRoad(i));last=i;
  }
  for(const [a,b] of c.seedamm.spans) {
    const p=(c.progressAtIndex(a)+c.progressAtIndex(b))/2,position=net.position(p);
    assert.equal(position.bore,undefined);assert.ok(position.y>position.ground);
    const {x,y}=c.pose(p),actual=geographic(position.x,position.ground,position.z);
    assert.ok(Math.hypot(...actual.map((v,i)=>(v-unproject([x,y])[i])*111000))<.05,'3D road and map must agree at the elevated surface');
  }
});

test('one uninterrupted course passes every occupied distance in order and keeps ties together', () => {
  const rows = [{id:1,progress:1},{id:2,progress:.4},{id:3,progress:.4},{id:4,progress:0}];
  const rail=cameraRail(createRaceCourse(),()=>0),groups=occupiedPositions(rows),timing=rail.timing(1,groups);
  const plan=makeFlightPlan(groups,timing);
  assert.deepEqual(plan.shots.map(s=>s.kind),['orbit','arrival','course','pullback']);
  const t=plan.shots[2].start+timing.timeAt(.4);
  assert.equal(flightAt(plan,t).progress,.4);
  assert.ok(flightAt(plan,t+.01).progress>.4 && flightAt(plan,t-.01).progress<.4);
  const visits=[];
  for(let t=10.4;t<plan.shots.at(-1).start;t+=.05) {
    const s=flightAt(plan,t);
    if(s.stop && visits.at(-1)!==s.stop) visits.push(s.stop);
  }
  assert.deepEqual(visits,groups);
  assert.deepEqual(visits[1].riders.map(r=>r.id),[2,3]);
  for (const p of [plan,makeFlightPlan([],rail.timing(1))]) assert.equal(flightAt(p,p.duration).kind,'overview');
});

test('live score changes preserve current along-track distance without replaying the opening', () => {
  const rail=cameraRail(createRaceCourse(),()=>0),groups=occupiedPositions([{id:1,progress:.75}]);
  const next=makeFlightPlan(groups,rail.timing(1,groups));
  for (const progress of [.05,.4,.74]) {
    const t=retimeFlight({kind:'rider',progress,t:.5},next);
    const shot=flightAt(next,t);
    assert.ok(['course','rider'].includes(shot.kind));
    assert.ok(Math.abs(shot.progress-progress)<1e-8);
  }
  const back=flightAt(next,retimeFlight({kind:'course',progress:.91,t:.2},next));
  assert.equal(back.kind,'pullback');assert.equal(back.progress,.75);
});

test('seasonal flights flow into the pullback at tied leaders; only an explicit full preview continues',()=>{
  const groups=occupiedPositions([{id:1,progress:.1623},{id:2,progress:.1623},{id:3,progress:.05}]);
  const rail=cameraRail(createRaceCourse(),()=>0),timing=rail.timing(1,groups);
  const hidden=makeFlightPlan(groups,timing),full=makeFlightPlan(groups,timing,1);
  let leader;
  for(let t=0;t<=hidden.duration+1;t+=.037) {
    const shot=flightAt(hidden,t);assert.ok(shot.progress<=.1623+1e-10 && shot.rolling===undefined);
    if(shot.stop) leader=shot.stop;
  }
  assert.equal(leader.riders.length,2);
  assert.equal(hidden.shots.at(-1).from,.1623);assert.equal(full.shots.at(-2).to,1);
  assert.ok(!makeFlightPlan([],rail.timing(1)).shots.some(s=>s.kind==='course'));
});

test('long gaps accelerate away from occupied positions without speeding through short gaps or whipping around bends',()=>{
  const c=createRaceCourse(),field=(x,z)=>1.4+.9*Math.sin(x*.31)*Math.cos(z*.27);
  const rail=cameraRail(c,field),stops=[{progress:.18},{progress:.19},{progress:.6}];
  const pace=rail.timing(.5,stops),plan=makeFlightPlan(stops,pace,1),shot=plan.shots.find(s=>s.kind==='course');
  let last,lastDistance,peakYaw=0,fastest=0;
  for(let t=0;t<shot.duration;t+=.1) {
    const p=flightAt(plan,shot.start+t).progress,{dip,slow,close}=pace.passAt(p),q=rail.pose(p,dip,0,close),[x,y,z]=q.eye,d=pace.distanceAt(p);
    assert.ok(y-field(x,z)>=(dip===0?3:.0339));
    if(dip===0) assert.ok(Math.hypot(x-q.look[0],z-q.look[2])>4,'look well ahead when cruising between members');
    if(last) {
      const speed=Math.hypot(x-last.eye[0],z-last.eye[2])/.1;
      fastest=Math.max(fastest,(d-lastDistance)/.1);
      assert.ok(speed>.015 && speed<11.5,`cruise ${speed} km/s`);
      if(slow>.999) assert.ok(speed<.39);
      const turn=Math.abs(angleDelta(last.heading,q.heading));
      peakYaw=Math.max(peakYaw,turn/.1);
    }
    last=q;lastDistance=d;
  }
  assert.ok(fastest>10,`long empty stretches reach express pace: ${fastest}`);
  assert.ok(peakYaw<.47,'bounded steering, including at the Sent reversal');
});

test('only an in-frame landmark moderates cruise; overlapping sights do not stack or stop it',()=>{
  const course=createRaceCourse(),ground=()=>0,p=course.progressNear(project([6.84267,46.76357]));
  const view=cameraRail(course,ground).pose(p),right=[Math.cos(view.heading),Math.sin(view.heading)];
  const x=view.look[0]+right[0]*3.7,z=view.look[2]+right[1]*3.7;
  const marker={name:'Spire',xz:[x,z],height:.16,reach:22};
  const behind={...marker,name:'Behind',xz:[view.eye[0]-4*Math.sin(view.heading),view.eye[2]+4*Math.cos(view.heading)]};
  const rail=cameraRail(course,ground,[marker,{...marker,name:'Second spire'},behind]);
  const desktop=rail.timing(1.8),phone=rail.timing(.42);
  const speed=t=>(rail.distanceAt(p+.0001)-rail.distanceAt(p-.0001))/(t.timeAt(p+.0001)-t.timeAt(p-.0001));
  assert.equal(desktop.landmarkAt(p),'Spire');
  assert.equal(phone.landmarkAt(p),null);
  assert.ok(speed(desktop)>=3.84 && speed(desktop)<4.8);
  assert.ok(speed(phone)>5);
  assert.ok(speed(rail.timing(1.8))<speed(rail.timing(.42))-1,'visible sights also moderate the faster transfer');
  const rx=.07*view.eye[0]+.93*x,rz=.07*view.eye[2]+.93*z;
  const ridge=(x,z)=>Math.hypot(x-rx,z-rz)<.7?3:0;
  assert.equal(cameraRail(course,ridge,[marker]).timing(1.8).landmarkAt(p),null,'do not slow for a spire behind a ridge');
});

test('overlapping rider passes neither hover nor rise and dive again between nearby members',()=>{
  const rail=cameraRail(createRaceCourse(),()=>0),groups=occupiedPositions([{progress:.88},{progress:.8801},{progress:.8802}]);
  const timing=rail.timing(1,groups),plan=makeFlightPlan(groups,timing,1);
  let passes=0,inside=false;
  for(let t=10.4;t<plan.shots.at(-1).start;t+=.01) {
    const p=flightAt(plan,t).progress,pass=timing.passAt(p),slow=pass.slow>.99;
    if(slow&&!inside) passes++;
    inside=slow;
    if(slow) {
      assert.ok(pass.dip>.999);
      const next=flightAt(plan,t+.01),speed=(timing.distanceAt(next.progress)-timing.distanceAt(p))/.01;
      assert.ok(speed>.020 && speed<.32,`steady forward low pass, not stacked slowdowns: ${speed}`);
    }
  }
  assert.equal(passes,1,'nearby members share one uninterrupted slow pass');
});

test('slowing near riders has no speed steps at the playback lookup knots',()=>{
  const rail=cameraRail(createRaceCourse(),()=>0),groups=[{progress:.18},{progress:.6},{progress:.87}],timing=rail.timing(1,groups),dt=.0001;
  for(let i=1;i<2048;i++) {
    const p=i/2048;
    if(timing.passAt(p).dip<.95) continue;
    const t=timing.timeAt(p),left=(timing.progressAt(t)-timing.progressAt(t-dt))/dt,right=(timing.progressAt(t+dt)-timing.progressAt(t))/dt;
    assert.ok(left>0 && right>0 && Math.abs(right-left)<.02*Math.max(left,right),'a moving pass must not lurch at each timing sample');
    assert.ok(Math.abs(timing.progressAt(timing.timeAt(p+.00001))-(p+.00001))<1e-10);
  }
});

test('shot boundaries and the first manual orbit preserve the rendered eye and sightline',()=>{
  const h=1.3,field={height:()=>h},ground=(x,z)=>(2*radius*h+h*h-x*x-z*z)/(Math.sqrt((radius+h)**2-x*x-z*z)+radius);
  const c=createRaceCourse(),rail=cameraRail(c,ground),[x,z]=coursePosition(c,0);
  const home=new Vector3(x,ground(x,z)+.13,z),fly=flightCamera(rail,field,home);
  const overview={eye:new Vector3(15,340,90),look:new Vector3(0,h,0),anchor:new Vector3(0,h,0)};
  const groups=occupiedPositions([{progress:0},{progress:.8},{progress:1}]),timing=rail.timing(1.7,groups);
  const plan=makeFlightPlan(groups,timing,1),delta=.0002;
  for(const s of plan.shots.slice(1)) {
    const eye=t=>fly(flightAt(plan,t),overview).eye;
    const left=eye(s.start).sub(eye(s.start-delta)).divideScalar(delta);
    const right=eye(s.start+delta).sub(eye(s.start)).divideScalar(delta);
    assert.ok(left.distanceTo(right)<.12,'match velocity through descent, course and the final low pass');
  }
  const end=fly(flightAt(plan,plan.duration-.00001),overview);
  assert.ok(end.eye.distanceTo(overview.eye)<.00001 && end.look.distanceTo(overview.look)<.00001);
  const a=fly(flightAt(plan,10.4+timing.timeAt(.80)),overview),nav=explorer(field);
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

test('only the test domain shows 15 February race distances', () => {
  const config = { host: 'test.lagonostre.ch', ordinal: 46, utcHour: 16 };
  const preview = racePreview(config.host, config);
  assert.equal(racePreview(config.host, null), null);
  const clock = sceneDay(preview);
  const now = Date.UTC(2026, 6, 1, 10);
  assert.equal(sceneDay(null).sample(now).time, '12:00');
  assert.equal(clock.sample(now).time, '17:00');
  clock.begin();
  clock.advance(1, 4);
  assert.equal(clock.sample(now).time, '23:00');
  clock.live();
  assert.equal(clock.sample(now).time, '17:00');
  for (const daysInYear of [365, 366]) {
    const date = { ordinal: 350, daysInYear };
    assert.equal(raceProgress(date, preview), 46 / daysInYear);
    for (const host of ['lagonostre.ch', 'www.lagonostre.ch', 'localhost', 'test.lagonostre.ch.example']) {
      assert.equal(raceProgress(date, racePreview(host, config)), 350 / daysInYear);
    }
  }
});

test('promo totals match the four scoring categories only on test', t => {
  const host = 'test.lagonostre.ch';
  t.after(() => {
    delete globalThis.__LAGO_RACE_PREVIEW__;
    delete globalThis.location;
  });
  globalThis.__LAGO_RACE_PREVIEW__ = { host, scores: promoScores };
  globalThis.location = { hostname: host };
  const members = Object.keys(promoScores).map(Number).map(id => ({
    id, name: String(id), race_year: 2026, race_points: id
  }));
  const standings = () => raceStandings(members, { year: 2026 }, 0.125);
  for (const { points, breakdown } of standings()) {
    const [attendance, hosting, driving, missed] = breakdown;
    assert.equal(attendance + hosting + driving + missed, points);
    assert.ok(attendance % 5 === 0 && hosting % 6 === 0 && driving % 2 === 0);
    assert.ok(missed <= 0 && missed % 4 === 0);
    assert.ok(driving / 2 <= attendance / 5 + hosting / 6);
  }
  members.find(m => m.id === 12).race_hosting_points = 12;
  assert.deepEqual(standings().find(r => r.id === 12).breakdown, [0, 12, 0, 0]);
  globalThis.location.hostname = 'lagonostre.ch';
  assert.deepEqual(standings()[0].breakdown, [0, 0, 0, 0]);
});
