import { Worker } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { HOUR,MINUTE,forecastMaxAge,radarMaxAge } from '../shared/race-weather.js';

function inWorker(kind,now,known) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./race-weather-source.js',import.meta.url),{workerData:{weatherJob:kind,now,known},execArgv:[]});
    const timer=setTimeout(()=>{reject(new Error('Weather source timed out'));void worker.terminate();},125000);
    worker.once('message',m=>{clearTimeout(timer);if(m.error) reject(new Error(m.error));else resolve(m.data);});
    worker.once('error',e=>{clearTimeout(timer);reject(e);});
    worker.once('exit',()=>{clearTimeout(timer);reject(new Error('Weather worker exited without data'));});
  });
}

export function weatherService({load=inWorker,clock=Date.now,warn=console.warn}={}) {
  const cache=new Map();
  const freshScan=(layer,t)=>layer && t-layer.time<=radarMaxAge && layer.time-t<=2*MINUTE;
  function usable(kind,data,now) {
    if(!data) return false;
    if(kind==='forecast') return now-data.issuedAt<=forecastMaxAge && now>=data.start && now<=data.start+(data.hours-1)*HOUR;
    return [data.rain,data.hail].some(v=>freshScan(v,now));
  }
  async function get(kind) {
    if(kind!=='forecast' && kind!=='radar') throw new Error('Unknown weather product');
    let c=cache.get(kind);if(!c) {c={next:0};cache.set(kind,c);}
    const now=clock();
    if(now>=c.next && !c.pending) {
      const known=c.data && {issuedAt:c.data.issuedAt,until:c.data.start+(c.data.hours-1)*HOUR};
      c.pending=load(kind,now,known).then(data=>{
        if(!data.unchanged) {
          const absent=kind==='radar'?['rain','hail'].filter(key=>data[key+'Status']==='unavailable'):[];
          for(const key of absent) {
            if(freshScan(c.data?.[key],clock())) data={...data,[key]:c.data[key]};
          }
          if(!usable(kind,data,clock())) throw new Error(`Expired ${kind} response`);
          c.partial=absent.length>0;
          if(c.partial) warn(`MeteoSwiss radar: ${absent.join(', ')} scan unavailable; retrying`);
          c.data=data;c.body=gzipSync(JSON.stringify(data),{level:3});
        }
        c.error=null;c.next=clock()+(c.partial?1:kind==='radar'?4:12)*MINUTE;
      }).catch(e=>{
        c.error=e;c.next=clock()+MINUTE;
        warn(`MeteoSwiss ${kind}: ${e.message}`);
      }).finally(()=>{c.pending=null;});
    }
    if(c.pending) await c.pending;
    if(!usable(kind,c.data,clock())) throw c.error??new Error('No current weather product');
    return {body:c.body,status:c.error?'cached':c.partial?'partial':'ok'};
  }
  return {get};
}

export const weatherPaths={'/race/weather/forecast':'forecast','/race/weather/radar':'radar'};

export function setupRaceWeather(app,member) {
  const service=weatherService({warn:m=>app.log.warn(m)});
  for(const [path,kind] of Object.entries(weatherPaths)) app.get('/api'+path,async(req,reply)=>{
    await member(req);
    try {
      const {body,status}=await service.get(kind);
      return reply.headers({'Content-Type':'application/json','Content-Encoding':'gzip','Cache-Control':'private, no-store','X-Lago-Weather':status}).send(body);
    } catch {return reply.code(503).send({message:'Aktuelle Wetterdaten sind vorübergehend nicht verfügbar.'});}
  });
}
