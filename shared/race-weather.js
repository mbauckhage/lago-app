// Geographic forecast cells are south-to-north; radar pixels are LV95, north-to-south.
export const meteoGrid = { west:5.84, south:45.68, dx:.04, dy:.03, width:122, height:76 };
export const HOUR = 3600000, MINUTE = 60000, missing = 255;
export const forecastFields = ['jww003i0','nprolohs','npromths','nprohihs','rre150h0','tre200h0'];
export const fogHeightStep = 25; // metres above sea level per byte; 255 = no bracket
export const upperGrid = {west:5.84,south:45.68,dx:.81,dy:.57,width:7,height:5};
export const upperHeightStep = 100; // representative layer height in metres MSL
export const radarMaxAge = 20*MINUTE, forecastMaxAge = 6*HOUR;
export const wetByte = mm => Math.min(254,Math.round(20*Math.sqrt(Math.max(0,mm))));
export const wetRate = byte => byte===missing?null:(byte/20)**2;

// swisstopo's WGS84 → LV95 approximation; accuracy is well within a 1 km radar pixel.
export function lv95(lon,lat) {
  const p=(lat*3600-169028.66)/10000,l=(lon*3600-26782.5)/10000;
  return [2600072.37+211455.93*l-10938.51*l*p-.36*l*p*p-44.54*l**3,
    1200147.07+308807.95*p+3745.25*l*l+76.63*p*p-194.56*l*l*p+119.79*p**3];
}

export function radarAt(layer,lon,lat,now) {
  if(!layer || now-layer.time>radarMaxAge || layer.time-now>2*MINUTE) return null;
  const [east,north]=lv95(lon,lat);
  const x=Math.floor((east-layer.west)/layer.step),y=Math.floor((layer.north-north)/layer.step);
  if(x<0||y<0||x>=layer.width||y>=layer.height) return null;
  const b=layer.bytes[y*layer.width+x];
  return b===missing?null:b;
}

const snow=new Set([8,11,16,19,22,30,34,37,39,42]);
const mixed=new Set([7,10,15,18,21,31]);
const liquid=new Set([6,9,14,17,20,29,32,33,38]);
const thunder=new Set([12,13,23,24,25,36,37,38,39,40,41,42]);
const clip=(v,a,b)=>Math.max(a,Math.min(b,v));

export function upperHeightAt(data,lon,lat,now) {
  if(!data?.upperHeights || now-data.issuedAt>forecastMaxAge || now<data.start || now>data.start+(data.hours-1)*HOUR) return null;
  const g=upperGrid,u=(lon-g.west)/g.dx,v=(lat-g.south)/g.dy;
  if(u<0||v<0||u>g.width-1||v>g.height-1) return null;
  const x=Math.min(g.width-2,Math.floor(u)),y=Math.min(g.height-2,Math.floor(v)),hour=(now-data.start)/HOUR;
  let sum=0,weight=0;
  for(let t=Math.floor(hour);t<=Math.ceil(hour);t++) for(let j=0;j<2;j++) for(let i=0;i<2;i++) {
    const z=data.upperHeights[(t*g.height+y+j)*g.width+x+i];
    if(z===missing) continue;
    const w=(1-Math.abs(hour-t))*(1-Math.abs(u-x-i))*(1-Math.abs(v-y-j));
    weight+=w;sum+=z*upperHeightStep*w;
  }
  return weight>=.5?sum/weight:null;
}

export function forecastAt(data,lon,lat,now) {
  if(!data || now-data.issuedAt>forecastMaxAge || now<data.start || now>data.start+(data.hours-1)*HOUR) return null;
  const g=meteoGrid,u=(lon-g.west)/g.dx,v=(lat-g.south)/g.dy;
  if(u<0||v<0||u>g.width-1||v>g.height-1) return null;
  const count=g.width*g.height,stride=forecastFields.length,cell=Math.round(v)*g.width+Math.round(u);
  const hour=(now-data.start)/HOUR,end=Math.ceil(hour),base=(end*count+cell)*stride;
  const code=data.bytes[base];
  if(code===missing) return null;
  const x=Math.min(g.width-2,Math.floor(u)),y=Math.min(g.height-2,Math.floor(v)),fx=u-x,fy=v-y;
  // Cloud amounts are instantaneous. Precipitation and symbols belong to the
  // interval ending at the timestamp; never interpolate categorical codes.
  function cloud(channel) {
    let sum=0,weight=0;
    for(let t=Math.floor(hour);t<=end;t++) for(let j=0;j<2;j++) for(let i=0;i<2;i++) {
      const value=data.bytes[(t*count+(y+j)*g.width+x+i)*stride+channel];
      if(value===missing) continue;
      const w=(1-Math.abs(hour-t))*(i?fx:1-fx)*(j?fy:1-fy);
      sum+=w*value;weight+=w;
    }
    return weight?sum/weight/100:null;
  }
  const temp=data.bytes[base+5],top=data.fogTops?.[end*count+cell]??missing;
  return {code,low:cloud(1),mid:cloud(2),high:cloud(3),amount:wetRate(data.bytes[base+4]),
    fogTop:(code===27||code===28)&&top!==missing?top*fogHeightStep:null,temp:temp===missing?null:(temp-110)/2};
}

export function conditions(forecast,radar,lon,lat,now) {
  const f=forecastAt(forecast,lon,lat,now),rate=radarAt(radar?.rain,lon,lat,now),poh=radarAt(radar?.hail,lon,lat,now);
  if(!f && rate===null && poh===null) return null;
  const code=f?.code,amount=rate===null?(f?.amount??null):wetRate(rate);
  const hail=poh!==null&&poh>=80 ? .4+.6*(poh-80)/20 : 0;
  let ice=0,phaseKnown=true;
  if(snow.has(code)) ice=1;
  else if(mixed.has(code)) ice=.5;
  else if(!liquid.has(code)) {
    if(f?.temp!=null) ice=clip((1.5-f.temp)/1.5,0,1);
    else phaseKnown=false;
  }
  const fog=code===28?1:0,stratus=code===27;
  const intensity=Math.min(1,Math.sqrt((amount??0)/5));
  const rain=phaseKnown?intensity*(1-ice):0,flakes=phaseKnown?intensity*ice:0;
  const low=f?.low??null,mid=f?.mid??null,high=f?.high??null;
  const cover=f && [low,mid,high].some(v=>v!==null)?1-(1-(low??0))*(1-(mid??0))*(1-(high??0)):null;
  const label=hail?'Hagelsignal':amount>0?(!phaseKnown?'Niederschlag':ice>.75?'Schnee':ice>.20?'Schneeregen':'Regen'):
    fog?'Nebel':stratus?'Hochnebel':thunder.has(code)?'Gewitterneigung':cover===null?'Radardaten':cover>.8?'Bedeckt':cover>.35?'Bewölkt':cover>.10?'Leicht bewölkt':'Klar';
  return {low,mid,high,cover,fog,stratus,fogTop:f?.fogTop??null,thunder:thunder.has(code),rain,snow:flakes,hail,poh,amount,intensity,
    temperature:f?.temp??null,label,forecast:Boolean(f),radar:rate!==null};
}
