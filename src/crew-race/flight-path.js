import { project, unproject } from './illustration.js';
import { angleDelta, clamp, ease, mix, radius, worldXZ, wrap } from './geodesy.js';
export { clamp, ease, lonLat, worldXZ } from './geodesy.js';

export function coursePosition(course, progress) {
  const { x, y } = course.pose(progress);
  return worldXZ(unproject([x, y]));
}

export function coursePlaces({ places,progressNear }) {
  return [
    ['Rapperswil', 'Start / Ziel · Zürichsee', places.home],
    ['Insel Lützelau', 'Seeetappe · Zürichsee', places.island],
    ['Seedamm','Strassenbrücke · Hurden',project([8.80810,47.21935])],
    ['Zürich', 'Limmatstadt · ZH', places.zurich],
    ['Luzern', 'Vierwaldstättersee · LU', places.luzern],
    ['Bern', 'Aareschlaufe · BE', places.bern],
    ['Lausanne', 'Genfersee · VD', places.lausanne],
    ['Lavaux', 'Weinterrassen · VD', project([6.78, 46.49])],
    ['Martigny', 'Rhôneknie · VS', project([7.07, 46.12])],
    ['Sion', 'Rhonetal · VS', project([7.36, 46.22])],
    ['Fiesch', 'Goms · VS', places.fiesch],
    ['Nufenenpass', 'Alpenübergang · VS / TI', project([8.385, 46.478])],
    ['Tenero', 'Camping · Lago Maggiore', places.tenero],
    ['San Bernardino', 'Passlandschaft · GR', project([9.174, 46.494])],
    ['Julierpass', 'Albularegion · GR', project([9.728, 46.472])],
    ['Scuol', 'Unterengadin · GR', places.scuol],
    ['Sent', 'Wendepunkt · GR', places.sent],
    ['Sagliains', 'Unterengadin · GR', places.sagliains],
    ['Klosters', 'Prättigau · GR', places.klosters],
    ['St. Gallen', 'Stiftsbezirk · SG', places.stGallen],
    ['Bendel', 'Toggenburg · SG', places.bendel]
  ].map(([name, region, xy]) => ({ name, region, xy,progress:progressNear(xy), xz: worldXZ(unproject(xy)) }));
}

export function nearestPlace(places, x, z) {
  let best, distance = Infinity;
  for (const place of places) {
    const squared = (place.xz[0] - x) ** 2 + (place.xz[1] - z) ** 2;
    if (squared < distance) { best = place; distance = squared; }
  }
  return best;
}

export function occupiedPositions(rows) {
  const groups = new Map();
  for (const racer of rows) {
    const group = groups.get(racer.progress) ?? [];
    group.push(racer);
    groups.set(racer.progress, group);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([progress, riders]) => ({ progress, riders }));
}

const cruise = 5; // map kilometres per playback second
const samples = 4096;
const sightline=13.5, closeSight=1.15;
export const flightFov = 51;
const tanHalfFov = Math.tan(flightFov*Math.PI/360);

function spline(keys, p, winding=0) {
  const n=keys.length, s=p*n, i=Math.floor(s), t=s-i, u=1-t;
  const key=k=>keys[wrap(k,n)]+Math.floor(k/n)*winding;
  return (u**3*key(i-1)+(3*t**3-6*t*t+4)*key(i)+(4-6*u*u+3*u**3)*key(i+1)+t**3*key(i+2))/6;
}

function lookup(table,p) {
  const n=table.length-1, s=clamp(p,0,1)*n, i=Math.min(n-1,Math.floor(s));
  return mix(table[i],table[i+1],s-i);
}

function invert(table,value) {
  let l=0,r=table.length-1;
  while(r-l>1) {const i=(l+r)>>1;if(table[i]<=value) l=i;else r=i;}
  return (l+clamp((value-table[l])/(table[r]-table[l]),0,1))/(table.length-1);
}

// Monotone Hermite timing keeps velocity continuous without overshooting a
// rider or introducing a stationary frame at a lookup boundary.
function clockTable(times) {
  const n=times.length-1,steps=times.slice(1).map((t,i)=>t-times[i]);
  const slopes=times.map((_,i)=>i===0?steps[0]:i===n?steps[n-1]:2*steps[i-1]*steps[i]/(steps[i-1]+steps[i]));
  const curves=steps.map((d,i)=>[times[i],slopes[i],3*d-2*slopes[i]-slopes[i+1],slopes[i]+slopes[i+1]-2*d]);
  return {
    timeAt(p) {
      const s=clamp(p,0,1)*n,i=Math.min(n-1,Math.floor(s)),u=s-i,[start,c,b,a]=curves[i];
      return start+u*(c+u*(b+u*a));
    },
    progressAt(t) {
      const s=invert(times,t)*n,i=Math.min(n-1,Math.floor(s)),[start,c,b,a]=curves[i];
      let u=s-i;
      for(let k=0;k<6;k++) u=clamp(u-(start-t+u*(c+u*(b+u*a)))/(c+u*(2*b+3*u*a)),0,1);
      return (i+u)/n;
    }
  };
}

