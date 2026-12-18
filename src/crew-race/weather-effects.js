import * as T from 'three';
import { meteoGrid,MINUTE } from '../../shared/race-weather.js';
import { clamp,ease,geographic,surfacePoint } from './geodesy.js';
import { cloudBase,cloudField,cloudGrid,cloudVisibility,fogImmersion,fogLayer } from './cloud-field.js';
import { townTerrainWeight } from './rapperswil-data.js';
import { reliefScale } from './earth-atlas.js';
import { terrainHeightGLSL } from './earth-surface.js';

const g=meteoGrid, span=[(g.width-1)*g.dx,(g.height-1)*g.dy];
const cellCount=g.width*g.height;
const verticalScale=(lon,lat)=>1+(reliefScale*1000-1)*(1-townTerrainWeight(lon,lat));
const cloudTexture=(bytes,grid)=>{
  const t=new T.DataTexture(bytes,grid.width,grid.height,T.RGBAFormat);
  t.minFilter=t.magFilter=T.LinearFilter;t.needsUpdate=true;return t;
};
const noiseGL=`
  float hash(vec2 p){return fract(sin(dot(mod(p,4096.),vec2(127.1,311.7)))*43758.5453);}
  float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
  float billow(vec2 p){return .52*noise(p)+.29*noise(p*2.15+11.)+.14*noise(p*4.4-9.)+.05*noise(p*9.);}`;

