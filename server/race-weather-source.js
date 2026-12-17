import { parentPort,workerData } from 'node:worker_threads';
import { HOUR,MINUTE,forecastFields,forecastMaxAge,lv95,meteoGrid,missing,radarMaxAge,wetByte } from '../shared/race-weather.js';

const host='https://data.geo.admin.ch', catalog=`${host}/api/stac/v1/collections`;
const local='ch.meteoschweiz.ogd-local-forecasting';
const dateKey=ms=>new Date(ms).toISOString().slice(0,10).replaceAll('-','');
const hourKey=ms=>new Date(ms).toISOString().slice(0,13).replace(/[-T]/g,'')+'00';
const stamp=s=>Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6,8),+s.slice(8,10),+s.slice(10,12));
async function response(url,optional=false) {
  const r=await fetch(url,{signal:AbortSignal.timeout(65000),redirect:'error',headers:{'User-Agent':'Lago-Rennatlas/1.0'}});
  if(optional && r.status===404) return null;
  if(!r.ok) throw new Error(`MeteoSwiss HTTP ${r.status}`);
  return r;
}
async function bytes(r,limit) {
  if(Number(r.headers.get('content-length'))>limit) throw new Error('MeteoSwiss asset exceeds size limit');
  const chunks=[];let size=0;
  for await(const part of r.body) {
    size+=part.length;if(size>limit) throw new Error('MeteoSwiss asset exceeds size limit');
    chunks.push(part);
  }
  return Buffer.concat(chunks,size);
}
async function assets(collection,day) {
  const r=await response(`${catalog}/${collection}/items/${day}-ch`,true);
  if(!r) return [];
  const item=JSON.parse((await bytes(r,3_000_000)).toString());
  return Object.entries(item.assets??{}).filter(([key,a])=>
    typeof a?.href==='string' && a.href===`${host}/${collection}/${day}-ch/${key}`);
}

function forecastRun(list,now) {
  const sets=new Map();
  for(const [file,a] of list) {
    const m=/^vnut12\.lssw\.(\d{12})\.(\w+)\.csv$/.exec(file);
    if(!m||!forecastFields.includes(m[2])) continue;
    const t=stamp(m[1]);if(t>now+MINUTE||now-t>forecastMaxAge) continue;
    if(!sets.has(t)) sets.set(t,{});
    sets.get(t)[m[2]]=a.href;
  }
  const time=[...sets.keys()].sort((a,b)=>b-a).find(t=>forecastFields.every(f=>sets.get(t)[f]));
  return time===undefined?null:{time,files:sets.get(time)};
}

export function pointGrid(csv) {
  const [header,...lines]=csv.trim().split(/\r?\n/),cols=header.split(';');
  const col=k=>{const i=cols.indexOf(k);if(i<0) throw new Error(`Missing MeteoSwiss column ${k}`);return i;};
  const lon=col('point_coordinates_wgs84_lon'),lat=col('point_coordinates_wgs84_lat'),id=col('point_id'),type=col('point_type_id');
  const points=[],buckets=new Map(),g=meteoGrid;
  const bx=x=>Math.floor(x/.12),by=y=>Math.floor(y/.08);
  for(const line of lines) {
    const row=line.split(';'),x=Number(row[lon]),y=Number(row[lat]);
    if(!(x>=g.west-.12 && y>=g.south-.08 && x<=g.west+g.width*g.dx+.12 && y<=g.south+g.height*g.dy+.08)) continue;
    const p={x,y,id:Number(row[id])*10+Number(row[type])},k=bx(x)+','+by(y);
    if(!buckets.has(k)) buckets.set(k,[]);
    buckets.get(k).push(p);points.push(p);
  }
  if(!points.length) throw new Error('No Swiss forecast locations');
  const used=new Map(),index=new Int32Array(g.width*g.height).fill(-1);
  for(let j=0;j<g.height;j++) for(let i=0;i<g.width;i++) {
    const x=g.west+i*g.dx,y=g.south+j*g.dy;let closest,d2=8**2;
    for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) for(const p of buckets.get((bx(x)+dx)+','+(by(y)+dy))??[]) {
      const d=((p.x-x)*76)**2+((p.y-y)*111.2)**2;
      if(d<d2) {closest=p;d2=d;}
    }
    if(closest) {if(!used.has(closest.id)) used.set(closest.id,used.size);index[j*g.width+i]=used.get(closest.id);}
  }
  return {used,index,pointCount:points.length};
}

