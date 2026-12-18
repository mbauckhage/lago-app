import inventory from './assets/race-tunnels.json' with {type:'json'};
import { unproject } from './illustration.js';
import { clamp,ease,mix,worldXZ } from './geodesy.js';
import { coursePosition } from './flight-path.js';

export const portalScale=range=>clamp(range/5.5,.32,1);

export function courseTunnels(course,field) {
  if(course.path.length!==inventory.pointCount) throw new Error('Tunnelprofile passen nicht zur Rennstrecke');
  const points=course.path.map(p=>worldXZ(unproject(p))),covered=new Uint8Array(points.length);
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
    const [x,z]=coursePosition(course,progress),ground=field.at(x,z),bore=at(progress);
    return {x,z,ground,bore,y:bore?floor(bore,progress,ground):ground};
  }
  return {points,covered,spans,mouths,floor,at,position};
}
