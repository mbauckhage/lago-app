import { Vector3 } from 'three';
import { angleDelta, basis, clamp, ease, fromNormal, geographic, mix, normal, radius, surfacePoint } from './geodesy.js';

const v=a=>new Vector3(...a);
const centre=new Vector3(0,-radius,0);
const polar=(range,azimuth,elevation)=>new Vector3(Math.sin(azimuth)*Math.cos(elevation)*range,
  Math.sin(elevation)*range,-Math.cos(azimuth)*Math.cos(elevation)*range);
const az=d=>Math.atan2(d.x,-d.z);
const pitch=d=>Math.atan2(d.y,Math.hypot(d.x,d.z));

export function clearance(eye,field) {
  const ll=geographic(eye.x,eye.y,eye.z);
  return eye.distanceTo(centre)-radius-field.height(...ll);
}
function lift(eye,field,min) {
  const gap=clearance(eye,field);
  if(gap<min) eye.addScaledVector(eye.clone().sub(centre).normalize(),min-gap);
}
function between(a,b,t,field,minClearance=.09) {
  const look=a.look.clone().lerp(b.look,t);
  const u=a.eye.clone().sub(a.look),w=b.eye.clone().sub(b.look);
  const d=Math.exp(mix(Math.log(u.length()),Math.log(w.length()),t));
  const dir=az(u)+angleDelta(az(u),az(w))*t;
  const eye=look.clone().add(polar(d,dir,mix(pitch(u),pitch(w),t)));
  lift(eye,field,minClearance);
  return {eye,look,anchor:a.anchor.clone().lerp(b.anchor,t)};
}

export function riderCamera(rail,field,group) {
  const {bore,water,heading}=group.position,look=group.anchor;
  if(water) {
    const c=Math.cos(heading),s=Math.sin(heading);
    const eye=look.clone().add(new Vector3(.040*c+.032*s,.033,-.040*s+.032*c));
    lift(eye,field,.033);
    return {eye,look,anchor:look};
  }
  const p=bore?rail.progressAtDistance(Math.max(0,rail.distanceAt(group.progress)-.7)):group.progress;
  const street=!bore&&rail.isStreet(p);
  const eye=v(rail.pose(p,1,0,Number(street)).eye);
  lift(eye,field,bore?1:street?.034:.25);
  return {eye,look,anchor:look};
}

export function flightCamera(rail,field,home) {
  function road(p,timing) {
    const pass=timing?.passAt(p);
    const r=rail.pose(p,pass?.dip??0,pass?.cover,pass?.close);
    return {eye:v(r.eye),look:v(r.look),anchor:v(r.anchor)};
  }
  const start=road(0), inset=start.eye.clone().sub(start.look), startAz=az(inset);
  function drift(pose,shot,seconds) {
    const {timing}=shot,s=timing.timeAt(shot.cameraProgress);
    const a=Math.max(0,s-.02),b=Math.min(timing.timeAt(1),s+.02);
    const from=road(timing.progressAt(a),timing),to=road(timing.progressAt(b),timing);
    for(const key of ['eye','look','anchor']) pose[key].addScaledVector(to[key].sub(from[key]),seconds/(b-a));
    lift(pose.eye,field,.034);
    return pose;
  }
  function entry(t) {
    const q=ease(t), range=32*(19400/32)**(1-q);
    const look=home.clone();look.y-=radius*(1-ease(clamp(t/.54,0,1)));
    const bearing=2.74+angleDelta(2.74,startAz)*ease(clamp((t-.04)/.86,0,1));
    const eye=home.clone().add(polar(range,bearing,mix(1.0,.96,q)));
    return {eye,look,anchor:home.clone()};
  }
  return (shot,overview)=>{
    if(shot.kind==='orbit') return entry(shot.t);
    if(shot.kind==='arrival') {
      const pose=between(entry(1),road(0,shot.timing),ease(shot.t),field,.034);
      return drift(pose,shot,(shot.t-1)*shot.t**3*shot.duration);
    }
    if(shot.kind==='pullback') {
      const pose=between(road(shot.cameraProgress,shot.timing),overview,ease(shot.t),field,.034);
      return drift(pose,shot,shot.t*(1-shot.t)**3*shot.duration);
    }
    if(shot.kind==='overview') return overview;
    return road(shot.cameraProgress,shot.timing);
  };
}

function hitGround(eye,look,field) {
  const dir=look.clone().sub(eye).normalize(),probe=new Vector3();
  const gap=t=>clearance(probe.copy(eye).addScaledVector(dir,t),field);
  let prev=0;
  const limit=Math.min(48000,Math.max(14,eye.distanceTo(look)*2));
  for(let t=.008;t<limit;t=t*1.16+.016) {
    if(gap(t)<=.004) {
      let a=prev,b=t;
      for(let i=0;i<20;i++) {const m=(a+b)/2;if(gap(m)>.004) a=m;else b=m;}
      return eye.clone().addScaledVector(dir,(a+b)/2);
    }
    prev=t;
  }
  return look.clone();
}

