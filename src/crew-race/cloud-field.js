import { meteoGrid } from '../../shared/race-weather.js';
import { clamp,ease,mix } from './geodesy.js';

const g=meteoGrid,pad=11,fringeKm=30;
export const cloudGrid={...g,west:g.west-pad*g.dx,south:g.south-pad*g.dy,width:g.width+2*pad,height:g.height+2*pad};
export const cloudVisibility=range=>1-ease(clamp((range-80)/160,0,1));
// Heights are in scene km. Only the estimated top has a meteorological datum;
// the underside of elevated stratus is illustrative.
export function fogLayer(sample,ground,scale) {
  if(!(sample?.fog||sample?.stratus)) return null;
  const top=sample.fogTop!=null?sample.fogTop*.001*scale:ground+(sample.stratus ? .48 : .12)*scale;
  return {top,base:sample.stratus?Math.max(ground,top-.18*scale):ground,ground,scale,stratus:sample.stratus};
}
export function fogImmersion(layer,height) {
  if(!layer || layer.top<=layer.ground || height>=layer.top) return 0;
  const edge=Math.min(.09*layer.scale,(layer.top-layer.base)/2);
  return ease(clamp((layer.top-height)/edge,0,1))*(layer.stratus?ease(clamp((height-layer.base)/edge,0,1)):1);
}
export function cloudBase(level,ground,lon,lat) {
  const swell=.12*Math.sin(lon*8+lat*3)+.09*Math.cos(lat*11-lon*2);
  return (level===1?Math.max(1.85+ground*.15,ground+.91):Math.max(4.65+ground*.08,ground+1.55))+swell;
}

// Extend only the visual cloud amounts. Neither radar nor the forecast sampler
// sees these inferred pixels. The alpha channel blends into the background sky.
export function cloudField() {
  const {width:w,height:h}=cloudGrid,n=w*h,bytes=new Uint8Array(n*4),dist=new Float32Array(n).fill(Infinity),source=new Int32Array(n);
  const east=g.dx*76,north=g.dy*111.2,diagonal=Math.hypot(east,north);
  function write(i,j,s,swiss) {
    const k=(j+pad)*w+i+pad;
    if(!swiss && s?.low==null && s?.mid==null && s?.high==null) return;
    // Fog/stratus has its own layer. Do not duplicate it as a high bank above the top.
    bytes[k*4]=s?.fog||s?.stratus?0:Math.round(255*(s?.low??0));bytes[k*4+1]=Math.round(255*(s?.mid??0));bytes[k*4+2]=Math.round(255*(s?.high??0));
    bytes[k*4+3]=255;dist[k]=0;source[k]=k;
  }
  function extend(k,j,cost) {
    const d=dist[j]+cost;
    if(d<dist[k] && d<fringeKm) {dist[k]=d;source[k]=source[j];}
  }
  function finish() {
    for(let k=0;k<n;k++) {
      if(!dist[k]) continue;
      const x=k%w;
      if(x) extend(k,k-1,east);
      if(k>=w) {extend(k,k-w,north);if(x) extend(k,k-w-1,diagonal);if(x+1<w) extend(k,k-w+1,diagonal);}
    }
    for(let k=n-1;k>=0;k--) {
      if(!dist[k]) continue;
      const x=k%w;
      if(x+1<w) extend(k,k+1,east);
      if(k<n-w) {extend(k,k+w,north);if(x) extend(k,k+w-1,diagonal);if(x+1<w) extend(k,k+w+1,diagonal);}
      if(dist[k]<fringeKm) {
        const a=source[k]*4,b=k*4;
        bytes[b]=bytes[a];bytes[b+1]=bytes[a+1];bytes[b+2]=bytes[a+2];
        bytes[b+3]=Math.round(255*(1-ease(dist[k]/fringeKm)));
      }
    }
  }
  const empty=[0,0,0,0];
  function sample(lon,lat) {
    const u=(lon-cloudGrid.west)/g.dx,v=(lat-cloudGrid.south)/g.dy;
    if(u<0||v<0||u>=w-1||v>=h-1) return empty;
    const x=Math.floor(u),y=Math.floor(v),fx=u-x,fy=v-y,k=(y*w+x)*4;
    return empty.map((_,c)=>mix(mix(bytes[k+c],bytes[k+4+c],fx),mix(bytes[k+w*4+c],bytes[k+(w+1)*4+c],fx),fy)/255);
  }
  return {bytes,write,finish,sample,clear(){bytes.fill(0);dist.fill(Infinity);}};
}
