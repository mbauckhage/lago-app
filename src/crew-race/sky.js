import * as T from 'three';
import { imageTexture, raster } from './earth-atlas.js';
import { clamp, ease, geographic, meridian, parallel, radians, radius, surfacePoint, wrap } from './geodesy.js';
import { cloudBase } from './cloud-field.js';

// A small normal/density impostor gives each bank lit lobes without ray marching.
function puffTexture(variant) {
  const w=104,h=68,data=new Uint8Array(w*h*4),lobes=[];
  for(let i=0;i<16;i++) {
    const t=i/15,crown=Math.sin(t*Math.PI);
    lobes.push([.13+.74*t,.38+crown*.14+.07*Math.sin(i*2.7+variant),
      .085+.085*crown,.10+.16*crown+.03*Math.sin(i+variant)]);
  }
  for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
    const u=i/(w-1),v=j/(h-1),k=4*(j*w+i);
    const y=v+.016*Math.sin(u*43+v*13+variant)+.008*Math.cos(v*47-u*57);
    let best=0,nx=0,ny=0,nz=1;
    for(const [x0,y0,rx,ry] of lobes) {
      const x=(u-x0)/rx,z=(y-y0)/ry,t=1-x*x-z*z;
      if(t<=0) continue;
      const thickness=Math.sqrt(t)*ry;
      if(thickness>best) {best=thickness;nx=x*ry/rx*.57;ny=z;nz=Math.sqrt(t);}
    }
    const len=Math.hypot(nx,ny,nz);
    data[k]=127.5*(1+nx/len);data[k+1]=127.5*(1+ny/len);data[k+2]=127.5*(1+nz/len);
    data[k+3]=255*ease(clamp(best/.17,0,1))*(.84+.10*Math.sin(29*u+8*y)*Math.sin(17*y-3*u));
  }
  const tex=new T.DataTexture(data,w,h,T.RGBAFormat);
  tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.needsUpdate=true;return tex;
}

