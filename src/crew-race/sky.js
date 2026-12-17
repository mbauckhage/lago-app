import * as T from 'three';
import { imageTexture, raster } from './earth-atlas.js';
import { clamp, ease, geographic, meridian, parallel, radians, radius, surfacePoint, wrap } from './geodesy.js';
import { meteoGrid } from '../../shared/race-weather.js';

export function atmosphere(scene,image,wx,solar,feed,field,small) {
  const cloudTex=imageTexture(image), mask=raster(image);cloudTex.wrapS=T.RepeatWrapping;
  const skyMat=new T.ShaderMaterial({side:T.BackSide,depthTest:false,depthWrite:false,
    uniforms:{air:{value:0},lit:{value:1},elevation:{value:1},overcast:{value:0},zenith:{value:new T.Vector3(0,1,0)},sun:solar},
    vertexShader:`varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 ray;uniform float air,lit,elevation,overcast;uniform vec3 zenith,sun;void main(){
      vec3 d=normalize(ray);float h=max(0.,dot(d,zenith)),s=clamp(dot(d,sun),-1.,1.);
      vec3 daylight=mix(vec3(.72,.83,.86),vec3(.16,.44,.69),pow(h,.55));
      daylight=mix(daylight,vec3(.53,.61,.66),overcast*.74);
      vec3 night=mix(vec3(.073,.104,.164),vec3(.013,.029,.070),pow(h,.48));
      float twilight=smoothstep(-.19,-.028,elevation)*(1.-smoothstep(.01,.21,elevation));
      vec3 sky=mix(night,daylight,lit)+vec3(.73,.245,.085)*twilight*pow(1.-h,3.)*(.25+.75*pow(max(0.,s),3.));
      vec3 col=mix(vec3(.004,.012,.026),sky,air);
      float halo=pow(max(0.,s),95.)*.34+pow(max(0.,s),1100.)*.65;
      float disc=smoothstep(.999940,.999973,s);
      col+=(.98-overcast*.85)*mix(vec3(1.,.51,.19),vec3(1.,.94,.72),smoothstep(.01,.35,elevation))*(halo+disc*1.35);
      gl_FragColor=vec4(col,1.);}`});
  const canopy=new T.Mesh(new T.SphereGeometry(160,28,16),skyMat);canopy.renderOrder=-100;canopy.frustumCulled=false;scene.add(canopy);
  const stars=[],seed=i=>{const x=Math.sin(i*12.9898+78.233)*43758.5453;return x-Math.floor(x);};
  for(let i=0;i<2200;i++) {
    const y=seed(i*2)*2-1,theta=seed(i*2+1)*Math.PI*2,r=Math.sqrt(1-y*y);
    stars.push(150*r*Math.cos(theta),150*y,150*r*Math.sin(theta));
  }
  const sg=new T.BufferGeometry();sg.setAttribute('position',new T.Float32BufferAttribute(stars,3));
  const starMat=new T.PointsMaterial({color:'#e4e6d9',size:1.55,sizeAttenuation:false,transparent:true,depthWrite:false,fog:false});
  starMat.onBeforeCompile=shader=>{shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\ngl_Position.z=gl_Position.w*.9999999;');};
  const starField=new T.Points(sg,starMat);starField.renderOrder=-90;starField.frustumCulled=false;scene.add(starField);
  const cp=Math.cos(parallel*radians),sp=Math.sin(parallel*radians),cl=Math.cos(meridian*radians),sl=Math.sin(meridian*radians);
  const rotation=new T.Matrix4().set(-sl,0,-cl,0,cp*cl,sp,-cp*sl,0,sp*cl,-cp,-sp*sl,0,0,0,0,1);
  const weatherMat=new T.ShaderMaterial({side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
    uniforms:{weather:{value:cloudTex},strength:{value:.55},sun:solar,...wx},
    vertexShader:`varying vec2 chart;varying vec3 wp;void main(){chart=uv;wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`varying vec2 chart;varying vec3 wp;uniform sampler2D weather,localCloud;uniform vec4 wxRect;uniform vec3 sun;uniform float strength;void main(){
      float m=mix(.12,texture2D(weather,chart).r,smoothstep(.015,.095,min(chart.y,1.-chart.y)));
      float f=texture2D(weather,chart*vec2(27.,13.)).r;
      vec2 uv=(chart*vec2(360.,180.)-vec2(180.,90.)-wxRect.xy)/wxRect.zw;
      float a=smoothstep(.08,.75,m*.86+f*.14)*strength;
      if(all(greaterThanEqual(uv,vec2(0.))) && all(lessThanEqual(uv,vec2(1.)))) {
        vec4 regional=texture2D(localCloud,uv);m=regional.b;
        a=m*regional.a*(.22+.56*texture2D(weather,chart*vec2(710.,330.)).r);
      }
      float light=smoothstep(-.10,.14,dot(normalize(wp+vec3(0.,6371.,0.)),sun));
      a*=smoothstep(.08,3.,distance(wp,cameraPosition));
      gl_FragColor=vec4(mix(vec3(.095,.12,.19),mix(vec3(.78,.85,.85),vec3(.98,.97,.90),m),light),a);}`});
  const clouds=new T.Mesh(new T.SphereGeometry(radius+8.5,small?192:288,small?96:144),weatherMat);
  clouds.quaternion.setFromRotationMatrix(rotation);clouds.position.y=-radius;scene.add(clouds);
  const air=new T.Mesh(new T.SphereGeometry(radius*1.011,128,64),new T.ShaderMaterial({
    side:T.BackSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,uniforms:{opacity:{value:1}},
    vertexShader:`varying vec3 n,v;void main(){vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}`,
    fragmentShader:`varying vec3 n,v;uniform float opacity;void main(){float rim=pow(clamp(1.+dot(normalize(n),normalize(v)),0.,1.),5.);
      gl_FragColor=vec4(.25,.64,.92,rim*opacity*.85);}`}));
  air.position.y=-radius;scene.add(air);
  // The near billows are keyed to geographic cells worldwide, not to the start camera.
  const c=document.createElement('canvas');c.width=128;c.height=64;
  const ctx=c.getContext('2d');
  for(let i=0;i<38;i++) {
    const x=27+74*seed(i+20),y=18+26*seed(i+80),r=8+16*seed(i+40),g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,'rgba(250,248,232,.57)');g.addColorStop(.55,'rgba(231,237,231,.34)');g.addColorStop(1,'rgba(222,232,230,0)');
    ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);
  }
  const puff=imageTexture(c,true);const pool=[];
  for(let i=0;i<49;i++) {
    const sprite=new T.Sprite(new T.SpriteMaterial({map:puff,transparent:true,depthWrite:false,fog:true}));
    scene.add(sprite);pool.push(sprite);
  }
  let previous='';
  function backgroundCloud(lo,la) {
    const x=clamp(Math.round((lo+180)/360*(mask.w-1)),0,mask.w-1),y=clamp(Math.round((90-la)/180*(mask.h-1)),0,mask.h-1);
    return mask.bytes[(y*mask.w+x)*4]/255;
  }
  const centre=new T.Vector3(0,-radius,0),g=meteoGrid;
  const regional=(x,y)=>x>=g.west && x<=g.west+(g.width-1)*g.dx && y>=g.south && y<=g.south+(g.height-1)*g.dy;
  function update(camera,alt,light,weather,now) {
    const density=ease(clamp((120-alt)/99,0,1)), cover=weather?.cover??0;
    canopy.position.copy(camera.position);skyMat.uniforms.air.value=density;skyMat.uniforms.lit.value=light.lit;
    skyMat.uniforms.elevation.value=light.sine;skyMat.uniforms.overcast.value=cover;
    skyMat.uniforms.zenith.value.copy(camera.position).sub(centre).normalize();
    starField.position.copy(camera.position);
    starMat.opacity=1-density*(1-light.night*(1-cover*.91));starField.visible=starMat.opacity>.006;
    air.material.uniforms.opacity.value=1-density;air.visible=density<.998;
    weatherMat.uniforms.strength.value=.30+.30*ease(clamp((alt-300)/2600,0,1));
    const [lon,lat]=geographic(camera.position.x,camera.position.y,camera.position.z);
    const step=regional(lon,lat) ? .09 : .32;
    const j=Math.floor((lat+90)/step), columns=row=>Math.max(8,Math.round(360/step*Math.cos(((row+.5)*step-90)*radians)/8)*8);
    const cols=columns(j),i=Math.floor((lon+180)/360*cols);
    const key=alt<95?`${i}/${j}/${cols}/${feed.revision}/${Math.floor(now/60000)}`:'space';
    if(key!==previous) {
      previous=key;pool.forEach(p=>{p.visible=false;});
      if(alt<95) for(let dz=-3;dz<=3;dz++) for(let dx=-3;dx<=3;dx++) {
        const row=j+dz,nx=columns(row),col=wrap(Math.floor((lon+180)/360*nx)+dx,nx),id=col+row*2048;
        const lo=(col+.2+.6*seed(id))/nx*360-180,la=(row+.2+.6*seed(id+10))*step-90;
        if(Math.abs(la)>90) continue;
        const local=regional(lo,la),w=local?feed.sample(lo,la,now):null;
        const wet=local?Math.max(w?.low??0,(w?.mid??0)*.8):backgroundCloud(lo,la);
        if(wet<.18) continue;
        const p=pool[(dz+3)*7+dx+3],scale=(local?4:10)+(local?10:24)*seed(id+1);
        const ground=local?field.height(lo,la):0;
        const layer=local?((w?.low??0)>=(w?.mid??0)?Math.max(ground+.45,.95):Math.max(ground+1.1,3.8)):6;
        p.visible=true;p.position.set(...surfacePoint(lo,la,layer+seed(id+4)*(local ? .85 : 3.4)));p.scale.set(scale,scale*(w?.stratus ? .15 : .31),1);
        p.material.opacity=Math.min(.83,.23+wet*.7);
      }
    }
    for(const p of pool) if(p.visible) p.material.color.setRGB(.13+.87*light.lit,.17+.83*light.lit,.26+.74*light.lit);
    const immersion=!regional(lon,lat)&&alt<16?backgroundCloud(lon,lat)*.42*Math.exp(-(((alt-8.3)/2.3)**2)):0;
    return {air:density,immersion};
  }
  return {update,dispose:()=>cloudTex.dispose()};
}
