import { createRaceCourse } from './illustration.js';

let course;
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

export function tileCourse(riders, width, height, measure) {
  if (!riders.length) return null;
  course ??= createRaceCourse();
  const points = course.prefix(riders[0].progress);
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const w = Math.max(...xs) - left, h = Math.max(...ys) - top;
  const scale = Math.min((width - 48) / (w || 1), (height - 52) / (h || 1));
  const project = (x, y) => ({
    x: (width - w * scale) / 2 + (x - left) * scale,
    y: (height - h * scale) / 2 + (y - top) * scale
  });
  const line = [];
  let last;
  points.forEach(([x,y], i) => {
    const p = project(x,y);
    if (last && i < points.length - 1 && Math.hypot(p.x-last.x, p.y-last.y) < 1.6) return;
    last = p;
    line.push(p.x.toFixed(1) + ',' + p.y.toFixed(1));
  });
  const dots = riders.map(rider => {
    const { x, y } = course.pose(rider.progress);
    return { ...project(x,y), id: rider.id, leader: rider.rank === 1, name: rider.name.trim().split(/\s+/)[0] };
  });
  const labels = [];
  for (const dot of dots) {
    const half = Math.min(width / 2, Math.ceil(measure(dot.name) / 2) + 7);
    // Try positions near the true point first, then fan out tied riders.
    const offsets = [0, -24, 24, -48, 48, -72, 72];
    outer: for (const dy of [-18, 18, -41, 41, -64, 64, -87, 87]) {
      const y = dot.y + dy;
      if (y < 10 || y > height - 10) continue;
      for (const dx of offsets) {
        const x = clamp(dot.x + dx, half, width - half);
        if (labels.some(l => Math.abs(x-l.x) < half+l.half+3 && Math.abs(y-l.y) < 22)) continue;
        if (dots.some(d => Math.abs(x-d.x) < half+5 && Math.abs(y-d.y) < 15)) continue;
        labels.push({ dot, x, y, half, edge: y + (dy < 0 ? 9 : -9) });
        break outer;
      }
    }
  }
  return { line: line.join(' '), dots, labels, start: project(...points[0]) };
}
