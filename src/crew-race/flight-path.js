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
const samples = 2048;
const trail = 12.8, lookAhead = .7, sightline = trail+lookAhead;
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

// Project from the actual sightline. Retain the horizontal screen coordinate at
// aspect 1 so resizing needs only a cheap timing pass, not another terrain trace.
function landmarkSight(pose,site,ground) {
  const [x,y,z]=pose.eye, [sx,sz]=site.xz, sy=site.y;
  const dx=sx-x,dy=sy-y,dz=sz-z,d=Math.hypot(dx,dy,dz);
  if(d>=site.reach) return;
  let fx=pose.look[0]-x,fy=pose.look[1]-y,fz=pose.look[2]-z;
  const len=Math.hypot(fx,fy,fz);fx/=len;fy/=len;fz/=len;
  const depth=dx*fx+dy*fy+dz*fz;if(depth<=0) return;
  const [ax,ay,az]=pose.anchor;
  let rx=fy*az-fz*(radius+ay),ry=fz*ax-fx*az,rz=fx*(radius+ay)-fy*ax;
  const norm=Math.hypot(rx,ry,rz);rx/=norm;ry/=norm;rz/=norm;
  const screenX=Math.abs(dx*rx+dy*ry+dz*rz)/(depth*tanHalfFov);
  const screenY=Math.abs(dx*(ry*fz-rz*fy)+dy*(rz*fx-rx*fz)+dz*(rx*fy-ry*fx))/(depth*tanHalfFov);
  if(screenY>=.83) return;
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
  // Only the camera uses these widely spaced controls. Karts and the inset still
  // use the full road, including switchbacks that the aerial camera rounds off.
  const n=Math.max(8,Math.round(roadKm/8.5)), keys=Array.from({length:n},(_,i)=>coursePosition(course,i/n));
  const xs=keys.map(v=>v[0]),zs=keys.map(v=>v[1]),floor=keys.map(([x,z])=>ground(x,z));
  // Fit the same sparse knots to the entire road. This keeps the outside of a
  // hairpin in a portrait frame without reintroducing a steering key at every bend.
  const shifts=keys.map(()=>[0,0,0]);
  raw.forEach(([x,z],i)=>{
    const p=i/samples,j=Math.floor(p*n),t=p*n-j,dx=x-spline(xs,p),dz=z-spline(zs,p);
    for(const [k,w] of [[j,1-t],[(j+1)%n,t]]) {
      shifts[k][0]+=w*dx;shifts[k][1]+=w*dz;shifts[k][2]+=w;
    }
  });
  shifts.forEach(([dx,dz,w],i)=>{xs[i]+=dx/w;zs[i]+=dz/w;});
  const turns=Math.max(8,Math.round(roadKm/23)), directionKeys=Array.from({length:turns},(_,i)=>coursePosition(course,i/turns));
  const headings=directionKeys.map((_,i)=>{
    const [ax,az]=directionKeys[wrap(i-1,turns)], [bx,bz]=directionKeys[wrap(i+1,turns)];
    return Math.atan2(bx-ax,az-bz);
  });
  const yaw=[headings[0]];
  for(let i=1;i<=turns;i++) yaw[i]=yaw[i-1]+angleDelta(headings[i-1],headings[i%turns]);
  const winding=yaw[turns]-yaw[0], angle=i=>yaw[wrap(i,turns)]+Math.floor(i/turns)*winding;
  const bearings=directionKeys.map((_,i)=>(angle(i-2)+4*angle(i-1)+6*angle(i)+4*angle(i+1)+angle(i+2))/16);
  function horizontal(p) {
    const heading=spline(bearings,p,winding),cx=spline(xs,p),cz=spline(zs,p);
    const dx=Math.sin(heading),dz=-Math.cos(heading);
    return {x:cx-trail*dx,z:cz-trail*dz,lx:cx+lookAhead*dx,lz:cz+lookAhead*dz,heading};
  }
  const required=[],distance=[0],bendLimit=[];
  let prev=horizontal(0);
  for(let i=0;i<=samples;i++) {
    const p=i/samples,v=horizontal(p),[x,z]=raw[i%samples],y=ground(x,z)+.16;
    if(i) {
      const km=Math.hypot(v.x-prev.x,v.z-prev.z);
      distance.push(distance[i-1]+km);
      bendLimit[i]=Math.max(cruise,.42*km/Math.max(.000001,Math.abs(angleDelta(prev.heading,v.heading))));
    }
    prev=v;
    let safe=Math.max(ground(v.x,v.z)+3.25,y+3);
    for(let k=1;k<=20;k++) {
      const f=k/20;
      safe=Math.max(safe,y+(ground(mix(x,v.x,f),mix(z,v.z,f))+.08-y)/f);
    }
    required[i]=safe;
  }
  const length=distance[samples],levels=Math.max(8,Math.round(length/13)),heights=new Array(levels).fill(-Infinity);
  required.forEach((y,i)=>{
    const k=wrap(Math.round(distance[i]/length*levels),levels);
    heights[k]=Math.max(heights[k],y);
  });
  // Lift only the controls supporting a shortfall. No per-frame ground clamp
  // or abrupt change of pitch is needed on either side of a ridge.
  const lift=new Array(levels).fill(0);
  required.forEach((y,i)=>{
    const s=distance[i]/length,gap=y+.06-spline(heights,s),j=Math.floor(s*levels);
    if(gap>0) for(let k=j-1;k<=j+2;k++) lift[wrap(k,levels)]=Math.max(lift[wrap(k,levels)],gap);
  });
  for(let k=0;k<levels;k++) heights[k]+=lift[k];
  // Limit grade in map kilometres, not road progress. A tight reversal can't
  // turn a gentle climb into an elevator ride or a sudden camera tilt.
  const rise=.18*length/levels;
  for(const step of [1,-1]) for(let j=0;j<2*levels;j++) {
    const k=wrap(j*step,levels);
    heights[k]=Math.max(heights[k],heights[wrap(k-step,levels)]-rise);
  }
  const pitches=heights.map((_,k)=>{
    const s=k/levels,p=invert(distance,s*length);
    return Math.atan2(spline(heights,s)-spline(floor,p)-.20,sightline);
  });
  const tilt=pitches.map((a,k)=>(pitches[wrap(k-1,levels)]+2*a+pitches[(k+1)%levels])/4);
  function pose(p) {
    const v=horizontal(p),[x,z]=coursePosition(course,p),s=lookup(distance,p)/length,y=spline(heights,s);
    return {eye:[v.x,y,v.z],look:[v.lx,y-sightline*Math.tan(spline(tilt,s)),v.lz],
      anchor:[x,ground(x,z)+.13,z],heading:v.heading};
  }
  const sites=landmarks.map(s=>({...s,y:ground(...s.xz)+s.height}));
  const sightings=Array.from({length:samples},(_,i)=>{
    const q=pose(i/samples);
    return sites.map(site=>landmarkSight(q,site,ground)).filter(Boolean);
  });
  function timing(aspect,groups=[]) {
    const times=[0], weights=[], names=[];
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
    const stops=[0,...groups.map(g=>lookup(distance,g.progress)),length];
    let next=1;
    for(let i=1;i<=samples;i++) {
      const km=(distance[i-1]+distance[i])/2;
      while(next<stops.length-1 && stops[next]<km) next++;
      const gap=Math.min(km-stops[next-1],stops[next]-km);
      const express=mix(cruise,11,ease(clamp((gap-10)/30,0,1)));
      const speed=mix(Math.min(express,bendLimit[i]),cruise*.77,(weights[i-1]+weights[i])/2);
      times.push(times[i-1]+(distance[i]-distance[i-1])/speed);
    }
    return {timeAt:p=>lookup(times,p),progressAt:t=>invert(times,t),
      landmarkAt(p){const i=wrap(Math.round(p*samples),samples);return weights[i]>.025?names[i]:null;}};
  }
  return {pose,timing,distanceAt:p=>lookup(distance,p),length:distance[samples]};
}

