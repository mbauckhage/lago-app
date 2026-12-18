import survey from './assets/rapperswil/index.json' with {type:'json'};
import { clamp,ease } from './geodesy.js';

export { survey };
export const surveyAccents=['#24dbed','#9775ff','#38e6a3','#498fff','#ce70f6'];
const [west,south,east,north]=survey.terrain.bounds,[fadeX,fadeY]=survey.terrain.fade;
function insideRing(lon,lat,ring) {
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const [x,y]=ring[i],[u,v]=ring[j];
    if((y>lat)!==(v>lat) && lon<(u-x)*(lat-y)/(v-y)+x) inside=!inside;
  }
  return inside;
}
export function surveyedTown(lon,lat) {
  const [w,s,e,n]=survey.bounds;
  if(lon<w||lon>e||lat<s||lat>n) return false;
  return survey.boundary.some(rings=>insideRing(lon,lat,rings[0])&&!rings.some((r,i)=>i>0&&insideRing(lon,lat,r)));
}

// A neighbouring tile may contain a footprint whose centre is outside town
// but whose bounds cross the survey. Never draw a second house over that edge.
export function touchesSurvey(w,s,e,n) {
  const [a,b,c,d]=survey.bounds;
  if(e<a||n<b||w>c||s>d) return false;
  if(surveyedTown((w+e)/2,(s+n)/2)) return true;
  for(const rings of survey.boundary) for(const ring of rings) for(let i=1;i<ring.length;i++) {
    const [x,y]=ring[i-1],[u,v]=ring[i];
    if(Math.max(x,u)<w||Math.min(x,u)>e||Math.max(y,v)<s||Math.min(y,v)>n) continue;
    if(x>=w&&x<=e&&y>=s&&y<=n) return true;
    if(x!==u) for(const k of [w,e]) {const f=(k-x)/(u-x),py=y+(v-y)*f;if(f>=0&&f<=1&&py>=s&&py<=n)return true;}
    if(y!==v) for(const k of [s,n]) {const f=(k-y)/(v-y),px=x+(u-x)*f;if(f>=0&&f<=1&&px>=w&&px<=e)return true;}
  }
  return false;
}

export function townTerrainWeight(lon,lat) {
  if(lon<=west||lon>=east||lat<=south||lat>=north) return 0;
  return ease(clamp(Math.min((lon-west)/fadeX,(east-lon)/fadeX,(lat-south)/fadeY,(north-lat)/fadeY),0,1));
}

export function surveyPlaces(overlay) {
  if(!Array.isArray(overlay?.targets) || (overlay.targets.length && overlay.revision!==survey.revision))
    throw new Error('Gebäudeauswahl und Vermessungsstand stimmen nicht überein.');
  const keys=new Set(survey.tiles.map(t=>t.key));
  return overlay.targets.map((a,i)=>{
    if(typeof a.id!=='string'||!a.id||typeof a.name!=='string'||!a.name.trim()||
      !Number.isInteger(a.slot)||a.slot<1||a.slot>surveyAccents.length)
      throw new Error('Ungültige Gebäudeauswahl.');
    if(a.ranges) {
      const tiles=Object.keys(a.ranges);
      if(!Number.isSafeInteger(a.egid)||![a.anchor,a.size].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||
        !tiles.length||!tiles.every(key=>keys.has(key)&&Array.isArray(a.ranges[key])))
        throw new Error('Ungültige Gebäudeauswahl.');
      return {id:a.id,egid:a.egid,ranges:a.ranges,anchor:a.anchor,size:a.size,tiles,
        label:a.name,slot:a.slot};
    }
    const footprint=a.footprint;
    if(!Number.isSafeInteger(a.egid)||!Number.isFinite(a.lon)||!Number.isFinite(a.lat)||
    a.lon<5.5||a.lon>11||a.lat<45.5||a.lat>48.5||
    !['openstreetmap','approximate'].includes(a.source)||
      (footprint!==null&&footprint!==undefined&&(!Array.isArray(footprint.coordinates)||footprint.coordinates.length<4||
      footprint.coordinates.length>256||!footprint.coordinates.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=5.5&&p[0]<=11&&p[1]>=45.5&&p[1]<=48.5)||
      footprint.coordinates[0][0]!==footprint.coordinates.at(-1)[0]||footprint.coordinates[0][1]!==footprint.coordinates.at(-1)[1]||
        !Number.isFinite(footprint.height)||footprint.height<2||footprint.height>100)))
      throw new Error('Ungültige Gebäudeauswahl.');
    return {id:a.id,egid:a.egid,lon:a.lon,lat:a.lat,footprint:footprint??null,source:a.source,label:a.name,slot:a.slot};
  });
}

export function accentSurveyVertices(vertices,ranges,slot) {
  for(const [start,count] of ranges) {
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(count)||start<0||count<1||start+count>vertices.length/4)
      throw new Error('Gebäudeauswahl ausserhalb der Vermessungskachel.');
    for(let i=4*start+3;i<4*(start+count);i+=4) vertices[i]=vertices[i]%3+slot*3;
  }
}

// Tile-local 5 cm XYZ + neutral surface class, signed normals, triangles and crease edges.
export function readSurveyTile(buffer,tile) {
  if(buffer.byteLength!==tile.bytes || buffer.byteLength<20) throw new Error('Unvollständiges Gebäudemodell');
  const h=new DataView(buffer);
  const n=h.getUint32(4,true),count=h.getUint32(8,true),step=h.getUint32(12,true),lines=h.getUint32(16,true);
  if(h.getUint32(0)!==0x524a4232 || n===0 || count!==tile.triangles*3 || ![2,4].includes(step) || lines%2 ||
    20+12*n+step*(count+lines)!==buffer.byteLength) throw new Error('Ungültiges Gebäudeformat');
  const indices=step===2?Uint16Array:Uint32Array,offset=20+12*n;
  return {vertices:new Int16Array(buffer,20,n*4),normals:new Int8Array(buffer,20+8*n,n*4),
    indices:new indices(buffer,offset,count),edges:new indices(buffer,offset+step*count,lines)};
}
