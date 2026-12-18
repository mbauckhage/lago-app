import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sceneDay,solarAt,sunHeight } from '../src/crew-race/sun.js';
import { normal,surfacePoint,radius } from '../src/crew-race/geodesy.js';
import { upperClouds } from '../src/crew-race/upper-clouds.js';
import { PerspectiveCamera,Scene,Vector3 } from 'three';
import { cloudBase,cloudField,cloudVisibility,fogLayer,fogImmersion } from '../src/crew-race/cloud-field.js';
import { conditions,forecastFields,HOUR,MINUTE,lv95,meteoGrid,missing,radarAt,upperGrid,upperHeightAt,wetByte } from '../shared/race-weather.js';
import { liveWeather,unpackWeather } from '../src/crew-race/live-weather.js';
import { pointGrid,fogTops,upperLayerHeight } from '../server/race-weather-source.js';
import { weatherService } from '../server/race-weather.js';

const now=Date.UTC(2026,6,9,12,30),g=meteoGrid;
function forecast(time=now,code=1) {
  const bytes=new Uint8Array(g.width*g.height*4*forecastFields.length);
  for(let i=0;i<bytes.length;i+=6) bytes.set([code,60,20,10,wetByte(2),116],i);
  return {version:1,start:Math.floor(time/HOUR)*HOUR,issuedAt:Math.floor(time/HOUR)*HOUR,hours:4,bytes};
}
function layer(lon,lat,value,time=now) {
  const [e,n]=lv95(lon,lat);
  return {time,west:e-500,north:n+500,width:1,height:1,step:1000,bytes:Uint8Array.of(value)};
}

test('only cloud appearance spills past the last forecast cell and it clears with its source',()=>{
  const field=cloudField(),j=34,lat=g.south+j*g.dy,lon=g.west+(g.width-1)*g.dx;
  field.write(g.width-1,j,{low:.8,mid:.4,high:.2},false);field.finish();
  const edge=field.sample(lon,lat),near=field.sample(lon+.07,lat),far=field.sample(lon+.30,lat);
  assert.ok(edge[3]>.999 && near[3]<edge[3] && near[3]>far[3] && far[3]>0);
  assert.ok(Math.abs(near[0]-.8)<.01);assert.equal(field.sample(lon+.42,lat)[3],0);
  assert.equal(conditions(forecast(),null,lon+.07,lat,now),null);
  field.clear();field.write(g.width-1,j,null,true);field.finish();
  assert.deepEqual(field.sample(lon+.07,lat).slice(0,3),[0,0,0]);
});

test('valley fog stays below raised cloud decks; map-scale visibility is smooth and reversible',()=>{
  for(const ground of [.5,2.4,4.2]) {
    const [fog,low,mid]=[fogLayer({fog:1},ground,1).top,cloudBase(1,ground,9,47),cloudBase(2,ground,9,47)];
    assert.ok(fog-ground<.2 && low-ground>.68 && mid>low+.5);
  }
  const ramp=Array.from({length:351},(_,i)=>cloudVisibility(i));
  assert.equal(ramp[30],1);assert.equal(ramp[240],0);
  assert.ok(ramp.slice(1).every((v,i)=>v<=ramp[i] && ramp[i]-v<.01));
});

test('high-cloud height uses cloudy pressure levels and never bridges a clear gap in a profile',()=>{
  const hourly={};
  for(const [p,h,c] of [[400,7100,85],[300,9000,100],[250,10200,0],[200,11800,94]]) {
    hourly[`geopotential_height_${p}hPa`]=[h,h];hourly[`cloud_cover_${p}hPa`]=[c,null];
  }
  assert.equal(upperLayerHeight(hourly,0),81);assert.equal(upperLayerHeight(hourly,1),missing);
  const {bytes,...meta}=forecast(),g=upperGrid,n=g.width*g.height;
  const heights=new Uint8Array(4*n).fill(missing);
  heights[0]=80;heights[1]=100;heights[n]=100;heights[n+1]=120;
  const f=unpackWeather('forecast',{...meta,values:Buffer.from(bytes).toString('base64'),upperHeights:Buffer.from(heights).toString('base64')});
  assert.ok(Math.abs(upperHeightAt(f,g.west+g.dx/2,g.south,f.start+HOUR/2)-10000)<1);
  assert.equal(upperHeightAt(f,g.west,g.south+g.dy,f.start),null);
  assert.equal(upperHeightAt(f,g.west,g.south,f.start+7*HOUR),null);
});

