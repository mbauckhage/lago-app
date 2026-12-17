import { project, unproject } from './illustration.js';
import { angleDelta, clamp, ease, mix, worldXZ, wrap } from './geodesy.js';
export { clamp, ease, lonLat, worldXZ } from './geodesy.js';

export function coursePosition(course, progress) {
  const { x, y } = course.pose(progress);
  return worldXZ(unproject([x, y]));
}

export function coursePlaces({ places }) {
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
  ].map(([name, region, xy]) => ({ name, region, xy, xz: worldXZ(unproject(xy)) }));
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

// A cyclic rail with an unwrapped heading. Averaging the angle, rather than a pair
// of look-ahead vectors, also gives a well-defined direction at a hairpin or a stop.
export function cameraRail(course, ground) {
  const count=3072, x=[], z=[], h=[], yaw=[], slope=[], pace=[0];
  for (let i=0;i<count;i++) {
    const [px,pz]=coursePosition(course,i/count);
    x.push(px);z.push(pz);h.push(ground(px,pz));
  }
  const ix=i=>wrap(i,count);
  const length=x.reduce((s,v,i)=>s+Math.hypot(v-x[ix(i-1)],z[i]-z[ix(i-1)]),0), km=length/count;
  const raw=x.map((_,i)=>Math.atan2(x[ix(i+1)]-x[ix(i-1)],z[ix(i-1)]-z[ix(i+1)]));
  const angles=[raw[0]];
  for (let i=1;i<=count;i++) angles[i]=angles[i-1]+angleDelta(raw[ix(i-1)],raw[ix(i)]);
  const winding=angles[count]-angles[0];
  const readAngle=i=>angles[ix(i)]+Math.floor(i/count)*winding;
  function blur(fn,i,span) {
    const n=Math.ceil(span/km);
    let sum=0, weight=0;
    for (let j=-n;j<=n;j++) {
      const w=Math.exp(-.5*(j*km/(span*.42))**2);
      sum+=w*fn(i+j);weight+=w;
    }
    return sum/weight;
  }
  const guard=h.map((height,i)=>{
    for (let j=1;j<=Math.ceil(5/km);j++) height=Math.max(height,Math.max(h[ix(i-j)],h[ix(i+j)])-.37*j*km);
    return height;
  });
  const altitude=guard.map((_,i)=>blur(j=>guard[ix(j)],i,1.3));
  function sample(array,s) {
    const i=Math.floor(s);
    return mix(array[ix(i)],array[ix(i+1)],s-i);
  }
  const smooth=angles.slice(0,count).map((_,i)=>blur(readAngle,i,3.2));
  const tangent=i=>smooth[ix(i)]+Math.floor(i/count)*winding;
  const eyeX=[],eyeZ=[],eyeY=[],subjectYaw=[],subjectPitch=[];
  for(let i=0;i<count;i++) {
    const curvature=Math.abs(tangent(i+2)-tangent(i-2))/(4*km);
    const q=i-clamp(2.15/(1+curvature*.85),.92,2.15)/km;
    const ex=sample(x,q),ez=sample(z,q),dist=Math.hypot(x[i]-ex,z[i]-ez);
    const ry=h[i]+.13;
    let ey=sample(altitude,q)+clamp(dist*.42,.48,.91);
    for(let k=1;k<=12;k++) {
      const f=k/12;
      ey=Math.max(ey,ry+(ground(mix(x[i],ex,f),mix(z[i],ez,f))+.085-ry)/f);
    }
    eyeX[i]=ex;eyeZ[i]=ez;eyeY[i]=ey;
    const chord=dist>.16?Math.atan2(x[i]-ex,ez-z[i]):tangent(i);
    subjectYaw[i]=i?subjectYaw[i-1]+angleDelta(subjectYaw[i-1],chord):chord;
    subjectPitch[i]=Math.atan2(ey-ry,Math.max(.15,dist))-.135;
  }
  const turns=subjectYaw[count-1]+angleDelta(subjectYaw[count-1],subjectYaw[0])-subjectYaw[0];
  const unwrapped=i=>subjectYaw[ix(i)]+Math.floor(i/count)*turns;
  for(let i=0;i<count;i++) {
    yaw[i]=subjectYaw[i]+.12*Math.tanh((blur(unwrapped,i,2.35)-subjectYaw[i])/.12);
    slope[i]=subjectPitch[i]+clamp(blur(j=>subjectPitch[ix(j)],i,1.8)-subjectPitch[i],-.08,.08);
  }
  const heading=i=>yaw[ix(i)]+Math.floor(i/count)*turns;
  // Budget the final sightline, not just the raw tangent: a hairpin earns enough
  // screen time to turn even when the nearest two riders are far apart.
  for(let i=1;i<=count;i++) pace[i]=pace[i-1]+Math.max(km/24,Math.abs(heading(i)-heading(i-1))/.94,
    Math.abs(slope[ix(i)]-slope[ix(i-1)])/.43);
  function timeAt(p) {
    const s=clamp(p,0,1)*count,i=Math.min(count-1,Math.floor(s));
    return mix(pace[i],pace[i+1],s-i);
  }
  function progressAt(seconds) {
    let l=0,r=count;
    while (r-l>1) { const i=(r+l)>>1;if (pace[i]<=seconds) l=i;else r=i; }
    return (l+clamp((seconds-pace[l])/(pace[r]-pace[l]),0,1))/count;
  }
  function pose(p) {
    const s=p*count, i=Math.floor(s);
    const ex=sample(eyeX,s),ez=sample(eyeZ,s),rx=sample(x,s),rz=sample(z,s);
    const ey=Math.max(sample(eyeY,s),ground(ex,ez)+.30),ry=ground(rx,rz)+.13;
    const dir=mix(heading(i),heading(i+1),s-i),pitch=sample(slope,s);
    const ahead=3.7;
    return {eye:[ex,ey,ez],look:[ex+Math.sin(dir)*ahead,ey-Math.tan(pitch)*ahead,ez-Math.cos(dir)*ahead],
      heading:dir,anchor:[rx,ry,rz]};
  }
  return {pose,timeAt,progressAt,length,seconds:pace[count]};
}