// Navigation pivots about the actual ray hit. Adopting a moving POV doesn't
// change its direction, distance or camera floor on the first input event.
export function explorer(field,localDetail=()=>0) {
  let ll=[8.22,46.82], range=300, goal=range, yaw=0, tilt=1.15,pivotHeight=.025;
  const minimum=()=>mix(.04,.028,localDetail(...ll)),maximum=24500;
  function adopt(eye,look) {
    const target=hitGround(eye,look,field);
    ll=geographic(target.x,target.y,target.z);
    pivotHeight=target.distanceTo(centre)-radius-field.height(...ll);
    const b=basis(...ll),delta=eye.clone().sub(target);
    range=goal=Math.max(.004,delta.length());
    yaw=Math.atan2(delta.dot(v(b.east)),delta.dot(v(b.north)));
    tilt=Math.asin(clamp(delta.dot(v(b.up))/range,-1,1));
  }
  function set(location,distance,azimuth=0,elevation=1.04,aboveGround=.025) {
    ll=location;range=goal=distance;yaw=azimuth;tilt=elevation;pivotHeight=aboveGround;
  }
  function pan(dx,dy,height) {
    const b=basis(...ll), k=.90*range/height;
    const east=k*(dx*Math.cos(yaw)-dy*Math.sin(yaw)), north=k*(-dx*Math.sin(yaw)-dy*Math.cos(yaw));
    const shift=v(b.east).multiplyScalar(east).addScaledVector(v(b.north),north);
    const arc=shift.length()/radius;
    if(!arc) return;
    const n=v(b.up).multiplyScalar(Math.cos(arc)).addScaledVector(shift.normalize(),Math.sin(arc));
    ll=fromNormal(n.x,n.y,n.z);goal=Math.max(goal,minimum());
  }
  function rotate(dx,dy,height) {
    if(range>2800) {pan(dx,dy,height);return;}
    yaw-=dx*3.4/height;tilt=clamp(tilt+dy*2.7/height,Math.min(.065,tilt),Math.max(1.545,tilt));
  }
  function zoom(factor,instant=false) {
    goal=clamp(goal*factor,minimum(),maximum);
    if(instant) range=goal;
  }
  function pose(dt) {
    if(Math.abs(Math.log(goal/range))<.001) range=goal;
    else range=Math.exp(mix(Math.log(range),Math.log(goal),1-Math.exp(-dt/.066)));
    const b=basis(...ll),look=v(surfacePoint(...ll,field.height(...ll)+pivotHeight)), horizontal=range*Math.cos(tilt);
    const eye=look.clone().addScaledVector(v(b.up),range*Math.sin(tilt))
      .addScaledVector(v(b.north),horizontal*Math.cos(yaw)).addScaledVector(v(b.east),horizontal*Math.sin(yaw));
    lift(eye,field,.033);
    return {eye,look,anchor:look,moving:goal!==range};
  }
  return {adopt,set,pan,rotate,zoom,pose};
}

export function gestures(surface,canvas,events,signal) {
  const pts=new Map();
  const on=(name,fn,options={})=>surface.addEventListener(name,fn,{...options,signal});
  on('pointerdown',e=>{
    if(e.button!==0 && e.button!==2) return;
    surface.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);events.begin();
  });
  on('contextmenu',e=>e.preventDefault());
  on('pointermove',e=>{
    const old=pts.get(e.pointerId);
    if(!old) return;
    const next=[e.clientX,e.clientY],dx=next[0]-old[0],dy=next[1]-old[1];
    pts.set(e.pointerId,next);
    if(!dx&&!dy) return;
    const other=[...pts].find(([id])=>id!==e.pointerId)?.[1];
    if(other) {
      const a=Math.hypot(old[0]-other[0],old[1]-other[1]),b=Math.hypot(next[0]-other[0],next[1]-other[1]);
      if(a>2 && b>2) events.zoom(a/b,true);
      events.pan(dx/2,dy/2);
    } else if(e.shiftKey||e.ctrlKey||e.buttons===2) events.pan(dx,dy);
    else events.rotate(dx,dy);
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture']) on(name,e=>pts.delete(e.pointerId));
  on('wheel',e=>{
    e.preventDefault();events.zoom(Math.exp(clamp(e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?surface.clientHeight:1),-300,300)*.0019));
  },{passive:false});
  canvas.addEventListener('keydown',e=>{
    const pan={ArrowRight:[-48,0],ArrowLeft:[48,0],ArrowUp:[0,48],ArrowDown:[0,-48]};
    if(pan[e.key]) events.pan(...pan[e.key]);
    else if(e.key==='+'||e.key==='=') events.zoom(.72);
    else if(e.key==='-') events.zoom(1.38);
    else if(e.key==='Home'||e.key==='Escape') events.reset();
    else return;
    e.preventDefault();
  },{signal});
}