test('upper banks occupy their forecast altitude and only immerse the camera inside a bank',()=>{
  for(const small of [true,false]) {
    const scene=new Scene(),camera=new PerspectiveCamera();let cover=1,height=7700;
    const layer=upperClouds(scene,small,{value:new Vector3(0,1,0)},()=>[0,0,cover,1],()=>1,()=>height);
    camera.position.set(...surfacePoint(8.82,47.23,7.7));layer.update(camera,7.7,1,now,1);
    const mesh=scene.children[0],geom=mesh.geometry,origin=geom.attributes.origin,limit=small?49:162;
    assert.ok(mesh.visible && geom.instanceCount>0 && geom.instanceCount<=limit);
    let best=Infinity,centre=new Vector3(),p=new Vector3();
    for(let i=0;i<geom.instanceCount;i++) {
      p.fromBufferAttribute(origin,i);
      assert.ok(Math.abs(Math.hypot(p.x,p.y+radius,p.z)-radius-7.7)<.13);
      const d=camera.position.distanceTo(p);if(d<best){best=d;centre.copy(p);}
    }
    camera.position.copy(centre);assert.ok(layer.update(camera,7.7,1,now,1)>.25);
    height=11200;assert.equal(layer.update(camera,7.7,1,now,2),0);
    cover=0;layer.update(camera,7.7,1,now,3);assert.equal(mesh.visible,false);
    cover=1;height=null;layer.update(camera,7.7,1,now,4);
    p.fromBufferAttribute(origin,0);assert.ok(Math.abs(Math.hypot(p.x,p.y+radius,p.z)-radius-9)<.13);
    layer.update(camera,7.7,0,now,4);assert.equal(mesh.visible,false);
  }
});

test('one lighting revolution closes on present Swiss time, including on a DST date and after retiming',()=>{
  const clock=sceneDay(),t=Date.UTC(2026,2,28,12,20),start=clock.sample(t);
  clock.begin();clock.advance(15,60);
  assert.equal(clock.sample(t).time,'19:20');
  clock.advance(10,30);
  assert.equal(clock.sample(t).time,'01:20');
  clock.hold(t);assert.equal(clock.sample(t+HOUR).time,'01:20');
  clock.begin();clock.advance(60,60);
  const end=clock.sample(t);
  assert.equal(end.time,start.time);
  assert.ok(Math.hypot(...end.direction.map((v,i)=>v-start.direction[i]))<1e-9);
  clock.live();assert.equal(clock.sample(t+HOUR).time,'14:20');
});

test('solar illumination follows the season and opposite hemispheres, rather than the camera bearing',()=>{
  const up=normal(8.82,47.23),day=solarAt(Date.UTC(2026,5,21,11,30)),winter=solarAt(Date.UTC(2026,11,21,11,30));
  assert.ok(sunHeight(day,up).sine>.88);
  assert.ok(sunHeight(winter,up).sine<.38);
  assert.equal(sunHeight(day,up.map(v=>-v)).night,1);
  assert.equal(sunHeight(solarAt(Date.UTC(2026,5,21,11,30),.5),up).night,1);
});

test('real forecast rows stay local, and live radar no-echo is different from missing coverage',()=>{
  const f=forecast(),lat=46.91;
  for(let h=0;h<4;h++) for(let y=0;y<g.height;y++) for(let x=0;x<g.width;x++){
    const k=((h*g.height+y)*g.width+x)*6;
    f.bytes[k]=x<65?19:17;f.bytes[k+1]=x<65?98:12;
  }
  const west=conditions(f,null,7.2,lat,now),east=conditions(f,null,9.3,lat,now);
  assert.equal(west.label,'Schnee');assert.equal(east.label,'Regen');assert.ok(west.low>east.low+.8);
  const radar={rain:layer(7.2,lat,0)};
  assert.equal(conditions(f,radar,7.2,lat,now).snow,0);
  radar.rain.bytes[0]=missing;assert.equal(conditions(f,radar,7.2,lat,now).label,'Schnee');
  assert.equal(radarAt(layer(7.2,lat,80),7.3,lat,now),null);
  assert.equal(conditions(f,radar,7.2,lat,now+7*HOUR),null);
});

