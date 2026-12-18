import {clamp,ease,mix} from './geodesy.js';

// Dimensions in kilometres in the scene, metres in source data.
export const kerb=.00018,carLength=.0042,carWidth=.00186,carHeight=.00148;
export const roadLeg=(course,p)=>p>=course.waterEnd&&(p<course.railStart||p>course.railEnd);
const roadClasses={motorway:14,trunk:9,primary:7,secondary:6.5,tertiary:6,residential:5.5,living_street:4.5};
export function mappedStreetMetres({width,lanes,class:kind}) {
  const tagged=typeof width==='number'?width:typeof width==='string'&&/^\d+(?:\.\d+)?\s*m?$/.test(width.trim())?parseFloat(width):NaN;
  const count=Number(lanes);
  return tagged>=2&&tagged<=35?tagged:count>=1&&count<=10?count*3.25:Object.hasOwn(roadClasses,kind)?roadClasses[kind]:5.5;
}

export function raceRoad(course,field,network) {
  const scale=course.lengthKm, crossing=course.seedamm, rows=[], segments=[];
  const bridgeStart=course.progressAtIndex(crossing.spans[0][0]),bridgeEnd=course.progressAtIndex(crossing.last);
  function halfWidth(p) {
    const bridge=1-ease(clamp(Math.max(bridgeStart-p,p-bridgeEnd,0)*scale/.14,0,1));
    return mix(mix(.003,.00325,course.regionalRoadWeight(p)),.0035,bridge);
  }
  function surface(x,z,sx,sz,deck) {
    const l=deck??field.at(x-sx,z-sz),r=deck??field.at(x+sx,z+sz),w=Math.hypot(sx,sz);
    const bank=clamp((r-l)/2,-.05*w,.05*w);
    const y=Math.max(l+bank,r-bank,deck??field.at(x,z))+(deck===undefined?.00045:.00008);
    return {x,z,sx,sz,left:y-bank,right:y+bank};
  }
  function row(i) {
    if(rows[i]) return rows[i];
    const points=network.points,[x,z]=points[i],a=points[Math.max(0,i-1)],b=points[Math.min(i+1,points.length-1)];
    const dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz)||1,p=course.progressAtIndex(i);
    const w=halfWidth(p);
    return rows[i]=surface(x,z,-dz/len*w,dx/len*w,network.deckAt(i));
  }
  function segment(i) {
    if(segments[i]) return segments[i];
    const a=row(i),b=row(i+1),n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.018));
    const y0=network.deckAt(i),y1=network.deckAt(i+1),out=[a];
    // The regional centreline can skip hundreds of metres between vertices.
    // Fit pavement to the intervening relief without changing that alignment.
    for(let j=1;j<n;j++) {
      const t=j/n;
      out.push(surface(mix(a.x,b.x,t),mix(a.z,b.z,t),mix(a.sx,b.sx,t),mix(a.sz,b.sz,t),
        y0===undefined||y1===undefined?undefined:mix(y0,y1,t)));
    }
    out.push(b);
    return segments[i]=out;
  }
  // Sample the same cross-sections as the uploaded triangles, including
  // elevated bridge decks, rather than seating tyres on the terrain below.
  function sample(p) {
    const i=Math.min(course.indexAt(p),network.points.length-2),start=course.progressAtIndex(i);
    const sections=segment(i),n=sections.length-1;
    const f=clamp((p-start)/(course.progressAtIndex(i+1)-start),0,1)*n,j=Math.min(n-1,Math.floor(f));
    const t=f-j,a=sections[j],b=sections[j+1];
    const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)||1;
    const sx=mix(a.sx,b.sx,t),sz=mix(a.sz,b.sz,t),left=mix(a.left,b.left,t),right=mix(a.right,b.right,t);
    const bore=network.at(p);
    const grade=bore?(bore.y1-bore.y0)/bore.km:((b.left+b.right)-(a.left+a.right))/(2*len);
    return {x:mix(a.x,b.x,t),z:mix(a.z,b.z,t),sx,sz,left,right,dx:dx/len,dz:dz/len,grade,
      boreFloor:bore?network.position(p).y:undefined};
  }
  function section(i,end) {
    const span=segment(i),hi=course.progressAtIndex(i+1);
    if(end>=hi) return span.slice(1);
    const lo=course.progressAtIndex(i),count=Math.ceil((end-lo)/(hi-lo)*(span.length-1));
    const {x,z}=network.position(end);
    return [...span.slice(1,count),{...sample(end),x,z}];
  }
  function stagger(progress,index,count) {
    const bore=network.at(progress),start=bore?.start??(progress>course.railEnd?course.railEnd:course.waterEnd);
    const end=bore?.end??(progress<course.railStart?course.railStart:1);
    const front=clamp(progress,start+(.003+(count-1)*.006)/scale,end-.003/scale);
    return front-index*.006/scale;
  }
  return {halfWidth,row,sample,section,stagger};
}