async function readParameter(url,field,grid,hours,start) {
  const r=await response(url),data=new Uint8Array(grid.used.size*hours).fill(missing),times=new Map();
  for(let h=0;h<hours;h++) times.set(hourKey(start+h*HOUR),h);
  let carry='',header=true,total=0,valid=0;
  function line(s) {
    if(header) {
      if(s.trim()!==`point_id;point_type_id;Date;${field}`) throw new Error(`Invalid ${field} header`);
      header=false;return;
    }
    const a=s.indexOf(';'),b=s.indexOf(';',a+1),c=s.indexOf(';',b+1);
    if(a<0||b<0||c<0) return;
    const h=times.get(s.slice(b+1,c));if(h===undefined) return;
    const i=grid.used.get(Number(s.slice(0,a))*10+Number(s.slice(a+1,b)));if(i===undefined) return;
    const text=s.slice(c+1).trim(),v=Number(text);
    if(!text||!Number.isFinite(v)) return;
    let value;
    if(field===forecastFields[0]) {value=v%100;if(!Number.isInteger(value)||value<1||value>42) return;}
    else if(field===forecastFields[4]) {if(v<0) return;value=wetByte(v);}
    else if(field===forecastFields[5]) {if(v< -55||v>65) return;value=Math.round(110+2*v);}
    else {if(v<0||v>1) return;value=Math.round(v*100);}
    data[h*grid.used.size+i]=value;valid++;
  }
  // Files can be ordered by point OR by time. Stream the full file in the
  // worker but retain only the small current horizon, never split a 33 MB CSV in memory.
  for await(const part of r.body) {
    total+=part.length;if(total>48_000_000) throw new Error(`Oversized ${field} CSV`);
    const lines=(carry+Buffer.from(part).toString('latin1')).split('\n');carry=lines.pop();
    if(carry.length>1024) throw new Error(`Malformed ${field} row`);
    for(const s of lines) line(s);
  }
  if(carry) line(carry);
  if(!valid) throw new Error(`No current values in ${field}`);
  return data;
}

async function forecast(now,known) {
  let run=forecastRun(await assets(local,dateKey(now)),now);
  if(!run) run=forecastRun(await assets(local,dateKey(now-24*HOUR)),now);
  if(!run) throw new Error('No complete recent MeteoSwiss forecast run');
  if(known?.issuedAt===run.time && known.until>now+HOUR/2) return {unchanged:true};
  const meta=await bytes(await response(`${host}/${local}/ogd-local-forecasting_meta_point.csv`),2_000_000);
  const grid=pointGrid(meta.toString('latin1')),hours=4,start=Math.floor(now/HOUR)*HOUR,count=grid.index.length,stride=forecastFields.length;
  const packed=Buffer.alloc(count*hours*stride,missing);
  for(let batch=0;batch<stride;batch+=2) await Promise.all(forecastFields.slice(batch,batch+2).map(async (key,offset)=>{
    const values=await readParameter(run.files[key],key,grid,hours,start);
    for(let h=0;h<hours;h++) for(let i=0;i<count;i++) {
      const p=grid.index[i];if(p>=0) packed[(h*count+i)*stride+batch+offset]=values[h*grid.used.size+p];
    }
  }));
  return {version:1,issuedAt:run.time,start,hours,pointCount:grid.pointCount,usedPoints:grid.used.size,values:packed.toString('base64')};
}