function projectSight(pose,[sx,sy,sz]) {
  const [x,y,z]=pose.eye;
  const dx=sx-x,dy=sy-y,dz=sz-z,d=Math.hypot(dx,dy,dz);
  let fx=pose.look[0]-x,fy=pose.look[1]-y,fz=pose.look[2]-z;
  const len=Math.hypot(fx,fy,fz);fx/=len;fy/=len;fz/=len;
  const depth=dx*fx+dy*fy+dz*fz;if(depth<=0) return;
  const [ax,ay,az]=pose.anchor;
  let rx=fy*az-fz*(radius+ay),ry=fz*ax-fx*az,rz=fx*(radius+ay)-fy*ax;
  const norm=Math.hypot(rx,ry,rz);rx/=norm;ry/=norm;rz/=norm;
  const screenX=Math.abs(dx*rx+dy*ry+dz*rz)/(depth*tanHalfFov);
  const screenY=Math.abs(dx*(ry*fz-rz*fy)+dy*(rz*fx-rx*fz)+dz*(rx*fy-ry*fx))/(depth*tanHalfFov);
  return {screenX,screenY,d};
}

// Keep landmark occlusion separate from framing: an underground rider is
// intentionally revealed through a local cutaway.
function landmarkSight(pose,site,ground) {
  const [x,y,z]=pose.eye,[sx,sz]=site.xz,sy=site.y,view=projectSight(pose,[sx,sy,sz]);
  if(!view || view.d>=site.reach || view.screenY>=.83) return;
  const {screenX,screenY,d}=view,dx=sx-x,dy=sy-y,dz=sz-z;
  let gap=Infinity;
  const steps=Math.ceil(d/.48);
  for(let k=1;k<steps;k++) {
    const f=k/steps;
    gap=Math.min(gap,y+f*dy-ground(x+f*dx,z+f*dz));
    if(gap<=0) return;
  }
  const fade=(a,b,v)=>1-ease(clamp((v-a)/(b-a),0,1));
  const weight=fade(.58,.83,screenY)*fade(site.reach*.64,site.reach,d)*ease(clamp(gap/.12,0,1));
  return {name:site.name,screenX,weight};
}

