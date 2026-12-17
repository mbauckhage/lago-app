import { project, unproject } from './illustration.js';

// Local tangent plane, in kilometres. Course distances remain those of the standings map.
const origin = [8.22, 46.82];
const kmLat = 111.2, kmLon = kmLat * Math.cos(origin[1] * Math.PI / 180);
export const worldXZ = ([lon, lat]) => [(lon - origin[0]) * kmLon, (origin[1] - lat) * kmLat];
export const lonLat = (x, z) => [origin[0] + x / kmLon, origin[1] - z / kmLat];
export const ease = t => t * t * (3 - 2 * t);
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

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

export function makeFlightPlan(groups) {
  const shots = [];
  let clock = 0, progress = 0;
  function add(kind, duration, to, stop) {
    shots.push({ kind, start: clock, duration, from: progress, to, stop });
    clock += duration;
    progress = to;
  }
  add('orbit', 5.2, 0);
  add('arrival', 3.8, 0);
  for (const stop of groups) {
    if (stop.progress > progress) add('course', .8 + 48 * (stop.progress - progress), stop.progress);
    add('rider', 2.8, stop.progress, stop);
  }
  if (progress < 1) add('course', .8 + 48 * (1 - progress), 1);
  add('pullback', 3.8, 1);
  return { shots, duration: clock };
}

export function flightAt(plan, seconds) {
  const shot = plan.shots.find(s => seconds < s.start + s.duration);
  if (!shot) return { kind: 'overview', progress: 1, t: 1 };
  const t = clamp((seconds - shot.start) / shot.duration, 0, 1);
  return { kind: shot.kind, progress: shot.from + (shot.to - shot.from) * ease(t), t, stop: shot.stop };
}

// A live score update must not send an in-progress flight back to orbit.
export function retimeFlight(old, plan) {
  const shot = plan.shots.find(s => s.kind === old.kind &&
    (s.kind === 'rider' ? s.to === old.progress : s.kind !== 'course'));
  if (shot) return shot.start + old.t * shot.duration;
  const travel = plan.shots.find(s => s.kind === 'course' && s.to >= old.progress);
  if (!travel) return plan.shots.at(-1).start;
  const fraction = clamp((old.progress - travel.from) / (travel.to - travel.from), 0, 1);
  const t = .5 - Math.sin(Math.asin(1 - 2 * fraction) / 3); // inverse smoothstep
  return travel.start + t * travel.duration;
}