const uniformPace={timeAt:p=>p*48,progressAt:s=>s/48};
const approachSeconds=3.2,holdSeconds=2.8;
const rampArea=(t,r)=>(t-r*Math.sin(Math.PI*t/r)/Math.PI)/2;
function travelTime(s,t) {
  if(t<s.enter) return s.cruiseFrom+s.peak*rampArea(t,s.enter);
  if(t>s.duration-s.leave) return s.cruiseTo-s.peak*rampArea(s.duration-t,s.leave);
  return s.cruiseFrom+s.peak*(t-s.enter/2);
}
export function makeFlightPlan(groups, timing=uniformPace, end=groups.at(-1)?.progress??0) {
  const shots = [];
  let clock = 0, progress = 0, departure;
  function add(kind, duration, to, extra={}) {
    shots.push({ kind, start: clock, duration, from: progress, to,...extra });
    clock += duration;
    progress = to;
  }
  function travel(to,approach,transfer) {
    const cruiseFrom=timing.timeAt(progress),cruiseTo=timing.timeAt(to),span=cruiseTo-cruiseFrom;
    const previous=shots.at(-1)?.kind;
    let enter=previous==='rider'||previous==='arrival' && end<1?1.65:0, leave=approach?1.65:0;
    const peak=(enter+leave)>0?Math.min(1,Math.sqrt(2*span/(enter+leave))):1;
    enter*=peak;leave*=peak;
    add('course',span/peak+(enter+leave)/2,to,{cruiseFrom,cruiseTo,enter,leave,peak,transfer});
  }
  add('orbit', 6.2, 0);
  add('arrival', 4.2, 0);
  const stops=groups.filter(g=>g.progress<=end);
  let transfer;
  for (const [i,stop] of stops.entries()) {
    if (stop.progress>progress) travel(stop.progress,true,transfer);
    const enterClose=!transfer,next=stops[i+1];
    // Don't pull out to the high rail between riders less than a short hop apart.
    transfer=next && timing.timeAt(next.progress)-timing.timeAt(stop.progress)<.35?[stop,next]:undefined;
    if(stop.progress===end) departure=stop;
    const leaveClose=!transfer && !departure;
    add('rider',holdSeconds+approachSeconds*(Number(enterClose)+Number(leaveClose)),stop.progress,{stop,enterClose,leaveClose});
  }
  if (progress < end) travel(end,end<1);
  add('pullback',departure?8:5,end,{departure});
  return { shots, duration: clock, timing,end };
}