export function cameraRail(course,ground,landmarks=[]) {
  const raw=Array.from({length:samples},(_,i)=>coursePosition(course,i/samples));
  const roadKm=raw.reduce((sum,[x,z],i)=>{const prev=raw[wrap(i-1,samples)];return sum+Math.hypot(x-prev[0],z-prev[1]);},0);
  // Sample the *eye* on the incoming road. The positive B-spline weights
  // keep it inside four neighbouring controls even on a switchback.
  const n=Math.max(8,Math.ceil(roadKm/.48));
  const keys=Array.from({length:n},(_,i)=>coursePosition(course,wrap(i/n-closeSight/roadKm,1)));
  const xs=keys.map(v=>v[0]),zs=keys.map(v=>v[1]);
  const headings=keys.map((_,i)=>{
    const [ax,az]=keys[i], [bx,bz]=keys[(i+3)%n];
    return Math.atan2(bx-ax,az-bz);
  });
  const yaw=[headings[0]];
  for(let i=1;i<=n;i++) yaw[i]=yaw[i-1]+angleDelta(headings[i-1],headings[i%n]);
  const winding=yaw[n]-yaw[0], angle=i=>yaw[wrap(i,n)]+Math.floor(i/n)*winding;
  const bearings=keys.map((_,i)=>(angle(i-2)+4*angle(i-1)+6*angle(i)+4*angle(i+1)+angle(i+2))/16);
  // From cruising height anticipate the broad bend, not every local turn.
  // Average unwrapped angles so entering the close view never flips at north.
  const broad=keys.map((_,i)=>{
    let sum=0;
    for(let j=-20;j<=20;j++) sum+=(21-Math.abs(j))*angle(i+j+4);
    return sum/441;
  });
  const headingAt=(p,dip)=>mix(spline(broad,p,winding),spline(bearings,p,winding),dip);
  function horizontal(p,dip=0) {
    return {x:spline(xs,p),z:spline(zs,p),heading:headingAt(p,dip)};
  }
  const required=[],lower=[],distance=[0],floor=[],lowerFloor=[];
  let prev=horizontal(0);
  for(let i=0;i<=samples;i++) {
    const p=i/samples,v=horizontal(p),[x,z]=raw[i%samples];
    if(i) {
      const km=Math.hypot(v.x-prev.x,v.z-prev.z);
      distance.push(distance[i-1]+km);
    }
    prev=v;
    const groundY=ground(v.x,v.z),dx=Math.sin(v.heading),dz=-Math.cos(v.heading);
    required[i]=groundY+3.45;lower[i]=groundY+.53;
    floor[i]=ground(v.x+sightline*dx,v.z+sightline*dz);
    lowerFloor[i]=ground(x,z);
  }
  const length=distance[samples];
  function profile(required,viewFloor,viewKm,minPitch,spacing,grade) {
    const levels=Math.max(8,Math.round(length/spacing));
    const heights=new Array(levels).fill(-Infinity);
    required.forEach((y,i)=>{
      const k=wrap(Math.round(distance[i]/length*levels),levels);
      heights[k]=Math.max(heights[k],y);
    });
    // Keep the smooth altitude envelope above the sampled terrain peaks.
    const lift=new Array(levels).fill(0);
    required.forEach((y,i)=>{
      const s=distance[i]/length,gap=y+.06-spline(heights,s),j=Math.floor(s*levels);
      if(gap>0) for(let k=j-1;k<=j+2;k++) lift[wrap(k,levels)]=Math.max(lift[wrap(k,levels)],gap);
    });
    for(let k=0;k<levels;k++) heights[k]+=lift[k];
    const rise=grade*length/levels;
    for(const step of [1,-1]) for(let j=0;j<2*levels;j++) {
      const k=wrap(j*step,levels);
      heights[k]=Math.max(heights[k],heights[wrap(k-step,levels)]-rise);
    }
    const pitches=heights.map((_,k)=>{
      const s=k/levels,p=invert(distance,s*length);
      return Math.max(minPitch,Math.atan2(spline(heights,s)-lookup(viewFloor,p)-.10,viewKm));
    });
    const tilt=pitches.map((a,k)=>(pitches[wrap(k-1,levels)]+2*a+pitches[(k+1)%levels])/4);
    return {heights,tilt};
  }
  const high=profile(required,floor,sightline,.08,12,.17),low=profile(lower,lowerFloor,closeSight,.19,.85,.38);
  const distanceAt=p=>lookup(distance,p);
  const progressAtDistance=km=>invert(distance,wrap(km,length));
  function pose(p,dip=0,cover=0) {
    const s=distanceAt(p)/length,v=horizontal(p,dip),[x,z]=coursePosition(course,p);
    const y=mix(spline(high.heights,s),spline(low.heights,s),dip),tilt=mix(spline(high.tilt,s),spline(low.tilt,s),dip);
    const ahead=mix(sightline,closeSight,dip);
    return {eye:[v.x,y,v.z],look:[v.x+ahead*Math.sin(v.heading),y-ahead*Math.tan(tilt)-dip*cover,v.z-ahead*Math.cos(v.heading)],
      anchor:[x,ground(x,z)+.13,z],heading:v.heading};
  }
  const sites=landmarks.map(s=>({...s,y:ground(...s.xz)+s.height}));
  const sightings=Array.from({length:samples},(_,i)=>{
    const q=pose(i/samples);
    return sites.map(site=>landmarkSight(q,site,ground)).filter(Boolean);
  });
  function timing(aspect,groups=[]) {
    const times=[0], weights=[], names=[];
    const occupied=groups.map(group=>{
      const km=lookup(distance,group.progress),[x,z]=coursePosition(course,group.progress);
      const vehicle=group.position;
      const point=vehicle?[vehicle.x,vehicle.y+(vehicle.bore?.kind==='rail'?.16:.08),vehicle.z]:[x,ground(x,z)+.08,z];
      let best=km,cost=Infinity;
      const cover=group.position?.bore?group.position.ground-group.position.y:0;
      for(let i=0;i<=24;i++) {
        const candidate=Math.max(0,km-1.6*i/24),view=projectSight(pose(invert(distance,candidate),1,cover),point);
        if(!view) continue;
        const score=view.d+20*(view.screenX/aspect)**2+8*view.screenY**2;
        if(score<cost) {cost=score;best=candidate;}
      }
      return {group,km:best,cover};
    });
    function passAt(p) {
      const km=lookup(distance,p);
      let gap=Infinity,stop,cover=0;
      for(const entry of occupied) {
        const d=Math.abs(entry.km-km);
        if(d<gap) {gap=d;stop=entry.group;}
        cover=Math.max(cover,entry.cover*(1-ease(clamp((d-.7)/3,0,1))));
      }
      let blend=0;
      for(const entry of occupied) blend+=Math.exp((gap-Math.abs(entry.km-km))/2);
      const smooth=occupied.length?Math.max(0,gap-2*Math.log(blend)):Infinity;
      const dip=1-ease(clamp((smooth-1)/22,0,1)),slow=1-ease(clamp((smooth-.35)/3.2,0,1));
      return {dip,slow,cover,gap:smooth,stop:gap<3?stop:undefined};
    }
    for(let i=0;i<samples;i++) {
      let strength=0,name=null;
      for(const sight of sightings[i]) {
        const x=sight.screenX/aspect, w=sight.weight*(1-ease(clamp((x-.60)/.31,0,1)));
        if(w>strength) {strength=w;name=sight.name;}
      }
      weights.push(strength);names.push(name);
    }
    // Fade entirely inside the clear viewing window, including where a ridge
    // uncovers a landmark suddenly. Overlapping landmarks never compound.
    for(const step of [1,-1]) for(let j=0;j<2*samples;j++) {
      const i=wrap(step*j,samples),prev=wrap(i-step,samples),k=step===1?prev:i;
      weights[i]=Math.min(weights[i],weights[prev]+(distance[k+1]-distance[k])/4);
    }
    weights.push(weights[0]);
    const speeds=[];
    let prevYaw=headingAt(0,passAt(0).dip);
    for(let i=1;i<=samples;i++) {
      const p=(i-.5)/samples,km=(distance[i-1]+distance[i])/2;
      const {gap:memberGap,slow}=passAt(p);
      const gap=Math.min(km,length-km,memberGap);
      const express=mix(cruise,11,ease(clamp((gap-10)/30,0,1)));
      const scenic=mix(express,cruise*.77,(weights[i-1]+weights[i])/2);
      const yaw=headingAt(i/samples,passAt(i/samples).dip);
      const kmStep=distance[i]-distance[i-1];
      speeds.push(Math.min(.39*kmStep/Math.max(.000001,Math.abs(yaw-prevYaw)),mix(scenic,.32,slow)));
      prevYaw=yaw;
    }
    // Brake before a bend and ease back up to cruise after it. This also
    // prevents a single sharp heading sample from producing a speed step.
    for(const step of [1,-1]) for(let j=0;j<2*samples;j++) {
      const i=wrap(step*j,samples),prev=wrap(i-step,samples);
      speeds[i]=Math.min(speeds[i],Math.sqrt(speeds[prev]**2+4*(distance[i+1]-distance[i])));
    }
    for(let i=0;i<samples;i++) {
      times.push(times[i]+(distance[i+1]-distance[i])/speeds[i]);
    }
    return {...clockTable(times),passAt,distanceAt,
      landmarkAt(p){const i=wrap(Math.round(p*samples),samples);return weights[i]>.025?names[i]:null;}};
  }
  return {pose,timing,distanceAt,progressAtDistance,length};
}