test('hail requires a fresh colocated POH signal; downpours and thunderstorms cannot create it',()=>{
  const f=forecast(now,24),x=8.815,y=47.226,radar={rain:layer(x,y,wetByte(78)),hail:layer(x,y,79)};
  assert.equal(conditions(f,radar,x,y,now).hail,0);
  radar.hail.bytes[0]=92;
  assert.equal(conditions(f,radar,x,y,now).label,'Hagelsignal');
  assert.ok(conditions(f,radar,x,y,now).hail>.4);
  assert.equal(conditions(f,radar,x+.15,y,now).hail,0);
  radar.hail.time-=22*MINUTE;assert.equal(conditions(f,radar,x,y,now).hail,0);
  for(const [code,label] of [[28,'Nebel'],[27,'Hochnebel'],[18,'Schneeregen']]) {
    const ff=forecast(now,code);
    if(code!==18) for(let i=4;i<ff.bytes.length;i+=6) ff.bytes[i]=0;
    assert.equal(conditions(ff,null,x,y,now).label,label);
  }
});

test('forecast raster keeps separate point types and does not extrapolate across an entire country',()=>{
  const csv='point_id;point_type_id;point_coordinates_wgs84_lon;point_coordinates_wgs84_lat;point_height_masl\n7;1;8.08;46.85;510\n7;2;8.56;47.39;630';
  const {used,index}=pointGrid(csv);
  assert.equal(used.size,2);
  const cell=(x,y)=>index[Math.round((y-g.south)/g.dy)*g.width+Math.round((x-g.west)/g.dx)];
  assert.equal(cell(8.08,46.85),used.get(71));assert.equal(cell(8.56,47.39),used.get(72));assert.equal(cell(6.14,46.20),-1);
});

test('only locally bracketed forecast fog gets a height, including evidence from off-grid slopes',()=>{
  const lon=g.west+70*g.dx,lat=g.south+50*g.dy;
  const header='point_id;point_type_id;point_coordinates_wgs84_lon;point_coordinates_wgs84_lat;point_height_masl';
  const grid=pointGrid([header,...[[0,410],[.012,490],[.018,710],[.024,760],[.25,520]].map(([dx,h],i)=>`${i};1;${lon+dx};${lat};${h}`)].join('\n'));
  const n=grid.used.size,code=new Uint8Array(4*n),low=new Uint8Array(4*n);
  for(let t=0;t<4;t++) for(let i=0;i<5;i++) {
    const k=t*n+grid.used.get(i*10+1);code[k]=i===2||i===3?1:28;low[k]=code[k]===1?10:98;
    if(t===1 && i===2) low[k]=missing; // Only one clear report remains.
    if(t===2) {code[k]=i%2?1:28;low[k]=code[k]===1?10:98;} // interleaved heights
    if(t===3 && i===0) code[k]=27; // low stratus is not evidence of fog at station height
  }
  const tops=fogTops(grid,code,low,4),cell=50*g.width+70,count=g.width*g.height;
  assert.equal(tops[cell]*25,600);
  for(let h=1;h<4;h++) assert.equal(tops[h*count+cell],missing);
  assert.equal(tops[cell+6],missing,'do not borrow a distant valley profile');
  const {bytes,...meta}=forecast(now,28),payload={...meta,values:Buffer.from(bytes).toString('base64'),fogTops:tops.toString('base64')};
  const f=unpackWeather('forecast',payload);
  assert.equal(conditions(f,null,lon,lat,f.start).fogTop,600);
  assert.equal(conditions(f,null,lon,lat,f.start+HOUR).fogTop,null);
  assert.equal(conditions(f,null,lon,lat,f.start+7*HOUR),null);
  f.bytes[cell*6]=1;assert.equal(conditions(f,null,lon,lat,f.start).fogTop,null);
});