export function flightAt(plan, seconds) {
  const shot = plan.shots.find(s => seconds < s.start + s.duration);
  if (!shot) return { kind: 'overview', progress: plan.end, t: 1 };
  const t = clamp((seconds - shot.start) / shot.duration, 0, 1);
  const progress=shot.kind==='course' ? plan.timing.progressAt(travelTime(shot,t*shot.duration)) : shot.to;
  // Match cruise velocity at the ends without inserting an extra slowdown on
  // the road. Pre/post-roll belongs to the descent and pullback, not the lap.
  let rolling;
  if(plan.end===1 && shot.kind==='arrival' && plan.shots[2].kind==='course') {
    rolling=plan.timing.progressAt(plan.timing.timeAt(1)-(1-t)*t**3*shot.duration*plan.shots[2].peak);
  } else if(plan.end===1 && shot.kind==='pullback' && plan.shots.at(-2).kind==='course') {
    rolling=plan.timing.progressAt(t*(1-t)**3*shot.duration*plan.shots.at(-2).peak);
  }
  const inspection=shot.stop?Math.min(1,shot.enterClose?t*shot.duration/approachSeconds:1,
    shot.leaveClose?(1-t)*shot.duration/approachSeconds:1):undefined;
  return {kind:shot.kind,progress,t,stop:shot.stop,rolling,inspection,departure:shot.departure,transfer:shot.transfer};
}

// A live score update must not send an in-progress flight back to orbit.
export function retimeFlight(old, plan) {
  if(old.progress>plan.end) {
    const stop=plan.shots.at(-2);
    return (stop.kind==='rider'?stop:plan.shots.at(-1)).start;
  }
  const shot = plan.shots.find(s => s.kind === old.kind &&
    (s.kind === 'rider' ? s.to === old.progress : s.kind !== 'course'));
  if (shot) return shot.start + old.t * shot.duration;
  const travel = plan.shots.find(s => s.kind === 'course' && s.to >= old.progress);
  if (!travel) return plan.shots.at(-1).start;
  const target=plan.timing.timeAt(old.progress);
  let l=0,r=travel.duration;
  for(let i=0;i<36;i++) {const m=(l+r)/2;if(travelTime(travel,m)<target) l=m;else r=m;}
  return travel.start+(l+r)/2;
}
