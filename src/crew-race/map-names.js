import * as T from 'three';
import index from './assets/names/index.json';
import { geographic,radius,surfacePoint,wrap } from './geodesy.js';

const files=import.meta.glob('./assets/names/*-*.json',{query:'?url',import:'default',eager:true});
const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().split(' · ')[0];
const entry=([name,lon,lat,type,level,priority,elevation])=>({name,lon,lat,type:index.kinds[type],level,priority,elevation});
const core=index.core.map(entry);
export const nameLevel=scale=>scale>3?0:scale>.34?1:scale>.095?2:scale>.028?3:scale>.007?4:5;
const limit=[4,6,9,13,18,24];
export function labelBudget(level,width,height) {
  return Math.max(2,Math.round(limit[level]*Math.min(1.05,width<600?.55:1,width*height/560000)));
}

export function atlasNames(field,invalidate) {
  const tiles=new Map(),failed=new Set(),abort=new AbortController(),measure=document.createElement('canvas').getContext('2d');
  const vec=new T.Vector3(),surface=new T.Vector3(),eyeTo=new T.Vector3(),sphereCentre=new T.Vector3(0,-radius,0);
  let retained=new Set(),closed=false,seq=0,generation=0,poolKey='',pool=[],previousExtra,terrainVersion=-1,positions=new WeakMap();
  function load(lon,lat,reach,level) {
    const list=[];
    if(level<3) return list;
    for(let y=Math.floor((lat-reach/111.2)*2);y<=Math.floor((lat+reach/111.2)*2);y++)
      for(let x=Math.floor((lon-reach/75)*2);x<=Math.floor((lon+reach/75)*2);x++) {
        const k=`${x}-${y}`,url=files[`./assets/names/${k}.json`];
        if(url) list.push({k,url,d:(x+.5-lon*2)**2+(y+.5-lat*2)**2});
      }
    const candidates=list.sort((a,b)=>a.d-b.d).slice(0,9),result=[];
    let pending=[...tiles.values()].filter(t=>!t.rows).length;
    for(const {k,url} of candidates) {
      let tile=tiles.get(k);
      if(!tile && !failed.has(k) && pending<2) {
        tile={at:seq};tiles.set(k,tile);pending++;
        const dest=tile;
        fetch(url,{signal:abort.signal}).then(r=>{if(!r.ok) throw new Error(`HTTP ${r.status}`);return r.json();})
          .then(rows=>{if(!closed) {dest.rows=rows.map(entry);generation++;}})
          .catch(e=>{if(!closed) {failed.add(k);tiles.delete(k);console.warn('Rennatlas: Lokale Namen nicht verfügbar.',e.message);}})
          .finally(()=>{if(!closed) invalidate();});
      }
      if(tile) {tile.at=seq;if(tile.rows) result.push(tile.rows);}
    }
    if(tiles.size>12) for(const [k,t] of [...tiles].sort((a,b)=>a[1].at-b[1].at)) {
      if(t.rows && t.at!==seq) tiles.delete(k);if(tiles.size<=12) break;
    }
    return result;
  }
  function hidden(point,eye,d) {
    if(d>110) return false;
    const count=Math.max(2,Math.min(14,Math.ceil(d/1.1)));
    for(let j=1;j<count;j++) {
      vec.copy(point).lerp(eye,j/count);
      const ll=geographic(vec.x,vec.y,vec.z);
      if(vec.distanceTo(sphereCentre)-radius+.024<field.height(...ll)) return true;
    }
    return false;
  }
  function layout({camera,ll,range,width,height,scale,boxes,reserved,featured,guided,extra=[],revision=0}) {
    seq++;const level=nameLevel(scale),reach=Math.max(5,range*2.7);
    const budget=Math.min(labelBudget(level,width,height),guided?(width<600?6:11):Infinity);
    const local=load(...ll,Math.min(reach,78),level);
    if(revision!==terrainVersion) {positions=new WeakMap();terrainVersion=revision;}
    const cosine=Math.max(.16,Math.cos(ll[1]*Math.PI/180));
    const band=Math.round(Math.log2(range)*5),step=Math.max(.25,2**(band/5)*.22);
    const key=`${generation}/${level}/${band}/${Math.floor(ll[0]*111/step)}/${Math.floor(ll[1]*111/step)}`;
    if(key!==poolKey || (extra.length?extra:null)!==previousExtra) {
      poolKey=key;previousExtra=extra.length?extra:null;pool=[];
      const centreCountry=level<2?field.country(...ll):null;
      for(const group of [core,...local,extra]) for(const a of group) {
        if(a.level>level || (level>2 && a.type==='country')) continue;
        const dx=(wrap(a.lon-ll[0]+180,360)-180)*111.2*cosine,dy=(a.lat-ll[1])*111.2;
        if(Math.abs(dx)>reach*1.12||Math.abs(dy)>reach*1.12) continue;
        const id=`${a.type}/${a.name}/${a.lon}/${a.lat}`;
        const score=a.level*18-a.priority*.24+Math.min(1,Math.hypot(dx,dy)/reach)*20-(retained.has(id)?6:0)-
          (a.type==='country' && a.name===centreCountry?24:0);
        pool.push({a,id,score});
      }
      pool.sort((a,b)=>a.score-b.score||a.id.localeCompare(b.id));
    }
    const names=new Set(featured.map(l=>fold(l.name))),types={},selected=[];
    const gap=[22,16,12,8,6,4][level];
    let traces=0;
    for(const {a,id} of pool) {
      if(selected.length+featured.length>=budget) break;
      const key=fold(a.name);
      const maxKind=a.type==='country' && level>0?1:Math.max(3,Math.ceil(budget*.55));
      if(names.has(key)||(types[a.type]??0)>=maxKind) continue;
      let anchor=positions.get(a);
      if(!anchor) {anchor=surfacePoint(a.lon,a.lat,field.height(a.lon,a.lat)+.025);positions.set(a,anchor);}
      surface.set(...anchor);
      eyeTo.copy(camera.position).sub(surface);
      if(eyeTo.dot(vec.copy(surface).sub(sphereCentre).normalize())<-.02) continue;
      vec.copy(surface).project(camera);
      if(vec.z< -1||vec.z>1||Math.abs(vec.x)>.97||Math.abs(vec.y)>.93) continue;
      const x=(vec.x+1)*width/2, y=(1-vec.y)*height/2;
      const text=a.type==='peak' && a.elevation && level>=4?`${a.name} · ${a.elevation} m`:a.name;
      measure.font=(a.type==='water'||a.type==='river'?'italic 12px Georgia':'600 12px system-ui');
      const w=measure.measureText(text).width+14,h=18;
      const fits=(cx,cy)=>{
        const overlaps=b=>Math.abs(cx-b[0])<(w+b[2])/2+gap && Math.abs(cy-b[1])<(h+b[3])/2+gap;
        return cx-w/2>=4&&cx+w/2<=width-4&&cy-h/2>5&&cy+h/2<height-5&&!boxes.some(overlaps)&&!reserved.some(overlaps);
      };
      const cy=[y-9,y+11].find(c=>fits(x,c));if(cy===undefined) continue;
      if(++traces>budget*5) break;
      if(hidden(surface,camera.position,eyeTo.length())) continue;
      names.add(key);types[a.type]=(types[a.type]??0)+1;boxes.push([x,cy,w,h]);
      selected.push({key:id,name:text,type:a.type,x,y:cy-h/2});
    }
    retained=new Set(selected.map(s=>s.key));
    return selected;
  }
  return {layout,dispose(){closed=true;abort.abort();tiles.clear();}};
}
