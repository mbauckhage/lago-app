import { MINUTE,meteoGrid,upperGrid,upperHeightAt,forecastFields,radarMaxAge,HOUR,conditions } from '../../shared/race-weather.js';

function decode(text,size) {
  if(typeof text!=='string'||text.length!==Math.ceil(size/3)*4) throw new Error('Ungültige Wetterfeldgrösse');
  const raw=atob(text),bytes=new Uint8Array(size);
  if(raw.length!==size) throw new Error('Unvollständiges Wetterfeld');
  for(let i=0;i<size;i++) bytes[i]=raw.charCodeAt(i);
  return bytes;
}
export function unpackWeather(kind,data) {
  if(data?.version!==1) throw new Error('Unbekanntes Wetterformat');
  if(kind==='forecast') {
    if(!Number.isFinite(data.issuedAt)||!Number.isFinite(data.start)||!Number.isInteger(data.hours)||data.hours<2||data.hours>8)
      throw new Error('Ungültiger Prognosezeitraum');
    const {values,fogTops,upperHeights,...meta}=data,count=data.hours*meteoGrid.width*meteoGrid.height;
    return {...meta,bytes:decode(values,count*forecastFields.length),fogTops:fogTops==null?null:decode(fogTops,count),
      upperHeights:upperHeights==null?null:decode(upperHeights,data.hours*upperGrid.width*upperGrid.height)};
  }
  const unpack=l=>{
    if(!l) return null;
    if(!Number.isFinite(l.time)||l.step!==1000||!Number.isFinite(l.west)||!Number.isFinite(l.north)||
      !Number.isInteger(l.width)||!Number.isInteger(l.height)||l.width<1||l.height<1||l.width*l.height>600000) throw new Error('Ungültiges Radargitter');
    const {values,...meta}=l;
    return {...meta,bytes:decode(values,l.width*l.height)};
  };
  return {...data,rain:unpack(data.rain),hail:unpack(data.hail)};
}

export function liveWeather(invalidate,{fetcher=fetch,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
  const feeds={forecast:{period:12*MINUTE},radar:{period:5*MINUTE}};
  const paused=Symbol('weather view paused');
  const places=[['Rapperswil',8.815,47.226],['Genève',6.144,46.204],['Lugano',8.951,46.006],['Zermatt',7.75,46.02],['Scuol',10.30,46.795]];
  let regionKey='',regions=[];
  let active=false,dead=false,revision=0;
  function arm(kind) {
    const s=feeds[kind];clearTimer(s.timer);
    if(active && !dead && !s.pending) s.timer=setTimer(()=>refresh(kind),Math.max(0,(s.next??0)-now()));
  }
  async function refresh(kind) {
    const s=feeds[kind];if(dead||!active||s.pending) return;
    s.pending=true;s.controller=new AbortController();
    const timeout=setTimer(()=>s.controller.abort(),135000);
    try {
      const r=await fetcher(`/api/race/weather/${kind}`,{signal:s.controller.signal,cache:'no-store'});
      if(!r.ok) throw new Error(`HTTP ${r.status}`);
      const data=unpackWeather(kind,await r.json());
      if(dead) return;
      s.data=data;s.failed=['cached','partial'].includes(r.headers.get('X-Lago-Weather'));
      s.next=now()+(s.failed?MINUTE:s.period);
    } catch(e) {
      if(dead) return;
      if(s.controller.signal.reason===paused) {s.next=0;return;}
      s.failed=true;s.next=now()+MINUTE;
      console.warn(`Rennatlas: ${kind}-Wetterdaten nicht aktualisiert.`,e.message);
    } finally {
      clearTimer(timeout);s.pending=false;s.controller=null;
      if(!dead) {revision++;invalidate();arm(kind);}
    }
  }
  function setActive(value) {
    active=value;
    for(const [k,s] of Object.entries(feeds)) {if(!value) s.controller?.abort(paused);arm(k);}
  }
  function retry() {
    for(const [k,s] of Object.entries(feeds)) if(s.failed||!s.data) {s.next=0;arm(k);}
  }
  function sample(lon,lat,time=now()) {
    return conditions(feeds.forecast.data,feeds.radar.data,lon,lat,time);
  }
  const upperHeight=(lon,lat,time)=>upperHeightAt(feeds.forecast.data,lon,lat,time);
  function info(lon,lat,time=now()) {
    const f=feeds.forecast,r=feeds.radar,s=sample(lon,lat,time),g=meteoGrid;
    const inArea=lon>=g.west && lon<=g.west+g.dx*(g.width-1) && lat>=g.south && lat<=g.south+g.dy*(g.height-1);
    const old=f.data && (time-f.data.issuedAt>2.5*HOUR||time>f.data.start+(f.data.hours-1)*HOUR);
    const scanTime=l=>l && time-l.time<=radarMaxAge && l.time-time<=2*MINUTE?l.time:null;
    const radarTime=scanTime(r.data?.rain),hailTime=scanTime(r.data?.hail);
    const key=`${revision}/${Math.floor(time/MINUTE)}`;
    if(key!==regionKey) {
      regionKey=key;regions=places.map(([name,x,y])=>{
        const w=sample(x,y,time);return {name,lon:x,lat:y,condition:w?.label??'Keine Daten',temperature:w?.temperature??null};
      });
    }
    const label=s?.label??(!inArea?'Ausserhalb der Wetterabdeckung':(!f.data&&!f.failed || !r.data&&!r.failed)?'Wetter wird geladen …':'Keine aktuellen Wetterdaten');
    return {label,inArea,sample:s,upperHeight:s?.high>.015?upperHeight(lon,lat,time):null,regions,issuedAt:f.data?.issuedAt,radarTime,hailTime,
      hailStatus:r.data?.hailStatus==='off-season'?'off-season':hailTime?'available':'unavailable',
      stale:Boolean(f.failed||r.failed||old||r.data && (!radarTime||r.data.hailStatus!=='off-season'&&!hailTime))};
  }
  return {setActive,retry,sample,info,upperHeight,get revision(){return revision;},
    dispose(){dead=true;active=false;for(const s of Object.values(feeds)) {clearTimer(s.timer);s.controller?.abort();}}};
}
