// Only public tile addresses leave the device. Geometry decoding and drawing
// take place off the render thread; nothing here knows a rider or an account.
import { classifyRings,VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { touchesSurvey } from './rapperswil-data.js';
import { mappedStreetMetres } from './race-road.js';

const cache=new Map(), vectorCache=new Map();
const townStreets=import.meta.glob('./assets/rapperswil/streets/*.pbf',{query:'?url&no-inline',import:'default',eager:true});
let source;
async function get(url) {
  const res=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)});
  if(!res.ok) throw new Error(`Kartendienst: HTTP ${res.status}`);
  return res;
}
async function vectors(z,x,y,town) {
  if(!town && !source) {
    const data=await (await get('https://tiles.openfreemap.org/planet')).json();
    const template=data.tiles?.[0];
    if(typeof template!=='string'||!template.startsWith('https://tiles.openfreemap.org/planet/')) throw new Error('Unbekannte Vektorquelle');
    source=template;
  }
  const url=town?townStreets[`./assets/rapperswil/streets/${x}-${y}.pbf`]:source.replace('{z}',z).replace('{x}',x).replace('{y}',y);
  if(!url) throw new Error('Lokale Strassenkachel fehlt');
  if(!vectorCache.has(url)) {
    vectorCache.set(url,get(url).then(r=>r.arrayBuffer()).then(buf=>new VectorTile(new Pbf(buf))).catch(e=>{vectorCache.delete(url);throw e;}));
    if(vectorCache.size>10) vectorCache.delete(vectorCache.keys().next().value);
  }
  return vectorCache.get(url);
}
function inkTile(tile,z,x,y) {
  const size=640,c=new OffscreenCanvas(size,size),ctx=c.getContext('2d');
  const factor=2**Math.max(0,z-14),ox=x%factor,oy=y%factor,buildings=[],n=2**z;
  const pixelsPerMetre=size*n/(40075000*Math.cos(latitude((y+.5)/n)*Math.PI/180));
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const name of ['landcover','landuse','water','waterway','building','transportation']) {
    const l=tile.layers[name];if(!l) continue;
    for(let i=0;i<l.length;i++) {
      const f=l.feature(i),cls=f.properties.class,scale=size*factor/f.extent;
      const box=f.bbox(),cx=(box[0]+box[2])*.5*scale/size-ox,cy=(box[1]+box[3])*.5*scale/size-oy;
      if(box[2]*scale<ox*size||box[0]*scale>(ox+1)*size||box[3]*scale<oy*size||box[1]*scale>(oy+1)*size) continue;
      if(name==='building' && touchesSurvey((x-ox+box[0]*factor/f.extent)/n*360-180,latitude((y-oy+box[3]*factor/f.extent)/n),
        (x-ox+box[2]*factor/f.extent)/n*360-180,latitude((y-oy+box[1]*factor/f.extent)/n))) continue;
      let fill,stroke,width=1,tunnel=false;
      if(name==='water') fill='#6db3be';
      else if(name==='waterway') {stroke='#76adb5';width=cls==='river'?2.1:1;}
      else if(name==='building') {fill='#bea08f';stroke='#9d887a';width=.55;}
      else if(name==='transportation') {
        if(['ferry','path','track','service','rail'].includes(cls)) continue;
        stroke=cls==='motorway'||cls==='trunk'?'#d9c9a7':'#eadfc1';
        width=Math.max(.65,mappedStreetMetres(f.properties)*pixelsPerMetre);
        tunnel=f.properties.brunnel==='tunnel';
        if(tunnel) {stroke='#8b9594';width*=.74;}
      } else {
        fill=({wood:'#6d917c',forest:'#6d917c',farmland:'#c9c28e',grass:'#b5c99a',glacier:'#ecf0e2',
          residential:'#d2bda6',wetland:'#96b7a5',park:'#a7c494'})[cls];
        if(!fill) continue;
      }
      ctx.beginPath();
      const geometry=f.loadGeometry();
      for(const line of geometry) {
        for(let j=0;j<line.length;j++) {
          const pt=line[j],px=pt.x*scale-ox*size,py=pt.y*scale-oy*size;
          if(j) ctx.lineTo(px,py);else ctx.moveTo(px,py);
        }
        if(f.type===3) ctx.closePath();
      }
      if(fill && f.type===3) {ctx.fillStyle=fill;ctx.fill('evenodd');}
      if(stroke) {
        ctx.strokeStyle=stroke;ctx.lineWidth=width;
        if(tunnel) ctx.setLineDash([2.8*width,2.4*width]);
        ctx.stroke();if(tunnel) ctx.setLineDash([]);
      }
      if(name==='building' && z>=15 && cx>=0 && cx<1 && cy>=0 && cy<1 && buildings.length<230) {
        for(const polygon of classifyRings(geometry)) {
          if(polygon.reduce((s,r)=>s+r.length,0)>260) continue;
          const rings=polygon.map(r=>r.slice(0,-1).map(p=>[(x-ox+p.x*factor/f.extent)/n,(y-oy+p.y*factor/f.extent)/n]));
          if(rings[0].length>=3) buildings.push({rings,h:Math.max(3,Math.min(350,Number(f.properties.render_height)||7))});
        }
      }
    }
  }
  const labels=[];
  for(const [layer,type] of [['place','place'],['mountain_peak','peak'],['water_name','water'],['waterway','river'],['poi','site'],['transportation_name','street']]) {
    if(type==='street' && z<14) continue;
    const l=tile.layers[layer];if(!l) continue;
    let count=0;
    for(let i=0;i<l.length&&count<55;i++) {
      const f=l.feature(i),p=f.properties,name=p['name:de']||p.name;
      if(!name||name.length>70 || (layer==='poi'&&!['attraction','castle','museum','viewpoint','place_of_worship','monument'].includes(p.class))) continue;
      const line=f.loadGeometry()[0];if(!line?.length) continue;
      const pt=line[Math.floor(line.length/2)],u=pt.x*factor/f.extent-ox,v=pt.y*factor/f.extent-oy;
      if(u<0||u>=1||v<0||v>=1) continue;
      labels.push({name,lon:(x+u)/n*360-180,lat:latitude((y+v)/n),type,level:type==='street'?5:4,priority:type==='street'?38:55,elevation:Number(p.ele)||0});count++;
    }
  }
  return {bitmap:c.transferToImageBitmap(),buildings,labels};
}
async function tile(kind,z,x,y,town) {
  const n=2**z,col=((x%n)+n)%n,key=`${kind}/${z}/${col}/${y}${town?'/town':''}`;
  if(cache.has(key)) return cache.get(key);
  const factor=2**Math.max(0,z-14);
  const result=kind==='ink'?inkTile(await vectors(Math.min(14,z),Math.floor(col/factor),Math.floor(y/factor),town),z,col,y):
    {bitmap:await createImageBitmap(await (await get(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${col}/${y}.png`)).blob(),
      {colorSpaceConversion:'none',premultiplyAlpha:'none'})};
  cache.set(key,result);
  if(cache.size>16) {const oldest=cache.keys().next().value;cache.get(oldest).bitmap.close();cache.delete(oldest);}
  return result;
}
const latitude=v=>Math.atan(Math.sinh(Math.PI*(1-2*v)))*180/Math.PI;
self.onmessage=async({data:{kind,z,x,y,key,town}})=>{
  try {
    const side=kind==='ink'?640:256,n=2**z,c=new OffscreenCanvas(2*side,2*side);
    const ctx=c.getContext('2d',{willReadFrequently:kind==='height'}),buildings=[],labels=[];
    for(let j=0;j<2;j++) {
      const row=await Promise.all([tile(kind,z,x,y+j,town),tile(kind,z,x+1,y+j,town)]);
      row.forEach((entry,i)=>{ctx.drawImage(entry.bitmap,i*side,j*side);if(entry.buildings) buildings.push(...entry.buildings);if(entry.labels) labels.push(...entry.labels);});
    }
    if(kind==='ink') {
      const bitmap=await createImageBitmap(c,{imageOrientation:'flipY',premultiplyAlpha:'none'});
      self.postMessage({kind,key,bitmap,buildings,labels,rect:[x/n,y/n,2/n,2/n]},[bitmap]);return;
    }
    const w=2*side,src=ctx.getImageData(0,0,w,w).data,bytes=new Uint8Array(w*w*4);
    const south=latitude((y+2)/n),north=latitude(y/n);
    for(let j=0;j<w;j++) {
      const lat=(south+(north-south)*j/(w-1))*Math.PI/180;
      const sy=Math.max(0,Math.min(w-1,((1-Math.asinh(Math.tan(lat))/Math.PI)*n/2-y)*side-.5));
      const a=Math.floor(sy),b=Math.min(w-1,a+1),f=sy-a;
      for(let i=0;i<w;i++) {
        const k=(j*w+i)*4,p=(a*w+i)*4,q=(b*w+i)*4;
        const h=Math.max(0,Math.round((src[p]*256+src[p+1]+src[p+2]/256)*(1-f)+(src[q]*256+src[q+1]+src[q+2]/256)*f-32768));
        bytes[k]=h>>8;bytes[k+1]=h&255;bytes[k+3]=255;
      }
    }
    self.postMessage({kind,key,bytes,w,rect:[x/n*360-180,south,720/n,north-south]},[bytes.buffer]);
  } catch(e) {self.postMessage({kind,key,error:e.message});}
};
