import * as T from 'three';
import { clamp } from './geodesy.js';
import { vehicles } from './models.js';
import { regionalHalfWidth } from './race-road.js';

const radius=.56;

// A section of printed rock under the rider, not a second road on the mountain.
// Only the reached portion of the bore gets asphalt, reflectors or rails.
export function tunnelSection(course,network,{position,progress,riders},end) {
  const {x,y,z,bore}=position,span=radius*(bore.end-bore.start)/bore.km;
  const lo=Math.max(bore.start,progress-span),hi=Math.min(end,bore.end,progress+span);
  const samples=[lo];
  for(let i=course.indexAt(lo)+1;i<=course.indexAt(hi);i++) {
    const p=course.progressAtIndex(i);if(p<hi) samples.push(p);
  }
  if(progress>lo && progress<hi) samples.push(progress);
  samples.push(hi);samples.sort((a,b)=>a-b);
  const path=[...new Set(samples)].map(p=>network.position(p));
  const root=new T.Group(),bed=new T.CircleGeometry(radius,48).rotateX(-Math.PI/2);
  const rock=new T.ShaderMaterial({vertexShader:`varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v;void main(){float r=length(v),band=v.y+.23*v.x+.046*sin(8.*v.x+1.4);
      float seam=smoothstep(.72,.99,cos(band*43.));vec3 rock=mix(vec3(.065,.083,.086),vec3(.18,.15,.115),r+.15*sin(band*21.));
      gl_FragColor=vec4(rock*(1.-.24*seam),1.-smoothstep(.48,1.,r));}`});
  const bowl=new T.Mesh(bed,rock);bowl.position.set(x,Math.min(y,...path.map(p=>p.y))-.022,z);root.add(bowl);
  const count=Math.min(4,riders.length);
  const vertices=[],uv=[],indices=[],width=bore.kind==='road'?regionalHalfWidth(count):Math.max(.096,(count-1)*.046+.06);
  const profile=[[-.90,.105,-2],[-1,.078,-1.7],[-1,0,-1],[1,0,1],[1,.078,1.7],[.90,.105,2]];
  let km=0;
  path.forEach((p,i)=>{
    const a=path[Math.max(0,i-1)],b=path[Math.min(path.length-1,i+1)];
    const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)||1;
    if(i) km+=Math.hypot(p.x-path[i-1].x,p.z-path[i-1].z);
    for(const [side,h,u] of profile) {
      vertices.push(p.x-side*width*dz/len,p.y+.012+h,p.z+side*width*dx/len);uv.push(u,km);
    }
    if(i) for(let j=1;j<profile.length;j++) {
      const b=i*profile.length+j,a=b-profile.length;indices.push(a-1,a,b-1,b-1,a,b);
    }
  });
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);
  const lane=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{centre:{value:new T.Vector2(x,z)}},
    vertexShader:`uniform vec2 centre;varying vec2 track,offset;void main(){track=uv;offset=position.xz-centre;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 track,offset;void main(){float s=abs(track.x);
      vec3 ink=mix(vec3(.042,.055,.061),vec3(.46,.51,.49),${bore.kind==='rail'?'1.-smoothstep(.035,.10,abs(s-.55))':'smoothstep(.82,.88,s)'});
      if(s>1.) ink=mix(vec3(.12,.15,.16),vec3(.43,.40,.32),step(1.7,s))*(.78+.22*smoothstep(.03,.13,fract(track.y*7.)));
      float lamp=step(1.54,s)*(1.-step(1.72,s))*step(.42,fract(track.y*7.));
      gl_FragColor=vec4(mix(ink,vec3(1.,.62,.21),lamp),1.-smoothstep(.72,1.,length(offset)/${radius}));}`});
  root.add(new T.Mesh(g,lane));return root;
}

