import * as T from 'three';
import { imageTexture, raster } from './earth-atlas.js';
import { clamp, ease, geographic, meridian, parallel, radians, radius, surfacePoint, wrap } from './geodesy.js';

export function atmosphere(scene,image) {
  const cloudTex=imageTexture(image), mask=raster(image);cloudTex.wrapS=T.RepeatWrapping;
  const sunward=new T.Vector3(-.43,.83,.33).normalize();
  const skyMat=new T.ShaderMaterial({side:T.BackSide,depthTest:false,depthWrite:false,
    uniforms:{day:{value:0},zenith:{value:new T.Vector3(0,1,0)},sun:{value:sunward}},
    vertexShader:`varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 ray;uniform float day;uniform vec3 zenith,sun;void main(){
      vec3 d=normalize(ray);float h=max(0.,dot(d,zenith));
      vec3 sky=mix(vec3(.69,.82,.83),vec3(.18,.48,.68),pow(h,.52));
      sky+=vec3(.25,.16,.07)*pow(max(0.,dot(d,sun)),24.);
      gl_FragColor=vec4(mix(vec3(.004,.012,.026),sky,day),1.);}`});
  const canopy=new T.Mesh(new T.SphereGeometry(160,28,16),skyMat);canopy.renderOrder=-100;canopy.frustumCulled=false;scene.add(canopy);
  const stars=[],seed=i=>{const x=Math.sin(i*12.9898+78.233)*43758.5453;return x-Math.floor(x);};
  for(let i=0;i<2200;i++) {
    const y=seed(i*2)*2-1,theta=seed(i*2+1)*Math.PI*2,r=Math.sqrt(1-y*y);
    stars.push(38000*r*Math.cos(theta),38000*y-radius,38000*r*Math.sin(theta));
  }
  const sg=new T.BufferGeometry();sg.setAttribute('position',new T.Float32BufferAttribute(stars,3));
  const starMat=new T.PointsMaterial({color:'#e4e6d9',size:1.55,sizeAttenuation:false,transparent:true,depthWrite:false,fog:false});
  const starField=new T.Points(sg,starMat);starField.renderOrder=-90;scene.add(starField);
  const cp=Math.cos(parallel*radians),sp=Math.sin(parallel*radians),cl=Math.cos(meridian*radians),sl=Math.sin(meridian*radians);
  const rotation=new T.Matrix4().set(-sl,0,-cl,0,cp*cl,sp,-cp*sl,0,sp*cl,-cp,-sp*sl,0,0,0,0,1);
  const weatherMat=new T.ShaderMaterial({side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
    uniforms:{weather:{value:cloudTex},strength:{value:.55}},
    vertexShader:`varying vec2 chart;varying vec3 wp;void main(){chart=uv;wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`varying vec2 chart;varying vec3 wp;uniform sampler2D weather;uniform float strength;void main(){
      float m=mix(.12,texture2D(weather,chart).r,smoothstep(.015,.095,min(chart.y,1.-chart.y)));
      vec2 bank=(chart-vec2((8.871+180.)/360.,(47.237+90.)/180.))*vec2(26700.,20015.)/vec2(10.,4.);
      m=max(m,.77*exp(-dot(bank,bank)));
      float f=texture2D(weather,chart*vec2(27.,13.)).r;
      float a=smoothstep(.08,.75,m*.86+f*.14)*strength*smoothstep(.08,4.,distance(wp,cameraPosition));
      gl_FragColor=vec4(mix(vec3(.81,.87,.84),vec3(.99,.97,.88),m),a);}`});
  const clouds=new T.Mesh(new T.SphereGeometry(radius+8.5,320,160),weatherMat);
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
  function humidity(lo,la) {
    const x=clamp(Math.round((lo+180)/360*(mask.w-1)),0,mask.w-1),y=clamp(Math.round((90-la)/180*(mask.h-1)),0,mask.h-1);
    const bank=((lo-8.871)*7.5)**2+((la-47.237)*27.8)**2;
    return Math.max(mask.bytes[(y*mask.w+x)*4]/255,.77*Math.exp(-bank));
  }
  function update(camera,alt) {
    const day=ease(clamp((120-alt)/99,0,1));
    canopy.position.copy(camera.position);skyMat.uniforms.day.value=day;
    skyMat.uniforms.zenith.value.copy(camera.position).add(new T.Vector3(0,radius,0)).normalize();
    starMat.opacity=1-day;starField.visible=day<.998;
    air.material.uniforms.opacity.value=1-day;air.visible=day<.998;
    weatherMat.uniforms.strength.value=.30+.30*ease(clamp((alt-300)/2600,0,1));
    const [lon,lat]=geographic(camera.position.x,camera.position.y,camera.position.z);
    const j=Math.floor((lat+90)/.32), columns=row=>Math.max(8,Math.round(1125*Math.cos(((row+.5)*.32-90)*radians)/8)*8);
    const cols=columns(j),i=Math.floor((lon+180)/360*cols);
    const key=alt<95?`${i}/${j}/${cols}`:'space';
    if(key!==previous) {
      previous=key;pool.forEach(p=>{p.visible=false;});
      if(alt<95) for(let dz=-3;dz<=3;dz++) for(let dx=-3;dx<=3;dx++) {
        const row=j+dz,nx=columns(row),col=wrap(Math.floor((lon+180)/360*nx)+dx,nx),id=col+row*2048;
        const startBank=row===Math.floor((47.237+90)/.32) && col===Math.floor((8.871+180)/360*nx);
        const lo=startBank?8.871:(col+.2+.6*seed(id))/nx*360-180,la=startBank?47.237:(row+.2+.6*seed(id+10))*.32-90;
        if(Math.abs(la)>90) continue;
        const wet=humidity(lo,la);
        if(wet<.18) continue;
        const p=pool[(dz+3)*7+dx+3],scale=10+24*seed(id+1);
        p.visible=true;p.position.set(...surfacePoint(lo,la,startBank?8.1:6+3.4*seed(id+4)));p.scale.set(scale,scale*.32,1);
        p.material.opacity=Math.min(.83,.23+wet*.7);
      }
    }
    const immersion=alt<16?humidity(lon,lat)*.52*Math.exp(-(((alt-8.3)/2.3)**2)):0;
    return {day,immersion};
  }
  return {update,dispose:()=>cloudTex.dispose()};
}
