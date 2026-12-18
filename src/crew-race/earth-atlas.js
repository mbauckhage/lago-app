import * as T from 'three';
import meta from './assets/atlas.json';
import worldField from './assets/world-field.png';
import alpineField from './assets/alpine-field.png';
import worldChart from './assets/world-chart.png';
import alpineChart from './assets/alpine-chart.png';
import startChart from './assets/start-chart.png';
import borders from './assets/countries.png';
import localBorders from './assets/alpine-countries.png';
import vapour from './assets/clouds.webp';
import worldShade from './assets/world-shade.webp';
import alpineShade from './assets/alpine-shade.webp';
import townField from './assets/rapperswil/terrain.webp';
import {survey,townTerrainWeight} from './rapperswil-data.js';
import { clamp, ease, lonLat, mix, radius, wrap } from './geodesy.js';

const sources={worldField,alpineField,worldChart,alpineChart,startChart,borders,localBorders,vapour,worldShade,alpineShade,townField};
const mobile=import.meta.glob('./assets/mobile/*',{query:'?url',import:'default',eager:true});
const mobilePlates={worldField:'world-field.webp',alpineField:'alpine-field.webp',worldChart:'world-chart.png',
  alpineChart:'alpine-chart.png',worldShade:'world-shade.webp',alpineShade:'alpine-shade.webp',vapour:'clouds.webp'};
export const worldBounds=[-180,-90,180,90];
export const reliefScale=.00145;
export { meta };

export async function loadAtlas(signal) {
  const compact=matchMedia('(max-width: 700px), (pointer: coarse)').matches||Boolean(navigator.connection?.saveData);
  const entries=await Promise.all(Object.entries(sources).map(async ([name,url])=>{
    const img=new Image();
    img.src=compact && mobilePlates[name]?mobile[`./assets/mobile/${mobilePlates[name]}`]:url;
    await img.decode();signal.throwIfAborted();
    return [name,img];
  }));
  return {...Object.fromEntries(entries),compact};
}

export function raster(image) {
  const c=document.createElement('canvas');
  c.width=image.width;c.height=image.height;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);
  return {bytes:ctx.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height};
}

export function imageTexture(image,colour=false) {
  const t=new T.Texture(image);
  t.colorSpace=colour?T.SRGBColorSpace:T.NoColorSpace;
  t.needsUpdate=true;
  return t;
}

function layer(image,[west,south,east,north],scale=reliefScale,offset=0) {
  const {bytes,w,h}=raster(image), dx=(w-1)/(east-west),dy=(h-1)/(north-south);
  const alt=i=>(bytes[i]*256+bytes[i+1])*scale+offset;
  function height(lon,lat) {
    const u=clamp((lon-west)*dx,0,w-1),v=clamp((north-lat)*dy,0,h-1);
    const i=Math.min(w-2,Math.floor(u)),j=Math.min(h-2,Math.floor(v)),k=(j*w+i)*4;
    return mix(mix(alt(k),alt(k+4),u-i),mix(alt(k+w*4),alt(k+w*4+4),u-i),v-j);
  }
  function land(lon,lat) {
    return bytes[(clamp(Math.round((north-lat)*dy),0,h-1)*w+clamp(Math.round((lon-west)*dx),0,w-1))*4+2];
  }
  return {height,land};
}

export function terrainField(images,detail) {
  const earth=layer(images.worldField,worldBounds), alps=layer(images.alpineField,meta.alps);
  const town=layer(images.townField,survey.terrain.bounds,.0001,survey.terrain.datum*.001);
  const countries=raster(images.borders),localCountries=raster(images.localBorders);
  const [w,s,e,n]=meta.alps;
  function blend(lon,lat) {
    return ease(clamp(Math.min((lon-w)/(e-w),(e-lon)/(e-w),(lat-s)/(n-s),(n-lat)/(n-s))/.035,0,1));
  }
  function height(lon,lat) {
    const local=townTerrainWeight(lon,lat);
    if(local>0) return local===1?town.height(lon,lat):mix(alps.height(lon,lat),town.height(lon,lat),local);
    const k=blend(lon,lat);
    if (k===1) return alps.height(lon,lat);
    const low=detail.elevation(lon,lat,earth.height(lon,lat));
    return k?mix(low,alps.height(lon,lat),k):low;
  }
  function at(x,z) {
    // Intersect a local vertical with the same displaced sphere the GPU renders.
    let h=height(...lonLat(x,z));
    h=height(...lonLat(x,z,radius+h));
    return (2*radius*h+h*h-x*x-z*z)/(Math.sqrt(Math.max(0,(radius+h)**2-x*x-z*z))+radius);
  }
  function cover(lon,lat) {
    if(townTerrainWeight(lon,lat)>0) {
      const ink=town.land(lon,lat);if(ink>=2) return ink>20?6:ink-2;
    }
    return (blend(lon,lat)>.5?alps:earth).land(lon,lat);
  }
  function country(lon,lat) {
    if(lon>=w && lon<e && lat>s && lat<=n) {
      const i=Math.floor((lon-w)/(e-w)*localCountries.w),j=Math.floor((n-lat)/(n-s)*localCountries.h);
      return meta.countries[localCountries.bytes[(j*localCountries.w+i)*4]];
    }
    const i=Math.floor(wrap(lon+180,360)*countries.w/360);
    const j=clamp(Math.floor((90-lat)*countries.h/180),0,countries.h-1);
    return meta.countries[countries.bytes[(j*countries.w+i)*4]];
  }
  return {at,height,cover,country,coordinates:lonLat,surveyRoof:(lon,lat)=>townTerrainWeight(lon,lat)>0 && town.land(lon,lat)>20};
}