test('a bounded fog bank clears the camera and hills at the same top; high stratus also clears below',()=>{
  const s={fog:1,fogTop:800},scale=1.45,a=fogLayer(s,.45*scale,scale),hill=fogLayer(s,1*scale,scale);
  assert.equal(a.top,hill.top);
  assert.equal(fogImmersion(a,.65*scale),1);assert.equal(fogImmersion(a,.81*scale),0);
  assert.equal(fogImmersion(hill,1.05*scale),0);
  const stratus=fogLayer({stratus:true,fogTop:800},.4,1);
  assert.equal(fogImmersion(stratus,.45),0);assert.ok(fogImmersion(stratus,.72)>.8);
  assert.equal(fogImmersion(stratus,.82),0);
  const clouds=cloudField();clouds.write(60,40,{fog:1,low:1,mid:.5},true);clouds.finish();
  const [low,mid]=clouds.sample(g.west+60*g.dx,g.south+40*g.dy);
  assert.equal(low,0);assert.ok(mid>.49);
});

test('server coalesces readers, rechecks new runs and refuses expired last-good weather',async()=>{
  let t=now,calls=0,broken=false;
  const service=weatherService({clock:()=>t,warn:()=>{},load:async()=>{
    calls++;if(broken) throw Error('upstream unavailable');
    return {version:1,issuedAt:t,start:t,hours:4,values:'fixture'};
  }});
  await Promise.all([service.get('forecast'),service.get('forecast')]);
  assert.equal(calls,1);
  t+=13*MINUTE;await service.get('forecast');assert.equal(calls,2);
  t+=13*MINUTE;broken=true;assert.equal((await service.get('forecast')).status,'cached');
  t+=7*HOUR;await assert.rejects(service.get('forecast'));
});

test('one interrupted radar product does not erase its still-fresh scan or keep expired hail alive',async()=>{
  let t=now,available=true;
  const service=weatherService({clock:()=>t,warn:()=>{},load:async()=>({
    version:1,rain:{time:t},rainStatus:'available',hail:available?{time:t}:null,hailStatus:available?'available':'unavailable'
  })});
  const {gunzipSync}=await import('node:zlib');
  await service.get('radar');available=false;t+=5*MINUTE;
  const partial=await service.get('radar'),data=JSON.parse(gunzipSync(partial.body));
  assert.equal(partial.status,'partial');assert.equal(data.rain.time,t);assert.equal(data.hail.time,now);
  t+=16*MINUTE;assert.equal(JSON.parse(gunzipSync((await service.get('radar')).body)).hail,null);
});

test('an open atlas receives new conditions automatically; a sleeping or disposed one does not poll',async()=>{
  let t=now,seq=0,calls=0;const timers=new Map();
  const setTimer=(fn,ms)=>{const id=++seq;timers.set(id,{fn,at:t+ms});return id;};
  async function advance(ms) {
    t+=ms;
    for(let i=0;i<12;i++) {const due=[...timers].find(([,v])=>v.at<=t);if(!due) return;timers.delete(due[0]);await due[1].fn();}
    assert.fail('refresh loop');
  }
  const feed=liveWeather(()=>{},{now:()=>t,setTimer,clearTimer:id=>timers.delete(id),fetcher:async path=>{
    if(path.endsWith('radar')) return Response.json({version:1,rain:null,hail:null,hailStatus:'off-season'});
    const {bytes,...f}=forecast(t,++calls===1?17:19);
    return Response.json({...f,values:Buffer.from(bytes).toString('base64')});
  }});
  feed.setActive(true);await advance(0);assert.equal(feed.sample(8.8,47.2).label,'Regen');
  await advance(13*MINUTE);assert.equal(feed.sample(8.8,47.2).label,'Schnee');assert.equal(calls,2);
  feed.setActive(false);await advance(8*HOUR);assert.equal(calls,2);assert.equal(feed.sample(8.8,47.2),null);
  feed.setActive(true);await advance(0);assert.equal(calls,3);
  feed.dispose();await advance(24*HOUR);assert.equal(calls,3);
});