export function makeFlightPlan(groups, timing, end=groups.at(-1)?.progress??0) {
  const shots = [];
  let clock = 0, progress = 0;
  function add(kind, duration, to) {
    shots.push({ kind, start: clock, duration, from: progress, to });
    clock += duration;
    progress = to;
  }
  add('orbit', 6.2, 0);
  add('arrival', 4.2, 0);
  if(end>0) add('course',timing.timeAt(end),end);
  add('pullback',8,end);
  return { shots, duration: clock, timing,end };
}

export function flightAt(plan, seconds) {
  const shot = plan.shots.find(s => seconds < s.start + s.duration);
  if (!shot) return { kind: 'overview', progress: plan.end, t: 1 };
  const t = clamp((seconds - shot.start) / shot.duration, 0, 1);
  const progress=shot.kind==='course' ? plan.timing.progressAt(t*shot.duration) : shot.to;
  const {dip,stop}=plan.timing.passAt(progress),rider=shot.kind==='course'?stop:undefined;
  return {kind:rider?'rider':shot.kind,progress,t,stop:rider,dip,timing:plan.timing,duration:shot.duration};
}

// A live score update must not send an in-progress flight back to orbit.
export function retimeFlight(old, plan) {
  if(old.progress>plan.end) return plan.shots.at(-1).start;
  const kind=old.kind==='rider'?'course':old.kind,shot=plan.shots.find(s=>s.kind===kind);
  if(!shot) return plan.shots.at(-1).start;
  return shot.start+(kind==='course'?plan.timing.timeAt(old.progress):old.t*shot.duration);
}