export function weatherEffects(scene,field,feed,small,sun) {
  const visual=cloudField(),effectBytes=new Uint8Array(cellCount*4);
  const cloud=cloudTexture(visual.bytes,cloudGrid),effect=cloudTexture(effectBytes,g);
  const U={localCloud:{value:cloud},localWet:{value:effect},wxRect:{value:new T.Vector4(g.west,g.south,...span)},
    cloudRect:{value:new T.Vector4(cloudGrid.west,cloudGrid.south,(cloudGrid.width-1)*g.dx,(cloudGrid.height-1)*g.dy)},
    cloudSun:sun,wxLight:{value:1},wxTime:{value:0},wxOpacity:{value:1}};
  const fogNodes=[],fogHeights=new Float32Array(cellCount).fill(NaN);
  const geometry=(level)=>{
    const grid=level===0?g:cloudGrid,stride=small?2:1,cols=Math.ceil((grid.width-1)/stride)+1,rows=Math.ceil((grid.height-1)/stride)+1;
    const pos=[],uv=[],indices=[];
    for(let y=0;y<rows;y++) for(let x=0;x<cols;x++) {
      const i=Math.min(grid.width-1,x*stride),j=Math.min(grid.height-1,y*stride);
      const lon=grid.west+i*g.dx,lat=grid.south+j*g.dy;
      if(level===0) fogNodes.push({i,j,lon,lat});
      pos.push(...surfacePoint(lon,lat,level===0?0:cloudBase(level,field.height(lon,lat),lon,lat)));uv.push(i/(grid.width-1),j/(grid.height-1));
      const a=y*cols+x;
      if(x+1<cols && y+1<rows) indices.push(a,a+1,a+cols,a+1,a+cols+1,a+cols);
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(indices);return geo;
  };
  const layers=[],present=[false,false,false];
  for(let level=0;level<3;level++) {
    const mat=new T.ShaderMaterial({name:level===0?'AtlasFogDeck':'AtlasCloudDeck',uniforms:level===0?{...U}:U,side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
      vertexShader:`varying vec2 chart;varying vec3 wp;void main(){chart=uv;wp=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`uniform sampler2D localCloud,localWet;uniform vec3 cloudSun;uniform float wxLight,wxTime,wxOpacity;varying vec2 chart;varying vec3 wp;${noiseGL}
        ${level===0?`uniform vec4 wxRect;${terrainHeightGLSL}`:''}
        void main(){
          vec4 sampleWx=texture2D(${level===0?'localWet':'localCloud'},chart);
          float cover=${level===0?'sampleWx.a':level===1?'sampleWx.r':'sampleWx.g'};
          if(cover<.015) discard;
          vec2 p=chart*${level===2?'vec2(32.,53.)':'vec2(53.,36.)'}+vec2(wxTime*.0014,-wxTime*.0008)+${level.toFixed(1)}*13.;
          p+=vec2(noise(p*.43),noise(p*.43+19.))*1.6;
          float n=billow(p),volume=smoothstep(.86-cover*.52,1.01-cover*.40,n);
          ${level===0?'float ripple=noise(wp.xz*2.4+vec2(wxTime*.001,0.));volume=mix(volume,volume*(.68+.32*ripple),1.-smoothstep(8.,25.,distance(cameraPosition,wp)));':''}
          float near=smoothstep(.045,.65,distance(cameraPosition,wp));
          vec2 edge=min(chart,1.-chart)*vec2(60.,38.);
          float facing=abs(dot(normalize(cameraPosition-wp),normalize(wp+vec3(0.,6371.,0.))));
          float veil=smoothstep(0.,1.,min(edge.x,edge.y))*mix(.20,1.,smoothstep(.015,.23,facing));
          float a=volume*near*veil*wxOpacity*${level===0?'cover*.84':'sampleWx.a*cover*.76'};
          ${level===0?`vec2 ll=wxRect.xy+chart*wxRect.zw;
          float clearance=length(wp+vec3(0.,6371.,0.))-6371.-dataAt(ll).x;
          a*=smoothstep(.008,.14,clearance);`:''}
          float rim=clamp(.65+1.5*(noise(p+vec2(cloudSun.x,-cloudSun.z)*.58)-n),0.,1.);
          vec3 tone=mix(vec3(.50,.59,.67),vec3(.99,.97,.91),rim*(1.-volume*.27));
          tone=mix(vec3(.09,.13,.20),tone,wxLight);gl_FragColor=vec4(tone,a);
        }`});
    const mesh=new T.Mesh(geometry(level),mat);scene.add(mesh);layers.push(mesh);
  }

  const maxCells=82, base=new Float32Array(maxCells*3), dims=new Float32Array(maxCells*4), types=new Float32Array(maxCells*4);
  const origins=new T.InstancedBufferAttribute(base,3).setUsage(T.DynamicDrawUsage);
  const volumes=new T.InstancedBufferAttribute(dims,4).setUsage(T.DynamicDrawUsage);
  const forms=new T.InstancedBufferAttribute(types,4).setUsage(T.DynamicDrawUsage);
  function sheetGeometry(source) {
    const geo=new T.InstancedBufferGeometry();geo.setIndex(source.index);
    for(const [k,a] of Object.entries(source.attributes)) geo.setAttribute(k,a);
    geo.setAttribute('origin',origins);geo.setAttribute('volume',volumes);geo.setAttribute('forms',forms);geo.instanceCount=0;return geo;
  }
  const common='attribute vec3 origin;attribute vec4 volume,forms;varying vec4 kinds;uniform float wxTime,wxLight;';
  const shaftMat=new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    vertexShader:`${common}varying vec2 q;void main(){q=uv;kinds=forms;vec3 up=normalize(origin+vec3(0.,6371.,0.));
      vec3 side=normalize(cross(up,normalize(cameraPosition-origin))+vec3(.00001,0.,0.));
      vec3 p=origin+side*position.x*volume.x+up*(position.y+.5)*volume.y;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`${noiseGL}uniform float wxLight,wxTime;varying vec4 kinds;varying vec2 q;
      void main(){float edge=sin(3.14159*q.x)*smoothstep(0.,.20,q.y)*(1.-smoothstep(.75,1.,q.y));
        float streak=billow(vec2(q.x*13.+q.y*.38,q.y*1.9+wxTime*.09));
        float wet=max(kinds.x,max(kinds.y,kinds.z));
        vec3 col=mix(vec3(.40,.51,.60),vec3(.90,.95,.97),max(kinds.y,kinds.z*.65));
        col=mix(vec3(.10,.15,.23),col,wxLight);gl_FragColor=vec4(col,edge*streak*min(.66,wet*.90));}`});
  const shafts=new T.Mesh(sheetGeometry(new T.PlaneGeometry(1,1)),shaftMat);shafts.frustumCulled=false;scene.add(shafts);
  const particleBase=new T.BufferGeometry(),seeds=[];
  let seed=739;
  const rand=()=>(seed=seed*16807%2147483647)/2147483647;
  for(let i=0;i<(small?42:78);i++) seeds.push(rand(),rand(),rand());
  particleBase.setAttribute('position',new T.Float32BufferAttribute(seeds,3));
  const dotMat=new T.ShaderMaterial({uniforms:{...U,pixels:{value:700}},transparent:true,depthWrite:false,
    vertexShader:`${common}uniform float pixels;varying float form,alpha;void main(){
      float choice=fract(position.x*73.9+position.y*31.7);
      form=choice<forms.z*.72?2.:choice<forms.z*.72+(1.-forms.z*.72)*volume.z?1.:0.;
      float speed=form>1.5?.24:form>.5?.034:.19;
      float t=fract(position.y-wxTime*speed/max(.45,volume.y));
      vec3 up=normalize(origin+vec3(0.,6371.,0.));
      vec3 p=origin+vec3((position.x-.5)*volume.x,0.,(position.z-.5)*volume.x)+up*(volume.y*t);
      if(form>.5 && form<1.5) p.xz+=.037*vec2(sin(wxTime*.6+position.z*29.),cos(wxTime*.4+position.x*15.));
      if(form>1.5 && t<.08) p+=up*(.018*abs(sin(t*85.)));
      vec4 mv=viewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(pixels*(form<.5?.018:.009)*mix(1.,.08,volume.w)/max(.1,-mv.z),1.3,form<.5?19.:10.);
      alpha=smoothstep(.0,.08,t)*(1.-smoothstep(.88,1.,t))*smoothstep(.02,.22,max(forms.z,max(forms.y,forms.x)));
    }`,
    fragmentShader:`uniform float wxLight;varying float form,alpha;void main(){vec2 p=gl_PointCoord*2.-1.;
      float a=form<.5?(1.-smoothstep(.06,.32,abs(p.x+p.y*.13)))*(1.-smoothstep(.25,1.,abs(p.y))):
        1.-smoothstep(form>1.5?.62:.25,.98,length(p));
      vec3 col=form>1.5?vec3(.77,.92,1.):form>.5?vec3(.98,.98,1.):vec3(.63,.77,.90);
      gl_FragColor=vec4(col*(.48+.52*wxLight),a*alpha*(form<.5?.56:.87));}`});
  const flakes=new T.Points(sheetGeometry(particleBase),dotMat);flakes.frustumCulled=false;scene.add(flakes);
  let revision=-1,bucket=-1,localKey='',fieldCount=0;
  function paint(now) {
    present.fill(false);visual.clear();let fogChanged=false;
    for(let j=0;j<g.height;j++) for(let i=0;i<g.width;i++) {
      const lon=g.west+i*g.dx,lat=g.south+j*g.dy,s=feed.sample(lon,lat,now),k=(j*g.width+i)*4;
      visual.write(i,j,s,s?.low==null && s?.mid==null && s?.high==null && field.country(lon,lat)==='Schweiz');
      effectBytes[k]=Math.round(255*(s?.rain||(!s?.snow?s?.intensity:0)||0));
      effectBytes[k+1]=Math.round(255*(s?.snow??0));effectBytes[k+2]=Math.round(255*(s?.hail??0));
      effectBytes[k+3]=s?.fog?255:s?.stratus?220:0;
      const top=effectBytes[k+3]?Math.fround(fogLayer(s,field.height(lon,lat),verticalScale(lon,lat)).top):NaN;
      if(!Object.is(top,fogHeights[k/4])) {fogHeights[k/4]=top;fogChanged=true;}
      present[0]||=effectBytes[k+3]>3;present[1]||=s?.low>.015 && !effectBytes[k+3];present[2]||=s?.mid>.015;
    }
    if(present[0] && fogChanged) {
      const geo=layers[0].geometry,pos=geo.attributes.position,stride=small?2:1;
      fogNodes.forEach(({i,j,lon,lat},n)=>{
        let top=fogHeights[j*g.width+i];
        if(!Number.isFinite(top)) {
          // Keep the transparent edge at the neighbouring fog level, not on the
          // mountainside. The depth buffer naturally cuts hills out of the sheet.
          let sum=0,count=0;
          for(let y=Math.max(0,j-stride);y<=Math.min(g.height-1,j+stride);y++) for(let x=Math.max(0,i-stride);x<=Math.min(g.width-1,i+stride);x++) {
            const h=fogHeights[y*g.width+x];if(Number.isFinite(h)) {sum+=h;count++;}
          }
          top=count?sum/count:0;
        }
        pos.setXYZ(n,...surfacePoint(lon,lat,top));
      });
      pos.needsUpdate=true;geo.computeBoundingSphere();
    }
    visual.finish();cloud.needsUpdate=effect.needsUpdate=true;
  }
  function update(camera,ll,range,solar,now,time,reduced) {
    const next=Math.floor(now/MINUTE);
    if(revision!==feed.revision||bucket!==next) {revision=feed.revision;bucket=next;localKey='';paint(now);}
    const visibility=cloudVisibility(range);U.wxOpacity.value=visibility;
    layers.forEach((l,i)=>{l.visible=present[i] && visibility>0;});
    const cx=Math.round((ll[0]-g.west)/g.dx),cy=Math.round((ll[1]-g.south)/g.dy);
    const key=range<83?`${cx}/${cy}`:'far';
    if(key!==localKey) {
      localKey=key;let n=0;
      if(key!=='far') for(let j=Math.max(0,cy-4);j<=Math.min(g.height-1,cy+4);j++) for(let i=Math.max(0,cx-4);i<=Math.min(g.width-1,cx+4);i++) {
        const lon=g.west+i*g.dx,lat=g.south+j*g.dy,s=feed.sample(lon,lat,now);
        if(!s||!(s.intensity>0||s.hail>0)) continue;
        const h=field.height(lon,lat),rain=s.rain||(!s.snow?s.intensity:0);
        base.set(surfacePoint(lon,lat,h+.025),n*3);
        dims.set([3.65,clamp(1.6+s.intensity*1.7+s.thunder*.9,1,4.2),s.snow/Math.max(.001,rain+s.snow),0],n*4);
        types.set([rain,s.snow,s.hail,s.fog],n*4);n++;
      }
      shafts.geometry.instanceCount=fieldCount=n;
      for(const a of [origins,volumes,forms]) a.needsUpdate=true;
    }
    U.wxTime.value=reduced?0:time/1000%4096;U.wxLight.value=.15+.85*solar.lit;
    dotMat.uniforms.pixels.value=camera.userData.height??700;
    const local=feed.sample(...ll,now),eye=geographic(camera.position.x,camera.position.y,camera.position.z),atEye=feed.sample(...eye,now);
    const altitude=camera.position.distanceTo(earthCentre)-6371,ground=field.height(...eye),agl=altitude-ground;
    // At street scale a whole forecast cell would contain almost no visible drops.
    // Add one near-eye volume only inside a wet column, using the actual local radar pixel.
    const near=range<6 && agl<2.8 && atEye && (atEye.intensity>0||atEye.hail>0);
    if(near) {
      const n=fieldCount,depth=clamp(range*.42,.16,.75),up=vertical.copy(camera.position).sub(earthCentre).normalize();
      const h=Math.min(depth*.6,Math.max(0,agl-.004));
      camera.position.toArray(base,n*3);base[n*3]-=up.x*h;base[n*3+1]-=up.y*h;base[n*3+2]-=up.z*h;
      dims.set([depth*1.6,depth,atEye.snow/Math.max(.001,atEye.intensity),1],n*4);
      types.set([atEye.rain||(!atEye.snow?atEye.intensity:0),atEye.snow,atEye.hail,atEye.fog],n*4);
      for(const a of [origins,volumes,forms]) a.needsUpdate=true;
    }
    flakes.geometry.instanceCount=fieldCount+(near?1:0);
    shafts.visible=fieldCount>0 && range<83;flakes.visible=flakes.geometry.instanceCount>0 && range<32;
    const [eyeLow,,,weight]=visual.sample(...eye);
    const fog=fogImmersion(fogLayer(atEye,ground,verticalScale(...eye)),altitude);
    const mist=.78*fog+
      .35*eyeLow*weight*Math.exp(-((altitude-cloudBase(1,ground,...eye))**2)/.36);
    return {local,mist:Math.min(.85,mist)*visibility,fog:fog*visibility,visibility,animate:!reduced && flakes.visible};
  }
  const earthCentre=new T.Vector3(0,-6371,0),vertical=new T.Vector3();
  return {uniforms:U,cloudsAt:visual.sample,update,
    setTerrain(uniforms){Object.assign(layers[0].material.uniforms,uniforms);},
    dispose(){cloud.dispose();effect.dispose();}};
}
