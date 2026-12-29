import { clamp,ease,normal,radians,wrap } from './geodesy.js';

import { racePreview } from './standings.js';

const dayMs=86400000;
const swissClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Zurich',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

// Low-order solar ephemeris: equatorial right ascension minus Greenwich sidereal
// time gives the subsolar longitude. One visual day is one additional Earth turn.
export function solarAt(now,phase=0) {
  const d=now/dayMs-10957.5, m=(357.528+.9856003*d)*radians;
  const lambda=(280.460+.9856474*d+1.915*Math.sin(m)+.020*Math.sin(2*m))*radians;
  const e=(23.439-.0000004*d)*radians;
  const ra=Math.atan2(Math.cos(e)*Math.sin(lambda),Math.cos(lambda))/radians;
  const lat=Math.asin(Math.sin(e)*Math.sin(lambda))/radians;
  const lon=wrap(ra-280.46061837-360.98564736629*d-360*phase+180,360)-180;
  return normal(lon,lat);
}

export function sunHeight(direction,up) {
  const sine=clamp(direction[0]*up[0]+direction[1]*up[1]+direction[2]*up[2],-1,1);
  return {sine,lit:ease(clamp((sine+.052)/.19,0,1)),night:1-ease(clamp((sine+.12)/.16,0,1))};
}

export function sceneDay(preview = racePreview()) {
  // February in Zurich is UTC+1. Keep the real season and live weather clock.
  const fixed = preview ? Date.UTC(Number(new Intl.DateTimeFormat('en', {
    timeZone:'Europe/Zurich', year:'numeric'
  }).format(Date.now())), 0, preview.ordinal, preview.utcHour) : null;
  let mode='now',phase=0,frozen=null,lastMinute=-1,localMinutes=0;
  function sample(now) {
    if(mode==='held') return frozen;
    now = fixed ?? now;
    const minute=Math.floor(now/60000);
    if(minute!==lastMinute) {
      const [h,m]=swissClock.format(now).split(':').map(Number);
      localMinutes=h*60+m;lastMinute=minute;
    }
    // Turn the Zurich clock face, not tomorrow's timezone offset (also closed on DST days).
    const m=Math.floor(wrap(localMinutes+(now%60000)/60000+phase*1440,1440));
    const time=`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
    return {direction:solarAt(now,phase),phase,mode,time};
  }
  return {sample,begin(){phase=0;mode='tour';frozen=null;},live(){phase=0;mode='now';frozen=null;},
    hold(now){if(mode==='tour') {frozen={...sample(now),mode:'held'};mode='held';}},
    advance(elapsed,remaining){if(mode==='tour' && remaining>0) phase+= (1-phase)*clamp(elapsed/remaining,0,1);}
  };
}