function radarFile(list,prefix,now) {
  let latest=null;
  for(const [file,a] of list) {
    const m=/^(rzc|bzc)(\d{2})(\d{3})(\d{2})(\d{2})[a-z]{2}\.\d{3}\.h5$/i.exec(file);
    if(!m || m[1].toLowerCase()!==prefix || +m[4]>23 || +m[5]>59) continue;
    const time=Date.UTC(2000+Number(m[2]),0,+m[3],+m[4],+m[5]);
    if(time<=now+MINUTE && now-time<=radarMaxAge && (!latest||time>latest.time)) latest={url:a.href,time};
  }
  return latest;
}

export async function radarLayer(kind,now) {
  const rain=kind==='rain',collection=`ch.meteoschweiz.ogd-radar-${rain?'precip':'hail'}`,prefix=rain?'rzc':'bzc';
  let entry=radarFile(await assets(collection,dateKey(now)),prefix,now);
  if(!entry && now% (24*HOUR)<radarMaxAge) entry=radarFile(await assets(collection,dateKey(now-24*HOUR)),prefix,now);
  if(!entry) throw new Error(`No fresh ${prefix.toUpperCase()} scan`);
  const input=await bytes(await response(entry.url),2_000_000), {File}=await import('jsfive');
  const f=new File(input.buffer.slice(input.byteOffset,input.byteOffset+input.byteLength),'radar.h5');
  const where=f.get('where').attrs,what=f.get('dataset1/data1/what').attrs,ds=f.get('dataset1/data1/data');
  const info=f.get('what').attrs,txt=s=>String(s).replaceAll('\0','');
  const observation=stamp(txt(info.date)+txt(info.time).slice(0,4));
  if(observation!==entry.time || txt(what.quantity)!==(rain?'RATE':'POH') || where.xscale!==1000 || where.yscale!==1000 ||
      where.xsize!==ds.shape[1] || where.ysize!==ds.shape[0] || where.xsize*where.ysize>600000 ||
      !txt(where.projdef).includes('+x_0=2600000') || !Number.isFinite(what.gain) || !Number.isFinite(what.offset)) throw new Error('Unexpected MeteoSwiss radar geometry or quantity');
  const [x0,y0]=lv95(where.UL_lon,where.UL_lat),step=1000,west=2440000,north=1320000,width=410,height=260;
  const u=Math.round((west-x0)/step),v=Math.round((y0-north)/step),values=ds.value;
  if(u<0||v<0||u+width>where.xsize||v+height>where.ysize) throw new Error('Radar does not cover Swiss grid');
  const packed=Buffer.alloc(width*height,missing);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const raw=values[(v+y)*where.xsize+u+x];
    if(!Number.isFinite(raw)||raw===what.nodata) continue;
    const val=raw===what.undetect?0:raw*what.gain+what.offset;
    if(val>=0 && (rain||val<=100)) packed[y*width+x]=rain?wetByte(val):Math.round(val);
  }
  return {time:entry.time,step,west,north,width,height,values:packed.toString('base64')};
}

async function radar(now) {
  const month=new Date(now).getUTCMonth()+1,season=month>=4 && month<=9;
  const [rain,hail]=await Promise.allSettled([radarLayer('rain',now),season?radarLayer('hail',now):null]);
  if(rain.status==='rejected' && (hail.status==='rejected'||!hail.value)) throw rain.reason;
  return {version:1,rain:rain.status==='fulfilled'?rain.value:null,hail:hail.status==='fulfilled'?hail.value:null,
    hailStatus:!season?'off-season':hail.status==='fulfilled'?'available':'unavailable',rainStatus:rain.status==='fulfilled'?'available':'unavailable'};
}

if(parentPort && workerData?.weatherJob) {
  try {parentPort.postMessage({data:await (workerData.weatherJob==='forecast'?forecast(workerData.now,workerData.known):radar(workerData.now))});}
  catch(error) {parentPort.postMessage({error:error.message});}
}