const uniformPace={timeAt:p=>p*48,progressAt:s=>s/48};
const ramp=.14;
function travelEase(t) {
  if (t>1-ramp) return 1-travelEase(1-t);
  if (t<ramp) return (t-ramp*Math.sin(Math.PI*t/ramp)/Math.PI)/(2*(1-ramp));
  return (t-ramp*.5)/(1-ramp);
}
export function makeFlightPlan(groups, rail=uniformPace) {
  const shots = [];
  let clock = 0, progress = 0;
  function add(kind, duration, to, stop) {
    shots.push({ kind, start: clock, duration, from: progress, to, stop });
    clock += duration;
    progress = to;
  }
  const travel=to=>add('course',.55+(rail.timeAt(to)-rail.timeAt(progress))/(1-ramp),to);
  add('orbit', 6.2, 0);
  add('arrival', 4.2, 0);
  for (const stop of groups) {
    if (stop.progress > progress) travel(stop.progress);
    add('rider', 2.8, stop.progress, stop);
  }
  if (progress < 1) travel(1);
  add('pullback', 5, 1);
  return { shots, duration: clock, rail };
}

export function flightAt(plan, seconds) {
  const shot = plan.shots.find(s => seconds < s.start + s.duration);
  if (!shot) return { kind: 'overview', progress: 1, t: 1 };
  const t = clamp((seconds - shot.start) / shot.duration, 0, 1);
  const progress=shot.kind==='course' ? plan.rail.progressAt(mix(plan.rail.timeAt(shot.from),plan.rail.timeAt(shot.to),travelEase(t))) : shot.to;
  return { kind: shot.kind, progress, t, stop: shot.stop };
}

// A live score update must not send an in-progress flight back to orbit.
export function retimeFlight(old, plan) {
  const shot = plan.shots.find(s => s.kind === old.kind &&
    (s.kind === 'rider' ? s.to === old.progress : s.kind !== 'course'));
  if (shot) return shot.start + old.t * shot.duration;
  const travel = plan.shots.find(s => s.kind === 'course' && s.to >= old.progress);
  if (!travel) return plan.shots.at(-1).start;
  const fraction=(plan.rail.timeAt(old.progress)-plan.rail.timeAt(travel.from))/(plan.rail.timeAt(travel.to)-plan.rail.timeAt(travel.from));
  let l=0,r=1;
  for (let i=0;i<34;i++) {const m=(l+r)/2;if(travelEase(m)<fraction) l=m;else r=m;}
  return travel.start+(l+r)*.5*travel.duration;
}