export function atmosphere(scene,image,wx,solar,cloudsAt,field,small) {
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
  const weatherMat=new T.ShaderMaterial({name:'AtlasCloudHigh',side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
    uniforms:{weather:{value:cloudTex},strength:{value:.55},sun:solar,...wx},
    vertexShader:`varying vec2 chart;varying vec3 wp;void main(){chart=uv;wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`varying vec2 chart;varying vec3 wp;uniform sampler2D weather,localCloud;uniform vec4 cloudRect;uniform vec3 sun;uniform float strength,wxOpacity;void main(){
      float m=mix(.12,texture2D(weather,chart).r,smoothstep(.015,.095,min(chart.y,1.-chart.y)));
      float f=texture2D(weather,fract(chart*vec2(27.,13.))).r;
      vec2 uv=(chart*vec2(360.,180.)-vec2(180.,90.)-cloudRect.xy)/cloudRect.zw;
      float a=smoothstep(.08,.75,m*.86+f*.14)*strength;
      if(all(greaterThanEqual(uv,vec2(0.))) && all(lessThanEqual(uv,vec2(1.)))) {
        vec4 regional=texture2D(localCloud,uv);m=mix(m,regional.b,regional.a);
        float wisps=texture2D(weather,fract(chart*vec2(420.,870.))).r;
        a=mix(a,regional.b*(.09+.54*wisps),regional.a);
      }
      float light=smoothstep(-.10,.14,dot(normalize(wp+vec3(0.,6371.,0.)),sun));
      a*=wxOpacity*smoothstep(.08,3.,distance(wp,cameraPosition));
      gl_FragColor=vec4(mix(vec3(.095,.12,.19),mix(vec3(.78,.85,.85),vec3(.98,.97,.90),m),light),a);}`});
  const clouds=new T.Mesh(new T.SphereGeometry(radius+9.4,small?192:288,small?96:144),weatherMat);
  clouds.quaternion.setFromRotationMatrix(rotation);clouds.position.y=-radius;scene.add(clouds);
  const air=new T.Mesh(new T.SphereGeometry(radius*1.011,128,64),new T.ShaderMaterial({
    side:T.BackSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,uniforms:{opacity:{value:1}},
    vertexShader:`varying vec3 n,v;void main(){vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}`,
    fragmentShader:`varying vec3 n,v;uniform float opacity;void main(){float rim=pow(clamp(1.+dot(normalize(n),normalize(v)),0.,1.),5.);
      gl_FragColor=vec4(.25,.64,.92,rim*opacity*.85);}`}));
  air.position.y=-radius;scene.add(air);
  // The near billows are keyed to geographic cells worldwide, not to the start camera.
  const puffs=[puffTexture(0),puffTexture(2.4)],puffSun={value:new T.Vector3()},pool=[];
  for(let i=0;i<49;i++) {
    const mat=new T.SpriteMaterial({name:'AtlasCloudBank',map:puffs[0],transparent:true,depthWrite:false,fog:true});
    mat.onBeforeCompile=s=>{
      s.uniforms.puffSun=puffSun;
      s.fragmentShader='uniform vec3 puffSun;\n'+s.fragmentShader.replace('#include <map_fragment>',`
        vec4 puff=texture2D(map,vMapUv);vec3 n=normalize(puff.rgb*2.-1.);
        float sunlit=smoothstep(-.64,.85,dot(n,puffSun));
        diffuseColor.rgb*=mix(vec3(.39,.48,.58),vec3(1.,.98,.91),sunlit)*(.83+.17*n.y);
        diffuseColor.a*=puff.a;`);
    };
    const sprite=new T.Sprite(mat);
    scene.add(sprite);pool.push(sprite);
  }
  let previous='';
  function backgroundCloud(lo,la) {
    const x=clamp(Math.round((lo+180)/360*(mask.w-1)),0,mask.w-1),y=clamp(Math.round((90-la)/180*(mask.h-1)),0,mask.h-1);
    return mask.bytes[(y*mask.w+x)*4]/255;
  }
  const centre=new T.Vector3(0,-radius,0);
  function update(camera,alt,light,focus,now,revision) {
    const opacity=wx.wxOpacity.value,density=ease(clamp((120-alt)/99,0,1));
    let cover=0;
    if(opacity>0) {
      const [low,mid,high,weight]=cloudsAt(...focus);
      cover=opacity*(weight*(1-(1-low)*(1-mid)*(1-high))+(1-weight)*backgroundCloud(...focus));
    }
    canopy.position.copy(camera.position);skyMat.uniforms.air.value=density;skyMat.uniforms.lit.value=light.lit;
    skyMat.uniforms.elevation.value=light.sine;skyMat.uniforms.overcast.value=cover;
    skyMat.uniforms.zenith.value.copy(camera.position).sub(centre).normalize();
    starField.position.copy(camera.position);
    starMat.opacity=1-density*(1-light.night*(1-cover*.91));starField.visible=starMat.opacity>.006;
    air.material.uniforms.opacity.value=1-density;air.visible=density<.998;
    clouds.visible=opacity>0;
    if(!clouds.visible) {if(previous!=='space') pool.forEach(p=>{p.visible=false;});previous='space';return {air:density,immersion:0,cover};}
    weatherMat.uniforms.strength.value=.36;
    const [lon,lat]=geographic(camera.position.x,camera.position.y,camera.position.z);
    const step=.105;
    const j=Math.floor((lat+90)/step), columns=row=>Math.max(8,Math.round(360/step*Math.cos(((row+.5)*step-90)*radians)/8)*8);
    const cols=columns(j),i=Math.floor((lon+180)/360*cols);
    const key=alt<95?`${i}/${j}/${cols}/${revision}/${Math.floor(now/60000)}`:'space';
    if(key!==previous) {
      previous=key;pool.forEach(p=>{p.visible=false;p.userData.mass=0;});
      if(alt<95) for(let dz=-3;dz<=3;dz++) for(let dx=-3;dx<=3;dx++) {
        const row=j+dz,nx=columns(row),col=wrap(Math.floor((lon+180)/360*nx)+dx,nx),id=col+row*2048;
        const lo=(col+.2+.6*seed(id))/nx*360-180,la=(row+.2+.6*seed(id+10))*step-90;
        if(Math.abs(la)>90) continue;
        const [low,mid,,weight]=cloudsAt(lo,la),background=backgroundCloud(lo,la);
        const wet=(1-weight)*background+weight*Math.max(low,mid*.8);
        if(wet<.08) continue;
        const p=pool[(dz+3)*7+dx+3],scale=5+11*seed(id+1);
        const ground=field.height(lo,la),layer=seed(id+7)*(low+mid)<=low?1:2;
        const base=(1-weight)*Math.max(3.1,ground+1.1)+weight*cloudBase(layer,ground,lo,la);
        p.position.set(...surfacePoint(lo,la,base+.2+seed(id+4)*.85));p.scale.set(scale,scale*(.24+.17*seed(id+6)),1);
        p.material.map=puffs[seed(id+3)<.5?0:1];p.userData.mass=ease(clamp((wet-.08)/.75,0,1))*.72;
      }
    }
    puffSun.value.copy(solar.value).transformDirection(camera.matrixWorldInverse);
    if(key!=='space') for(const p of pool) if(p.userData.mass) {
      const d=camera.position.distanceTo(p.position);
      p.material.opacity=p.userData.mass*opacity*(1-ease(clamp((d-21)/12,0,1)))*ease(clamp(d/2,0,1));
      p.visible=p.material.opacity>.001;
      p.material.color.setRGB(.10+.90*light.lit,.14+.86*light.lit,.23+.77*light.lit);
    }
    let immersion=0;
    if(alt<16) {
      const [,,high,w]=cloudsAt(lon,lat);
      immersion=(w*high+(1-w)*backgroundCloud(lon,lat))*.30*opacity*Math.exp(-(((alt-9.4)/2.3)**2));
    }
    return {air:density,immersion,cover};
  }
  return {update,dispose(){cloudTex.dispose();for(const p of pool) p.material.map=null;puffs.forEach(t=>t.dispose());}};
}