// Composite a tight, depth-tested region rather than blending or redrawing the
// planet. A separate depth buffer keeps the translucent view of the fleet from
// showing rear wheels through bodies. No texture or draw is needed in overview.
export function tunnelCutaways(scene,small) {
  const layer=new T.Scene(),eye=new T.PerspectiveCamera(),size=new T.Vector2(),point=new T.Vector3(),vp=new T.Matrix4();
  layer.add(new T.AmbientLight('#fff0d6',1.25));
  const lamps=new T.DirectionalLight('#ffdfac',1.45);lamps.position.set(-2,4,1);layer.add(lamps);
  const U={image:{value:null},depthMap:{value:null},rect:{value:new T.Vector4()},clip:{value:new T.Vector2()},uvScale:{value:new T.Vector2()},
    invFocal:{value:new T.Vector2()},reach:{value:0},strength:{value:0}};
  const mat=new T.ShaderMaterial({name:'AtlasTunnelCutaway',uniforms:U,depthWrite:false,
    blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,
    blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
    vertexShader:`uniform vec4 rect;uniform vec2 uvScale;varying vec2 tex,ndc;void main(){tex=uv*uvScale;ndc=mix(rect.xy,rect.zw,uv);gl_Position=vec4(ndc,0.,1.);}`,
    fragmentShader:`uniform sampler2D image,depthMap;uniform vec2 clip,invFocal,uvScale;uniform float reach,strength;varying vec2 tex,ndc;
      void main(){vec2 halfTexel=.5/vec2(textureSize(image,0)),uv=clamp(tex,halfTexel,uvScale-halfTexel);
      vec4 section=texture2D(image,uv);if(section.a<.004) discard;
      float d=texture2D(depthMap,uv).r,n=clip.x,f=clip.y;
      float z=n*f/(f-d*(f-n)),front=max(n,z-reach/length(vec3(ndc*invFocal,1.)));
      gl_FragDepth=f/(f-n)*(1.-n/front);
      gl_FragColor=vec4(section.rgb,strength*section.a);
      #include <colorspace_fragment>
      }`});
  const overlay=new T.Mesh(new T.PlaneGeometry(2,2),mat);overlay.frustumCulled=false;
  overlay.visible=false;overlay.renderOrder=-1;scene.add(overlay);
  let target,entries=[];
  function clear() {
    for(const {root} of entries) {
      layer.remove(root);
      root.traverse(o=>{if(o.isInstancedMesh) o.dispose();o.geometry?.dispose();o.material?.dispose();});
    }
    entries=[];overlay.visible=false;
  }
  function set(course,field,network,groups,end) {
    clear();
    for(const g of groups) if(g.position.bore && g.progress<=end) {
      const root=tunnelSection(course,network,g,end);
      root.add(vehicles(course,field,[g]));layer.add(root);
      entries.push({root,box:new T.Box3().setFromObject(root),anchor:g.anchor,cover:g.position.ground-g.position.y});
    }
  }
  function render(renderer,camera,range) {
    overlay.visible=false;
    if(!entries.length||range>=48) return;
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    let left=1,right=-1,bottom=1,top=-1,reach=0;
    for(const {root,box,anchor,cover} of entries) {
      root.visible=false;
      if(anchor.distanceToSquared(camera.position)>48**2) continue;
      let l=1,r=-1,b=1,t=-1,behind=0;
      for(const x of [box.min.x,box.max.x]) for(const y of [box.min.y,box.max.y]) for(const z of [box.min.z,box.max.z]) {
        point.set(x,y,z).applyMatrix4(vp);
        if(point.z<-1||point.z>1) {behind++;continue;}
        l=Math.min(l,point.x);r=Math.max(r,point.x);b=Math.min(b,point.y);t=Math.max(t,point.y);
      }
      if(behind===8) continue;
      if(behind) {l=-1;r=1;b=-1;t=1;}
      if(l>=1||r<=-1||b>=1||t<=-1) continue;
      root.visible=true;
      left=Math.min(left,l);right=Math.max(right,r);bottom=Math.min(bottom,b);top=Math.max(top,t);
      reach=Math.max(reach,clamp(.65+cover*2.6,.65,4.5));
    }
    if(right<=left||top<=bottom) return;
    renderer.getDrawingBufferSize(size);
    left=clamp(left-2/size.x,-1,1);right=clamp(right+2/size.x,-1,1);
    bottom=clamp(bottom-2/size.y,-1,1);top=clamp(top+2/size.y,-1,1);
    const w=(right-left)*size.x/2,h=(top-bottom)*size.y/2,k=Math.min(1,(small?512:768)/Math.max(w,h));
    // Bucket allocations so a moving camera doesn't reallocate every frame.
    const width=Math.max(32,32*Math.ceil(w*k/32)),height=Math.max(32,32*Math.ceil(h*k/32));
    if(!target) {
      target=new T.WebGLRenderTarget(width,height,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,
        depthTexture:new T.DepthTexture(width,height,T.UnsignedIntType)});
      U.image.value=target.texture;U.depthMap.value=target.depthTexture;
    } else if(width>target.width || height>target.height) target.setSize(Math.max(width,target.width),Math.max(height,target.height));
    target.viewport.set(0,0,width,height);target.scissor.copy(target.viewport);target.scissorTest=true;
    U.uvScale.value.set(width/target.width,height/target.height);
    eye.copy(camera,false);
    eye.setViewOffset(2*camera.aspect,2,(1+left)*camera.aspect,1-top,(right-left)*camera.aspect,top-bottom);
    const previous=renderer.getRenderTarget(),alpha=renderer.getClearAlpha();
    renderer.setRenderTarget(target);renderer.setClearAlpha(0);renderer.render(layer,eye);
    renderer.setRenderTarget(previous);renderer.setClearAlpha(alpha);
    U.rect.value.set(left,bottom,right,top);U.clip.value.set(camera.near,camera.far);
    U.invFocal.value.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5]);
    U.reach.value=reach;U.strength.value=.86*(1-T.MathUtils.smoothstep(range,26,48));overlay.visible=true;
  }
  return {set,render,dispose(){clear();target?.dispose();scene.remove(overlay);overlay.geometry.dispose();mat.dispose();}};
}
