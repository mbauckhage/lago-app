import * as T from 'three';

// Cartographic light, not surveyed windows or an occupancy feed. Coordinates are wall kilometres.
export const facadeLightGLSL=`
  vec3 atlasWindowLight(vec2 wallKm,vec2 pixelKm) {
    vec2 pitch=vec2(.0046,.0042),unit=wallKm/pitch,pixel=pixelKm/pitch,cell=floor(unit);
    float lit=step(.40,fract(sin(dot(mod(cell,4096.),vec2(12.9898,78.233)))*43758.54));
    vec2 edge=abs(fract(unit)-vec2(.50,.54)),aa=min(pixel,vec2(.22));
    vec2 win=1.-smoothstep(vec2(.20,.24)-aa*.5,vec2(.23,.27)+aa*.5,edge);
    float far=smoothstep(.35,1.3,max(pixel.x,pixel.y));
    return vec3(1.,.54,.19)*mix(win.x*win.y*lit,.11,far)*1.35;
  }`;

export function facadeMaterial(night,mapped=false) {
  const m=new T.MeshLambertMaterial({vertexColors:mapped,flatShading:!mapped,side:mapped?T.DoubleSide:T.FrontSide});
  m.onBeforeCompile=shader=>{
    shader.uniforms.streetNight=night;
    shader.vertexShader='varying vec3 pane;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      ${mapped?'pane=vec3(uv,uv.y>=0.?1.:0.);':`float wx=length(instanceMatrix[0].xyz),wy=length(instanceMatrix[1].xyz),wz=length(instanceMatrix[2].xyz);
        pane=vec3(abs(normal.x)>.5?(position.z+.5)*wz:(position.x+.5)*wx,position.y*wy,1.-abs(normal.y));`}`);
    shader.fragmentShader=facadeLightGLSL+'\nvarying vec3 pane;uniform float streetNight;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
      outgoingLight+=atlasWindowLight(pane.xy,fwidth(pane.xy))*pane.z*streetNight;
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey=()=>`atlas-windows-${mapped?'survey':'symbol'}`;
  return m;
}

export function roadLamps(scene,points,field,night,covered,localRoad,roadRow) {
  const xyz=[],heat=[];
  let distance=0;
  for(let i=1;i<points.length;i++) {
    if(covered[i]) continue;
    const [x,z]=points[i],dx=x-points[i-1][0],dz=z-points[i-1][1],len=Math.hypot(dx,dz);
    distance+=len;
    if(distance<.18||len===0) continue;
    distance=0;
    const y=field.at(x,z),ll=field.coordinates(x,z);
    if(field.cover(...ll)!==6) continue;
    const row=roadRow(i),local=localRoad(i);
    const px=x+(row?row.sx*1.10:-.075*dz/len),pz=z+(row?row.sz*1.10:.075*dx/len);
    xyz.push(px,row?row.right+(local?.004:.010):Math.max(y,field.at(px,pz))+.045,pz);heat.push(.65+.35*((i*127)%53)/52);
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('heat',new T.Float32BufferAttribute(heat,1));
  const m=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,uniforms:{streetNight:night},
    vertexShader:`attribute float heat;varying float v;void main(){v=heat;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;
      gl_PointSize=clamp(30./max(.1,-p.z),1.35,12.);}`,
    fragmentShader:`varying float v;uniform float streetNight;void main(){float r=length(gl_PointCoord-.5)*2.;
      gl_FragColor=vec4(1.,.66+.16*v,.30,exp(-r*r*5.)*v*streetNight);}`});
  const lamps=new T.Points(g,m);scene.add(lamps);return lamps;
}
