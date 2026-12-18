// East / up / south Earth-centred frame translated to the centre of the race.
// The same frame is used by the globe, local terrain, models and navigation.
export const radius = 6371;
export const radians = Math.PI / 180;
export const meridian = 8.22;
export const parallel = 46.82;
const sp = Math.sin(parallel*radians), cp = Math.cos(parallel*radians);
export const wrap = (v, span) => ((v % span) + span) % span;
export const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
export const ease = t => t*t*(3-2*t);
export const mix = (a,b,t) => a+(b-a)*t;
export const angleDelta = (a,b) => wrap(b-a+Math.PI,2*Math.PI)-Math.PI;

export function normal(lon,lat) {
  const l=(lon-meridian)*radians, p=lat*radians, c=Math.cos(p), s=Math.sin(p), u=c*Math.cos(l);
  return [c*Math.sin(l), cp*u+sp*s, sp*u-cp*s];
}
export function fromNormal(x,y,z) {
  return [wrap(meridian+Math.atan2(x,cp*y+sp*z)/radians+180,360)-180,
    Math.asin(clamp(sp*y-cp*z,-1,1))/radians];
}
export function geographic(x,y,z) {
  const r=Math.hypot(x,radius+y,z);
  return fromNormal(x/r,(radius+y)/r,z/r);
}
export function surfacePoint(lon,lat,h=0) {
  const n=normal(lon,lat), r=radius+h;
  return [r*n[0],r*n[1]-radius,r*n[2]];
}
export function worldXZ([lon,lat]) {
  const n=normal(lon,lat);
  return [n[0]*radius,n[2]*radius];
}
// Inverse for race geometry on the hemisphere around Switzerland. World navigation
// uses the full position (geographic), so it has no hemisphere or border clamp.
export function lonLat(x,z,r=radius) {
  return fromNormal(x/r,Math.sqrt(Math.max(0,1-(x*x+z*z)/(r*r))),z/r);
}
export function basis(lon,lat) {
  const l=(lon-meridian)*radians;
  const up=normal(lon,lat), east=[Math.cos(l),-cp*Math.sin(l),-sp*Math.sin(l)];
  const north=[up[1]*east[2]-up[2]*east[1],up[2]*east[0]-up[0]*east[2],up[0]*east[1]-up[1]*east[0]];
  return {up,east,north};
}
