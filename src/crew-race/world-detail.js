import * as T from 'three';
import { clamp,ease,wrap } from './geodesy.js';
import { imageTexture,meta,reliefScale } from './earth-atlas.js';
import { surveyedTown } from './rapperswil-data.js';

export function worldDetail(invalidate) {
  const none=()=>new T.Vector4(500,500,1,1);
  const uniforms={globalInk:{value:null},inkBounds:{value:none()},townInkBounds:{value:new T.Vector4(0,0,0,0)},streetInkMix:{value:0},
    extraDEM:{value:null},extraBounds:{value:none()},detailMix:{value:0}};
  const current={},wanted={},failed=new Map();
  const saveData=Boolean(navigator.connection?.saveData);
  let noWorker=typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined';
  let worker,busy=false,timer,dead=false,height,blend=0,revision=0,heightVersion=0,runningKey,footprints,labels=[];
  function job(kind,z,lon,lat,town=false) {
    const n=2**z,x=Math.floor((lon+180)/360*n-.5),y=clamp(Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*n/2-.5),0,n-2);
    return {kind,z,x,y,town,key:`${kind}/${z}/${x}/${y}${town?'/town':''}`};
  }
  function pump() {
    if(dead||busy) return;
    const req=[wanted.height,wanted.ink].find(r=>r && r.key!==current[r.kind] && (!failed.has(r.key)||performance.now()-failed.get(r.key)>90000));
    if(!req) return;
    if(!worker) {
      try { worker=new Worker(new URL('./detail-worker.js',import.meta.url),{type:'module'}); }
      catch(error) {
        noWorker=true;console.warn('Rennatlas: Detail-Worker nicht verfügbar; Offline-Atlas bleibt aktiv.',error);invalidate();return;
      }
      worker.onmessage=({data})=>{
        busy=false;
        if(data.error) {
          failed.set(data.key,performance.now());console.warn('Rennatlas: Offline-Karte bleibt aktiv.',data.error);invalidate();
        } else if(!dead && wanted[data.kind]?.key===data.key) {
          current[data.kind]=data.key;
          if(data.kind==='ink') {
            uniforms.globalInk.value?.image?.close?.();uniforms.globalInk.value?.dispose();
            uniforms.globalInk.value=imageTexture(data.bitmap,true);uniforms.inkBounds.value.set(...data.rect);
            if(wanted.ink.town) {
              const [west,top,w,h]=data.rect,latitude=y=>Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI;
              const south=latitude(top+h);
              uniforms.townInkBounds.value.set(west*360-180,south,w*360,latitude(top)-south);
            } else uniforms.townInkBounds.value.z=0;
            footprints=data.buildings.length?data.buildings:null;
            labels=data.labels;
          } else {
            const overlap=height && Math.abs(data.rect[0]-height.rect[0])<data.rect[2] && Math.abs(data.rect[1]-height.rect[1])<data.rect[3];
            height=data;blend=overlap?blend:0;heightVersion++;
            uniforms.extraDEM.value?.dispose();
            const t=new T.DataTexture(data.bytes,data.w,data.w,T.RGBAFormat);
            t.minFilter=t.magFilter=T.LinearFilter;t.needsUpdate=true;
            uniforms.extraDEM.value=t;uniforms.extraBounds.value.set(...data.rect);
          }
          invalidate();
        } else data.bitmap?.close();
        pump();
      };
      worker.onerror=e=>{
        console.warn('Rennatlas: Detaildienst nicht verfügbar.',e.message);
        failed.set(runningKey,performance.now());busy=false;worker.terminate();worker=null;invalidate();
      };
    }
    busy=true;runningKey=req.key;worker.postMessage(req);
  }
  function update(ll,range,exploring) {
    if(noWorker) return;
    const [lon,lat]=ll,[w,s,e,n]=meta.alps,mercator=Math.abs(lat)<84.5;
    const local=lon>w+.12&&lon<e-.12&&lat>s+.12&&lat<n-.12;
    const nextHeight=!saveData && !local && mercator && range<180?job('height',8,lon,lat):null;
    const z=clamp(Math.round(Math.log2(40075*Math.cos(lat*Math.PI/180)/Math.max(1.15*range,.16))),8,17);
    // The local street plates also cover the crossing outside the municipal polygon.
    const seedamm=lon>=8.791 && lon<=8.815 && lat>=47.205 && lat<=47.224;
    const town=range<(exploring?2.4:1.75) && (seedamm||surveyedTown(lon,lat));
    const nextInk=town?job('ink',Math.max(14,z),lon,lat,true):
      !saveData&&exploring&&mercator&&(range<2.4||(!local&&range<38))?job('ink',z,lon,lat):null;
    uniforms.streetInkMix.value=local?1-ease(clamp((range-.8)/.95,0,1)):1-ease(clamp((range-30)/8,0,1));
    if(nextHeight?.key!==wanted.height?.key || nextInk?.key!==wanted.ink?.key) {
      wanted.height=nextHeight;wanted.ink=nextInk;clearTimeout(timer);timer=setTimeout(pump,180);
    }
    if(!nextInk) uniforms.inkBounds.value.x=500;
    else if(current.ink===nextInk.key) uniforms.inkBounds.value.set(nextInk.x/(2**nextInk.z),nextInk.y/(2**nextInk.z),2/(2**nextInk.z),2/(2**nextInk.z));
  }
  function tick(dt) {
    // Text follows each height change; geometry caches use the settled revision.
    if(height && blend<1) {blend=Math.min(1,blend+dt/1.1);uniforms.detailMix.value=ease(blend);heightVersion++;if(blend===1) revision++;invalidate();}
  }
  function elevation(lon,lat,low) {
    if(!height||blend===0) return low;
    const {rect,bytes,w}=height, u=wrap(lon-rect[0],360)/rect[2],v=(lat-rect[1])/rect[3];
    const edge=Math.min(u,v,1-u,1-v);if(edge<=0) return low;
    const x=u*(w-1),y=v*(w-1),a=Math.floor(x),b=Math.floor(y),fx=x-a,fy=y-b;
    const h=(i,j)=>{const k=(j*w+i)*4;return (bytes[k]*256+bytes[k+1])*reliefScale;};
    const z=(1-fy)*((1-fx)*h(a,b)+fx*h(a+1,b))+fy*((1-fx)*h(a,b+1)+fx*h(a+1,b+1));
    return low+(z-low)*ease(clamp(edge/.1,0,1))*uniforms.detailMix.value;
  }
  return {uniforms,update,tick,elevation,hasHeight:()=>Boolean(height),get revision(){return revision;},get heightVersion(){return heightVersion;},
    get footprints(){return wanted.ink?.key===current.ink?footprints:null;},
    get labels(){return wanted.ink?.key===current.ink?labels:[];},
    get status(){return noWorker||[wanted.height,wanted.ink].some(r=>r&&failed.has(r.key))?'Offline-Atlas':busy?'Kartendetails laden …':'';},dispose(){
    dead=true;clearTimeout(timer);worker?.terminate();uniforms.globalInk.value?.image?.close?.();
    uniforms.globalInk.value?.dispose();uniforms.extraDEM.value?.dispose();
  }};
}
