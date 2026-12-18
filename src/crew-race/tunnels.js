import inventory from './assets/race-tunnels.json' with {type:'json'};
import { unproject } from './illustration.js';
import { clamp,ease,mix,radius,worldXZ } from './geodesy.js';

export const portalScale=range=>clamp(range/5.5,.32,1);

export function courseTunnels(course,field) {
  if(course.path.length!==inventory.pointCount) throw new Error('Tunnelprofile passen nicht zur Rennstrecke');
  function point(xy,i) {
    const [x,z]=worldXZ(unproject(xy));
    if(i>course.dockIndex && !course.localRoad(i)) return [x,z];
    // At street scale the sea-level projection misses a surveyed road by metres.
    const k=Math.hypot(x,radius+field.at(x,z),z)/radius;return [x*k,z*k];
  }
  const points=course.path.map(point),covered=new Uint8Array(points.length);
  const crossing=course.seedamm,first=crossing.spans[0][0];
  const deck=points.slice(first,crossing.last+1).map(([x,z])=>field.at(x,z)+.001);
  for(const [a,b] of crossing.spans) {
    const north=deck[a-first],south=deck[b-first];
    for(let i=a;i<=b;i++) {
      const t=(course.progressAtIndex(i)-course.progressAtIndex(a))/(course.progressAtIndex(b)-course.progressAtIndex(a));
      deck[i-first]=Math.max(deck[i-first],mix(north,south,t)+.0025*Math.sin(Math.PI*t));
    }
  }
  const deckAt=i=>i>=first && i<=crossing.last?deck[i-first]:undefined;
  const spans=[...inventory.roads.map(([first,last])=>({first,last,kind:'road',name:'Streckentunnel'})),
    {first:course.railStartIndex,last:course.railEndIndex,kind:'rail',name:'Vereinatunnel'}].sort((a,b)=>a.first-b.first);
  const mouths=[];
  for(const bore of spans) {
    const {first,last}=bore;
    bore.start=course.progressAtIndex(first);bore.end=course.progressAtIndex(last);
    bore.y0=field.at(...points[first]);bore.y1=field.at(...points[last]);
    bore.km=0;
    for(let i=first+1;i<=last;i++) bore.km+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);
    covered.fill(1,first+1,last);
    for(const [i,step,y] of [[first,1,bore.y0],[last,-1,bore.y1]]) {
      const [x,z]=points[i],[tx,tz]=points[i+step];
      mouths.push({bore,index:i,ll:unproject(course.path[i]),x,y,z,angle:Math.atan2(tx-x,tz-z)});
    }
  }
  function floor(bore,p,ground) {
    const f=clamp((p-bore.start)/(bore.end-bore.start),0,1);
    const cover=.13*ease(clamp(Math.min(f,1-f)*bore.km/.25,0,1));
    return Math.min(ground-cover,mix(bore.y0,bore.y1,f));
  }
  const at=p=>spans.find(b=>p>b.start && p<b.end);
  function position(progress) {
    const xy=course.pose(progress),i=course.indexAt(progress),[x,z]=point([xy.x,xy.y],i),ground=field.at(x,z),bore=at(progress);
    let y=bore?floor(bore,progress,ground):ground;
    if(i>=first && i<crossing.last) y=mix(deckAt(i),deckAt(i+1),(progress-course.progressAtIndex(i))/(course.progressAtIndex(i+1)-course.progressAtIndex(i)));
    else if(i===crossing.last) y=deckAt(i);
    return {x,z,ground,bore,y};
  }
  return {points,covered,spans,mouths,floor,at,position,deckAt};
}
