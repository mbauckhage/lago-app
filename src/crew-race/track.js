import * as T from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { unproject } from './illustration.js';
import { clamp, worldXZ } from './geodesy.js';
import { roadLamps } from './night-lights.js';

export function buildCourse(scene,course,field,night) {
  const points=course.path.map(p=>worldXZ(unproject(p))), dock=course.dockIndex*32;
  const legs=[[0,dock,'water'],[dock,course.railStartIndex,'road'],[course.railStartIndex,course.railEndIndex,'rail'],
    [course.railEndIndex,points.length-1,'road']];
  const lines=[], widthUniform={value:1};
  const lamps=roadLamps(scene,points,field,night);
  for(const [first,last,kind] of legs) {
    const vertices=[],spine=[],uv=[],indices=[],centre=[];
    let km=0;
    for(let i=first;i<=last;i++) {
      const [x,z]=points[i], before=points[Math.max(0,i-1)], after=points[Math.min(i+1,points.length-1)];
      const dx=after[0]-before[0],dz=after[1]-before[1],len=Math.hypot(dx,dz)||1;
      if(i>first) km+=Math.hypot(x-before[0],z-before[1]);
      const width=kind==='road'?.065:kind==='rail'?.046:.032;
      for(const side of [-1,1]) {
        const px=x-side*width*dz/len,pz=z+side*width*dx/len;
        vertices.push(px,field.at(px,pz)+.036,pz);uv.push((side+1)/2,km);
        spine.push(x,field.at(x,z)+.010,z);
      }
      if(i>first) {const a=2*(i-first-1);indices.push(a,a+1,a+2,a+2,a+1,a+3);}
      if((i-first)%2===0||i===last) centre.push(x,field.at(x,z)+.062,z);
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    geometry.setAttribute('spine',new T.Float32BufferAttribute(spine,3));
    geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geometry.setIndex(indices);
    const ribbon=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{widthFactor:widthUniform,night},
      vertexShader:`attribute vec3 spine;uniform float widthFactor;varying vec2 track;void main(){track=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(mix(spine,position,widthFactor),1.);}`,
      fragmentShader:`varying vec2 track;uniform float night;void main(){float side=abs(track.x-.5)*2.;
        vec3 col=${kind==='road' ? `mix(vec3(.092,.10,.10),mix(vec3(.91,.18,.07),vec3(.98,.88,.68),step(.5,fract(track.y*2.7))),smoothstep(.66,.8,side))` :
          kind==='water'?'vec3(.17,.79,.87)':`mix(vec3(.21,.14,.12),vec3(.81,.8,.71),step(.48,side)*step(side,.74))`};
        ${kind==='water'?'if(fract(track.y*2.7)>.66) discard;':''}
        col=mix(col,col*vec3(.30,.39,.57)+vec3(.60,.23,.055)*smoothstep(.76,.92,side),night);gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`});
    scene.add(new T.Mesh(geometry,ribbon));
    const geo=new LineGeometry();geo.setPositions(centre);
    const mat=new LineMaterial({color:kind==='water'?'#9df4ed':kind==='rail'?'#ffd18a':'#ed673e',linewidth:2.55,
      transparent:true,dashed:kind!=='road',dashSize:.4,gapSize:.32,depthWrite:false});
    const line=new Line2(geo,mat);line.computeLineDistances();scene.add(line);lines.push(mat);
  }
  return distance=>{
    lamps.visible=night.value>.015 && distance<380;
    widthUniform.value=clamp(distance/5.5,.085,1);
    for(const m of lines) {
      m.opacity=clamp((distance-6)/35,0,1)*clamp((2000-distance)/900,0,1);
      m.visible=m.opacity>0;
      m.depthTest=distance<100;
    }
  };
}
