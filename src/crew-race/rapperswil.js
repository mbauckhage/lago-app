import * as T from 'three';
import { accentSurveyVertices,readSurveyTile,survey,surveyAccents } from './rapperswil-data.js';
import { surfacePoint } from './geodesy.js';
import { facadeLightGLSL } from './night-lights.js';
import { buildingBloom } from './building-bloom.js';

const assets=import.meta.glob('./assets/rapperswil/*.rjb.gz',{query:'?url&no-inline',import:'default',eager:true});
const townCentre=new T.Vector3(...surfacePoint((survey.bounds[0]+survey.bounds[2])/2,(survey.bounds[1]+survey.bounds[3])/2,.65));

async function tileBytes(url,signal) {
  const response=await fetch(url,{signal});
  if(!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes[0]!==31||bytes[1]!==139) return bytes.buffer; // some static hosts already apply Content-Encoding
  if(typeof DecompressionStream!=='undefined') {
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  const {gunzipSync}=await import('three/addons/libs/fflate.module.js');return gunzipSync(bytes).buffer;
}

export function rapperswilBuildings(scene,night,invalidate,small) {
  const root=new T.Group();scene.add(root);
  const bloom=buildingBloom(small,night);
  const mat=new T.MeshLambertMaterial({name:'RapperswilSurvey',flatShading:true,side:T.DoubleSide});
  const ink=new T.LineBasicMaterial({name:'RapperswilCreases',color:'#504d4a',transparent:true,depthWrite:false});
  mat.polygonOffset=true;mat.polygonOffsetFactor=1;mat.polygonOffsetUnits=1;
  mat.onBeforeCompile=s=>{
    s.uniforms.surveyNight=night;
    s.uniforms.surveyAccents={value:surveyAccents.map(hex=>new T.Color(hex))};
    s.vertexShader='attribute float surveyClass;varying float vSurveyClass;varying vec3 surveyKm;\n'+s.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>\nvSurveyClass=surveyClass;surveyKm=position*${1/(survey.quant*1000)};`);
    s.fragmentShader=facadeLightGLSL+`\nvarying float vSurveyClass;varying vec3 surveyKm;uniform float surveyNight;uniform vec3 surveyAccents[${surveyAccents.length}];\n`+s.fragmentShader
      .replace('#include <color_fragment>',`#include <color_fragment>
        float kind=mod(vSurveyClass,3.),roof=1.-step(.25,abs(kind-1.));
        int slot=int(floor(vSurveyClass/3.+.01));vec3 tint=vec3(0.);
        vec3 paper=mix(vec3(.74,.65,.51),vec3(.40,.19,.135),roof);
        if(slot>0) {tint=surveyAccents[slot-1];paper=mix(.56*tint+vec3(.04),.82*tint,roof);}
        diffuseColor.rgb*=paper;`)
      .replace('#include <opaque_fragment>',`outgoingLight+=surveyNight*vec3(.052,.031,.015)*(1.-roof);
        if(slot>0) {
          float rim=1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
          outgoingLight+=tint*(.62+.54*surveyNight+.62*rim*rim);
        }
        if(surveyNight>.001) {
          vec3 dx=dFdx(surveyKm),dy=dFdy(surveyKm),face=cross(dx,dy),pixel=abs(dx)+abs(dy);
          bool sideZ=abs(face.x)>abs(face.z);
          if(kind<.5) outgoingLight+=atlasWindowLight(sideZ?surveyKm.zy:surveyKm.xy,sideZ?pixel.zy:pixel.xy)*surveyNight;
        }
        #include <opaque_fragment>`);
  };
  const tiles=survey.tiles.map(info=>({...info,sphere:new T.Sphere(new T.Vector3(...info.centre),info.radius),
    url:assets[`./assets/rapperswil/${info.key}.rjb.gz`],accents:[],wanted:false,used:0,retry:0}));
  function updateBloom(t) {
    if(t.glow) {t.mesh.remove(t.glow);t.glow.geometry.dispose();t.glow=null;}
    if(!t.accents.length) return;
    const g=t.mesh.geometry;t.glow=bloom.mesh(g.attributes.surveyClass.data.array,g.index.array);
    if(t.glow) {t.glow.visible=t.drawBloom;t.mesh.add(t.glow);}
  }
  function setHighlights(places) {
    for(const t of tiles) {
      const accents=places.filter(a=>a.ranges[t.key]).map(a=>({ranges:a.ranges[t.key],slot:a.slot}));
      const previous=t.accents;t.accents=accents;
      if(t.mesh && (accents.length||previous.length)) {
        const v=t.mesh.geometry.getAttribute('surveyClass').data;
        for(const a of previous) accentSurveyVertices(v.array,a.ranges,0);
        for(const a of accents) accentSurveyVertices(v.array,a.ranges,a.slot);
        v.needsUpdate=true;updateBloom(t);
      }
    }
    invalidate();
  }
  const frustum=new T.Frustum(),vp=new T.Matrix4(),abort=new AbortController();
  let running=0,dead=false,changed=false,generation=0,resident=0,status='';
  function drop(t) {root.remove(t.mesh);t.glow?.geometry.dispose();t.lines.geometry.dispose();t.mesh.geometry.dispose();t.mesh=t.lines=t.glow=null;resident-=t.bytes;}
  async function load(t) {
    running++;t.loading=true;
    try {
      if(!t.url) throw new Error('Lokale Modelldatei fehlt');
      const buffer=await tileBytes(t.url,abort.signal);
      if(dead) return;
      const {vertices,normals,indices,edges}=readSurveyTile(buffer,t);
      for(const a of t.accents) accentSurveyVertices(vertices,a.ranges,a.slot);
      const geometry=new T.BufferGeometry(),v=new T.InterleavedBuffer(vertices,4),n=new T.InterleavedBuffer(normals,4);
      geometry.setAttribute('position',new T.InterleavedBufferAttribute(v,3,0));
      geometry.setAttribute('surveyClass',new T.InterleavedBufferAttribute(v,1,3));
      geometry.setAttribute('normal',new T.InterleavedBufferAttribute(n,3,0,true));
      geometry.setIndex(new T.BufferAttribute(indices,1));
      const scale=1/(survey.quant*1000),origin=new T.Vector3(...t.origin);
      geometry.boundingSphere=new T.Sphere(t.sphere.center.clone().sub(origin).divideScalar(scale),t.radius/scale);
      const mesh=new T.Mesh(geometry,mat);mesh.position.copy(origin);mesh.scale.setScalar(scale);mesh.updateMatrix();
      mesh.matrixAutoUpdate=false;mesh.visible=t.wanted;mesh.castShadow=mesh.receiveShadow=true;
      const wire=new T.BufferGeometry();wire.setAttribute('position',geometry.getAttribute('position'));
      wire.setIndex(new T.BufferAttribute(edges,1));wire.boundingSphere=geometry.boundingSphere;
      t.lines=new T.LineSegments(wire,ink);t.lines.visible=t.drawEdges;mesh.add(t.lines);
      t.mesh=mesh;updateBloom(t);root.add(mesh);resident+=t.bytes;changed=true;t.retry=0;
    } catch(error) {
      if(!dead) {t.retry=performance.now()+60000;console.warn(`Rennatlas: Gebäudekachel ${t.key} nicht verfügbar.`,error.message);}
    } finally {running--;t.loading=false;if(!dead) invalidate();}
  }
  function update(camera,focus,range,height,selected) {
    const now=performance.now(),reach=Math.min(15,Math.max(3,height*(small?.010:.014)));
    root.visible=range<24 && camera.position.distanceTo(townCentre)<reach+7.5;
    if(!root.visible) {status='';return false;}
    bloom.resize(camera.aspect,height);
    generation++;frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const area=Math.min(7,Math.max(1.0,range*1.15));
    const candidates=[];
    for(const t of tiles) {
      t.wanted=false;if(t.mesh) t.mesh.visible=false;
      const d=t.sphere.center.distanceTo(focus);
      if(d>area+t.radius || camera.position.distanceTo(t.sphere.center)>reach+t.radius || !frustum.intersectsSphere(t.sphere)) continue;
      t.order=d-(selected?.tiles.includes(t.key)?30:t.accents.length?12:0);candidates.push(t);
    }
    let triangles=0;const queue=[];
    ink.opacity=.48*(1-Math.min(1,range/2))*(1-.5*night.value);
    for(const t of candidates.sort((a,b)=>a.order-b.order)) {
      if(triangles+t.triangles>(small?110000:220000)) continue;
      triangles+=t.triangles;t.wanted=true;t.used=generation;t.drawEdges=range<2 && t.sphere.distanceToPoint(focus)<1.15;
      t.drawBloom=range<3;
      if(t.mesh) {t.mesh.visible=true;t.lines.visible=t.drawEdges;if(t.glow)t.glow.visible=t.drawBloom;}else queue.push(t);
    }
    for(const t of queue) {
      if(running>=(small?1:2)) break;
      if(!t.loading && now>=t.retry) void load(t);
    }
    const cap=small?5_000_000:9_000_000;
    if(resident>cap) for(const t of tiles.filter(t=>t.mesh&&!t.wanted).sort((a,b)=>a.used-b.used)) {
      drop(t);if(resident<=cap) break;
    }
    status=queue.some(t=>t.retry>now)?'Gebäudedaten teilweise nicht verfügbar':queue.length?'Gebäudedaten laden …':'';
    const dirty=changed;changed=false;return dirty;
  }
  return {update,setHighlights,
    get status(){return status;},dispose(){dead=true;abort.abort();scene.remove(root);for(const t of tiles) if(t.mesh) drop(t);mat.dispose();ink.dispose();bloom.dispose();}};
}
