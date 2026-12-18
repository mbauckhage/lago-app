import { project, unproject } from './illustration.js';
import { angleDelta, clamp, ease, mix, radius, worldXZ, wrap } from './geodesy.js';
import { roadLeg } from './race-road.js';
export { clamp, ease, lonLat, worldXZ } from './geodesy.js';

export const flightPlaybackRates = Object.freeze([1, 1.5, 2, 3, 5]);

export function coursePosition(course, progress) {
  const { x, y } = course.pose(progress);
  return worldXZ(unproject([x, y]));
}

export function coursePlaces({ places,progressNear }) {
  return [
    ['Rapperswil', 'Seedamm · Start / Ziel', places.home],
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
const samples = 32768;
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

export function cameraRail(course,ground,landmarks=[],network=null) {
  const centre=p=>{
    if(!network) {const [x,z]=coursePosition(course,p);return {x,z,y:ground(x,z)};}
    const r=network.position(p);return {x:r.x,z:r.z,y:r.bore?r.ground:r.y};
  };
  const raw=Array.from({length:samples},(_,i)=>centre(i/samples)),distance=[0];
  for(let i=1;i<=samples;i++) {
    const a=raw[i-1],b=raw[i%samples];
    distance.push(distance[i-1]+Math.hypot(a.x-b.x,a.z-b.z));
  }
  const length=distance[samples];
  const distanceAt=p=>lookup(distance,p),progressAtDistance=km=>invert(distance,wrap(km,length));
  function curve(spacing) {
    const n=Math.ceil(length/spacing);
    const keys=Array.from({length:n},(_,i)=>centre(progressAtDistance(i/n*length)));
    const x=keys.map(k=>k.x),z=keys.map(k=>k.z);
    return km=>[spline(x,km/length),spline(z,km/length)];
  }
  const broad=curve(1.05),corridor=curve(.18),fine=curve(.042),cruiseAim=curve(5.8),arrivalAim=curve(.65);
  function eyeAt(km,close) {
    const [u,v]=corridor(km),[a,b]=broad(km),[c,d]=fine(km);
    const x=a-u,z=b-v,limit=.21;
    const weight=limit/Math.hypot(limit,x,z);
    return [mix(u+x*weight,c,close),mix(v+z*weight,d,close)];
  }
  const required=[],lower=[],streetFloor=[];
  for(let i=0;i<=samples;i++) {
    const km=distance[i],q=raw[i%samples],a=eyeAt(km,0),b=eyeAt(km,1);
    required.push(Math.max(ground(...a),q.y)+3.45);
    lower.push(Math.max(ground(...a),q.y)+.56);
    streetFloor.push(Math.max(ground(...b),q.y)+.035);
  }
  function profile(required,spacing,grade) {
    const levels=Math.max(8,Math.round(length/spacing));
    const heights=new Array(levels).fill(-Infinity);
    for(let i=0;i<=samples;i++) {
      const k=wrap(Math.round(distance[i]/length*levels),levels);
      heights[k]=Math.max(heights[k],required[i]);
    }
    for(let k=0;k<levels;k++) if(!Number.isFinite(heights[k])) heights[k]=lookup(required,invert(distance,k/levels*length));
    // Keep the smooth altitude envelope above the sampled terrain peaks.
    const lift=new Array(levels).fill(0);
    required.forEach((y,i)=>{
      const s=distance[i]/length,gap=y-spline(heights,s),j=Math.floor(s*levels);
      if(gap>0) for(let k=j-1;k<=j+2;k++) lift[wrap(k,levels)]=Math.max(lift[wrap(k,levels)],gap);
    });
    for(let k=0;k<levels;k++) heights[k]+=lift[k];
    const rise=grade*length/levels;
    for(const step of [1,-1]) for(let j=0;j<2*levels;j++) {
      const k=wrap(j*step,levels);
      heights[k]=Math.max(heights[k],heights[wrap(k-step,levels)]-rise);
    }
    return heights;
  }
  const high=profile(required,9,.21),low=profile(lower,1.3,.46),street=profile(streetFloor,.07,.50);
  function pose(p,dip=0,cover=0,close=0) {
    const km=distanceAt(p),eyeKm=km-mix(.37,.054,close),s=eyeKm/length;
    const [x,z]=eyeAt(eyeKm,close);
    const y=Math.max(ground(x,z)+mix(.33,.034,close),
      mix(mix(spline(high,s),spline(low,s),dip),spline(street,s),close));
    // Sample the road ahead, not an extrapolated tangent. Shorten the
    // cruise sightline when the nearby chord folds into a tight bend.
    const far=cruiseAim(km+11),near=arrivalAim(km+.44),streetAhead=fine(km+.028);
    const ahead=mix(mix(11,.44,dip),.028,close),b=centre(progressAtDistance(km+ahead));
    const lx=mix(mix(far[0],near[0],dip),streetAhead[0],close);
    const lz=mix(mix(far[1],near[1],dip),streetAhead[1],close);
    const look=[lx,mix(ground(lx,lz),b.y,close)+mix(.13,.001,close)-dip*cover,lz];
    return {eye:[x,y,z],look,anchor:[b.x,b.y,b.z],heading:Math.atan2(look[0]-x,z-look[2])};
  }
  const sites=landmarks.map(s=>({...s,y:ground(...s.xz)+s.height}));
  const sightStep=8,sightings=Array.from({length:samples/sightStep},(_,i)=>{
    const q=pose(i*sightStep/samples);
    return sites.map(site=>landmarkSight(q,site,ground)).filter(Boolean);
  });
  function timing(aspect,groups=[]) {
    const times=[0], weights=[], names=[];
    const occupied=groups.map(group=>{
      const km=distanceAt(group.progress),vehicle=group.position??centre(group.progress);
      const close=roadLeg(course,group.progress)&&!vehicle.bore?1:0;
      const point=group.anchor?.toArray()??[vehicle.x,vehicle.y+(close?.002:vehicle.bore?.kind==='rail'?.16:.08),vehicle.z];
      let best=km,cost=Infinity;
      const cover=group.position?.bore?group.position.ground-group.position.y:0;
      for(let i=0;i<=24;i++) {
        const candidate=clamp(km+(i/24-.5)*(close?.13:1.6),0,length);
        const view=projectSight(pose(invert(distance,candidate),1,cover,close),point);
        if(!view) continue;
        const score=view.d+20*(view.screenX/aspect)**2+8*view.screenY**2;
        if(score<cost) {cost=score;best=candidate;}
      }
      return {group,km:best,cover,close};
    });
    function passAt(p) {
      const km=lookup(distance,p);
      let gap=Infinity,stop,cover=0,close=0,vehicleSlow=0;
      for(const entry of occupied) {
        const d=Math.abs(entry.km-km);
        if(d<gap) {gap=d;stop=entry.group;}
        cover=Math.max(cover,entry.cover*(1-ease(clamp((d-.7)/3,0,1))));
        if(entry.close) {
          close=Math.max(close,1-ease(clamp((d-.045)/3.2,0,1)));
          vehicleSlow=Math.max(vehicleSlow,1-ease(clamp((d-.075)/.14,0,1)));
        }
      }
      let blend=0;
      for(const entry of occupied) blend+=Math.exp((gap-Math.abs(entry.km-km))/2);
      const smooth=occupied.length?Math.max(0,gap-2*Math.log(blend)):Infinity;
      const dip=1-ease(clamp((smooth-1)/22,0,1));
      const slow=1-ease(clamp((smooth-.25)/1.50,0,1));
      return {dip,slow,cover,close,vehicleSlow,gap:smooth,stop:gap<3?stop:undefined};
    }
    for(let i=0;i<samples;i++) {
      let strength=0,name=null;
      for(const sight of sightings[Math.floor(i/sightStep)]) {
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
    const yawAt=p=>{const {dip,cover,close}=passAt(p);return pose(p,dip,cover,close).heading;};
    let prevYaw=yawAt(0);
    for(let i=1;i<=samples;i++) {
      const p=(i-.5)/samples,km=(distance[i-1]+distance[i])/2;
      const {gap:memberGap,slow,vehicleSlow}=passAt(p);
      const gap=Math.min(km,length-km,memberGap);
      const express=mix(cruise,11,ease(clamp((gap-10)/30,0,1)));
      const scenic=mix(express,cruise*.77,(weights[i-1]+weights[i])/2);
      const yaw=yawAt(i/samples);
      const kmStep=distance[i]-distance[i-1];
      // The starting grid has no run-up. Ease into the normal car pass over the first 100 m.
      const carPass=mix(.010,.024,ease(clamp(km/.10,0,1)));
      speeds.push(Math.min(.39*kmStep/Math.max(.000001,Math.abs(angleDelta(prevYaw,yaw))),mix(mix(scenic,.19,slow),carPass,vehicleSlow)));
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
    return {...clockTable(times),passAt,distanceAt,progressAtDistance,
      landmarkAt(p){const i=wrap(Math.round(p*samples),samples);return weights[i]>.025?names[i]:null;}};
  }
  return {pose,timing,distanceAt,progressAtDistance,length,isStreet:p=>roadLeg(course,p)};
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
  // Pass the starting grid even when no part of the race has been revealed yet.
  const cameraEnd=groups.length?Math.max(end,timing.progressAtDistance(.065)):end;
  if(cameraEnd>0) add('course',timing.timeAt(cameraEnd),end);
  add('pullback',8,end);
  return { shots, duration: clock, timing,end,cameraEnd };
}

export function flightAt(plan, seconds) {
  const shot = plan.shots.find(s => seconds < s.start + s.duration);
  if (!shot) return { kind: 'overview', progress: plan.end, t: 1 };
  const t = clamp((seconds - shot.start) / shot.duration, 0, 1);
  const cameraProgress=shot.kind==='course'?plan.timing.progressAt(t*shot.duration):shot.kind==='pullback'?plan.cameraEnd:shot.to;
  const progress=Math.min(cameraProgress,plan.end);
  const {dip,stop}=plan.timing.passAt(cameraProgress),rider=shot.kind==='course'?stop:undefined;
  return {kind:rider?'rider':shot.kind,progress,cameraProgress,t,stop:rider,dip,timing:plan.timing,duration:shot.duration};
}

// A live score update must not send an in-progress flight back to orbit.
export function retimeFlight(old, plan) {
  if(old.progress>plan.end) return plan.shots.at(-1).start;
  const kind=old.kind==='rider'?'course':old.kind,shot=plan.shots.find(s=>s.kind===kind);
  if(!shot) return plan.shots.at(-1).start;
  return shot.start+(kind==='course'?plan.timing.timeAt(Math.min(old.cameraProgress??old.progress,plan.cameraEnd)):old.t*shot.duration);
}
