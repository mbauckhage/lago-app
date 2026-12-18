import * as T from 'three';
import {surveyAccents} from './rapperswil-data.js';

// Scatter a Gaussian kernel from the emitting triangles, rather than blurring
// the whole atlas. Only selected shells submit a draw; foreground depth is kept.
export function buildingBloom(small,night) {
  const count=small?28:48,kernel=[];
  for(let i=0;i<count;i++) {
    const r=Math.sqrt(-2*Math.log(1-.98*(i+.5)/count)),a=i*Math.PI*(3-Math.sqrt(5));
    kernel.push(r*Math.cos(a),r*Math.sin(a));
  }
  const taps=new T.InstancedBufferAttribute(new Float32Array(kernel),2);
  const pixel=new T.Vector2(),material=new T.ShaderMaterial({
    name:'SurveyBuildingBloom',transparent:true,blending:T.AdditiveBlending,depthWrite:false,side:T.FrontSide,
    uniforms:{pixel:{value:pixel},night,palette:{value:surveyAccents.map(c=>new T.Color(c))}},
    vertexShader:`attribute float slot;attribute vec2 tap;uniform vec2 pixel;uniform float night;varying float colour;
      void main(){colour=slot;vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);
        float sigma=mix(4.,7.,night)*smoothstep(.0,.09,1./max(.01,p.w));
        p.xy+=tap*sigma*pixel*p.w;gl_Position=p;}`,
    fragmentShader:`varying float colour;uniform vec3 palette[${surveyAccents.length}];uniform float night;
      void main(){gl_FragColor=vec4(palette[int(colour+.5)-1],(.72+.24*night)/${count}.);
        #include <colorspace_fragment>
      }`
  });
  function mesh(vertices,indices) {
    const xyz=[],slots=[];
    for(let i=0;i<indices.length;i+=3) {
      const slot=Math.floor(vertices[4*indices[i]+3]/3);
      if(!slot) continue;
      for(let j=i;j<i+3;j++) {
        const k=4*indices[j];xyz.push(vertices[k],vertices[k+1],vertices[k+2]);slots.push(slot);
      }
    }
    if(!xyz.length) return null;
    const g=new T.InstancedBufferGeometry();
    g.setAttribute('position',new T.Int16BufferAttribute(xyz,3));
    g.setAttribute('slot',new T.Uint8BufferAttribute(slots,1));
    g.setAttribute('tap',taps);g.instanceCount=count;
    const glow=new T.Mesh(g,material);glow.renderOrder=3;return glow;
  }
  function meshGeometry(source,slot) {
    const position=source.getAttribute('position');
    if(!position||!source.index) return null;
    const g=new T.InstancedBufferGeometry();
    g.setAttribute('position',position);
    g.setAttribute('slot',new T.Float32BufferAttribute(new Float32Array(position.count).fill(slot),1));
    g.setAttribute('tap',taps);g.setIndex(source.index);g.instanceCount=count;
    const glow=new T.Mesh(g,material);glow.renderOrder=3;return glow;
  }
  return {mesh,meshGeometry,resize:(aspect,height)=>pixel.set(2/(aspect*height),2/height),dispose:()=>material.dispose()};
}
