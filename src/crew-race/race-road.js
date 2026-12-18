import {clamp,ease,mix} from './geodesy.js';

// Map kilometres. The kerbs are outside the usable lane.
export const asphaltEdge=.80, kartScale=.41, laneSpacing=.12;
const townHalfWidth=.0035;
export const regionalHalfWidth=n=>(.17+(n-1)*laneSpacing)/(2*asphaltEdge);

export function roadKartFactor(course,p,count) {
  const town=Math.min(.0165,townHalfWidth/regionalHalfWidth(count));
  return mix(town,1,course.regionalRoadWeight(p));
}

export function raceRoad(course,field,network,groups) {
  const ties=groups.filter(g=>g.riders.length>1&&g.progress>=course.waterEnd&&
    !(g.progress>=course.railStart&&g.progress<=course.railEnd));
  function halfWidth(p) {
    let lanes=1;
    for(const g of ties) {
      const taper=1-ease(clamp((Math.abs(p-g.progress)-.00045)/.0015,0,1));
      lanes=Math.max(lanes,1+taper*(Math.min(4,g.riders.length)-1));
    }
    return mix(townHalfWidth,regionalHalfWidth(lanes),course.regionalRoadWeight(p));
  }
  function row(i) {
    const points=network.points,[x,z]=points[i],a=points[Math.max(0,i-1)],b=points[Math.min(i+1,points.length-1)];
    const dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz)||1,p=course.progressAtIndex(i);
    const w=halfWidth(p),sx=-dz/len*w,sz=dx/len*w,deck=network.deckAt(i);
    const l=deck??field.at(x-sx,z-sz),r=deck??field.at(x+sx,z+sz);
    const lift=mix(.002,.036,course.regionalRoadWeight(p))+Math.max(0,(deck??field.at(x,z))-(l+r)/2);
    return {x,z,sx,sz,left:l+lift,right:r+lift};
  }
  // Sample the same cross-sections as the uploaded triangles, including
  // elevated bridge decks, rather than seating tyres on the terrain below.
  function sample(p) {
    const i=Math.min(course.indexAt(p),network.points.length-2),start=course.progressAtIndex(i);
    const t=clamp((p-start)/(course.progressAtIndex(i+1)-start),0,1),a=row(i),b=row(i+1);
    const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)||1;
    const sx=mix(a.sx,b.sx,t),sz=mix(a.sz,b.sz,t),left=mix(a.left,b.left,t),right=mix(a.right,b.right,t);
    return {sx,sz,left,right,dx:dx/len,dz:dz/len,grade:((b.left+b.right)-(a.left+a.right))/(2*len)};
  }
  return {halfWidth,row,sample};
}
