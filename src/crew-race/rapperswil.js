import * as T from 'three';
import { accentSurveyVertices,readSurveyTile,survey,surveyAccents } from './rapperswil-data.js';
import { surfacePoint } from './geodesy.js';
import { facadeLightGLSL } from './night-lights.js';
import { buildingBloom } from './building-bloom.js';

const assets=import.meta.glob('./assets/rapperswil/*.rjb.gz',{query:'?url&no-inline',import:'default',eager:true});
const townCentre=new T.Vector3(...surfacePoint((survey.bounds[0]+survey.bounds[2])/2,(survey.bounds[1]+survey.bounds[3])/2,.65));
const accentColours=['#24dbed','#9775ff','#38e6a3','#498fff','#ce70f6'];

function homeGeometry(place,field) {
  const source=place.footprint?.coordinates;
  const ring=source?.length>=4?source.slice(0,-1):null;
  const coordinates=ring?.length>=3?ring:[
    [place.lon-.000045/Math.cos(place.lat*Math.PI/180),place.lat-.000045],
    [place.lon+.000045/Math.cos(place.lat*Math.PI/180),place.lat-.000045],
    [place.lon+.000045/Math.cos(place.lat*Math.PI/180),place.lat+.000045],
    [place.lon-.000045/Math.cos(place.lat*Math.PI/180),place.lat+.000045]
  ];
  const centre=coordinates.reduce((sum,p)=>[sum[0]+p[0]/coordinates.length,sum[1]+p[1]/coordinates.length],[0,0]);
  const points=coordinates.map(([lon,lat])=>new T.Vector2((lon-centre[0])*111320*Math.cos(centre[1]*Math.PI/180),(lat-centre[1])*111320));
  const surface=coordinates.map(([lon,lat])=>surfacePoint(lon,lat,field.height(lon,lat)+.025));
  const height=(place.footprint?.height??6)*.001;
  const top=surface.map(([x,y,z])=>[x,y+height,z]);
  const positions=[],indices=[];
  const add=point=>{positions.push(...point);return positions.length/3-1;};
  const bottomIds=surface.map(add),topIds=top.map(add);
  for(const triangle of T.ShapeUtils.triangulateShape(points,[])) indices.push(...triangle.map(i=>topIds[i]));
  for(let i=0;i<coordinates.length;i++) {
    const j=(i+1)%coordinates.length;
    indices.push(bottomIds[i],bottomIds[j],topIds[j],bottomIds[i],topIds[j],topIds[i]);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  return geometry;
}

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

export function rapperswilBuildings(scene,night,invalidate,small,field) {
  const root=new T.Group();scene.add(root);
  const homes=new T.Group();scene.add(homes);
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
  const homeObjects=[];
  function clearHomes() {
    for(const home of homeObjects) {
      homes.remove(home.mesh);home.mesh.geometry.dispose();home.mesh.material.dispose();
      if(home.glow) {home.mesh.remove(home.glow);home.glow.geometry.dispose();}
    }
    homeObjects.length=0;
  }
  function updateBloom(t) {
    if(t.glow) {t.mesh.remove(t.glow);t.glow.geometry.dispose();t.glow=null;}
    if(!t.accents.length) return;
    const g=t.mesh.geometry;t.glow=bloom.mesh(g.attributes.surveyClass.data.array,g.index.array);
    if(t.glow) {t.glow.visible=t.drawBloom;t.mesh.add(t.glow);}
  }
  function setHighlights(places) {
    clearHomes();
    for(const t of tiles) {
      const accents=places.filter(a=>a.ranges?.[t.key]).map(a=>({ranges:a.ranges[t.key],slot:a.slot}));
      const previous=t.accents;t.accents=accents;
      if(t.mesh && (accents.length||previous.length)) {
        const v=t.mesh.geometry.getAttribute('surveyClass').data;
        for(const a of previous) accentSurveyVertices(v.array,a.ranges,0);
        for(const a of accents) accentSurveyVertices(v.array,a.ranges,a.slot);
        v.needsUpdate=true;updateBloom(t);
      }
    }
    for(const place of places) if(!place.ranges) {
      const geometry=homeGeometry(place,field),colour=new T.Color(accentColours[place.slot-1]);
      const material=new T.MeshStandardMaterial({color:colour,emissive:colour,emissiveIntensity:.75,
        roughness:.74,metalness:.02,side:T.DoubleSide});
      const mesh=new T.Mesh(geometry,material);mesh.castShadow=true;mesh.receiveShadow=true;
      const glow=bloom.meshGeometry(geometry,place.slot);
      if(glow) {mesh.add(glow);glow.visible=false;}
      const centre=new T.Vector3(...surfacePoint(place.lon,place.lat,field.height(place.lon,place.lat)+.025));
      const sphere=geometry.boundingSphere??(geometry.computeBoundingSphere(),geometry.boundingSphere);
      homes.add(mesh);homeObjects.push({mesh,glow,centre,sphere:sphere.clone()});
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
    bloom.resize(camera.aspect,height);
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const home of homeObjects) {
      const distance=camera.position.distanceTo(home.centre);
      const visible=range<18&&distance<Math.min(15,Math.max(4,height*(small?.012:.016)))&&
        frustum.intersectsSphere(home.sphere);
      home.mesh.visible=visible;
      if(home.glow) home.glow.visible=visible&&range<3;
    }
    root.visible=range<24 && camera.position.distanceTo(townCentre)<reach+7.5;
    if(!root.visible) {status='';return false;}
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
    get status(){return status;},dispose(){dead=true;abort.abort();scene.remove(root,homes);clearHomes();for(const t of tiles) if(t.mesh) drop(t);mat.dispose();ink.dispose();bloom.dispose();}};
}
