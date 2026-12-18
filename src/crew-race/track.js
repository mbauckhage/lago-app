import * as T from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { clamp } from './geodesy.js';
import { roadLamps } from './night-lights.js';
import { portalScale } from './tunnels.js';
import { kerb,raceRoad } from './race-road.js';

function tunnelPortals(scene,mouths,roadWidth) {
  if(!mouths.length) return ()=>{};
  const pos=[],rgb=[],ink=new T.Color(),matrix=new T.Object3D();
  function tri(a,b,c,colour) {pos.push(...a,...b,...c);ink.set(colour);for(let i=0;i<3;i++) rgb.push(ink.r,ink.g,ink.b);}
  function quad(a,b,c,d,colour) {tri(a,b,c,colour);tri(a,c,d,colour);}
  function arch(r,z) {
    const ring=[[-r,0,z]];
    for(let i=0;i<=12;i++) {const a=Math.PI*(1-i/12);ring.push([r*Math.cos(a),.060+r*Math.sin(a),z]);}
    ring.push([r,0,z]);return ring;
  }
  const inner=arch(.080,0),outer=arch(.105,0),back=arch(.080,.085),shell=arch(.105,.10);
  const cut=outer.map(([x,y])=>[x*1.92,y*1.20-.019,.035]),bank=cut.map(([x,y])=>[x*1.35,y+.035,.19]);
  for(let i=1;i<inner.length;i++) {
    const j=i-1;
    quad(outer[j],outer[i],inner[i],inner[j],i%3?'#c3bca4':'#aca991');
    quad(outer[i],outer[j],shell[j],shell[i],'#858878');
    quad(inner[j],inner[i],back[i],back[j],'#454944');
    tri([0,0,.085],back[j],back[i],'#101c22');
    quad(outer[j],outer[i],cut[i],cut[j],'#938a71');
    quad(cut[j],cut[i],bank[i],bank[j],'#849074');
    quad(bank[j],bank[i],[bank[i][0]*1.3,-.08,.46],[bank[j][0]*1.3,-.08,.46],'#808a70');
  }
  for(const sign of [-1,1]) {
    quad([sign*.105,0,0],[sign*.105,.084,0],[sign*.142,.041,-.068],[sign*.142,0,-.068],'#9c9b8a');
    quad([sign*.080,.043,.005],[sign*.080,.051,.005],[sign*.080,.050,.054],[sign*.080,.044,.054],'#ffd080');
    quad([sign*.082,.045,-.002],[sign*.093,.045,-.002],[sign*.093,.054,-.002],[sign*.082,.054,-.002],'#ffd080');
  }
  quad([-.083,.001,-.07],[.083,.001,-.07],[.080,.001,.083],[-.080,.001,.083],'#343a3b');
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));g.computeVertexNormals();
  const mesh=new T.InstancedMesh(g,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}),mouths.length);
  mesh.material.onBeforeCompile=s=>{s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    outgoingLight+=vec3(.95,.50,.16)*step(.97,vColor.r);
    #include <opaque_fragment>`);};
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.castShadow=true;scene.add(mesh);
  let last=-1;
  return (factor,range)=>{
    mesh.visible=range<160;
    if(!mesh.visible||Math.abs(last-factor)<.001) return;
    last=factor;
    mouths.forEach(({x,y,z,angle,bore,index},i)=>{
      const road=bore.kind==='road';
      matrix.position.set(x,y+(road?.00045:.010+.026*factor),z);matrix.rotation.y=angle;
      matrix.scale.setScalar(road?roadWidth(index)/.080:factor);
      matrix.updateMatrix();mesh.setMatrixAt(i,matrix.matrix);
    });
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
  };
}

function swimBuoys(scene,points,field) {
  if(points.length<2) return null;
  const step=.34,positions=[],matrix=new T.Object3D();
  let distance=0,next=step,previous=points[0];
  for(let i=1;i<points.length;i++) {
    const current=points[i],segment=Math.hypot(current[0]-previous[0],current[1]-previous[1]);
    while(distance+segment>=next) {
      const t=(next-distance)/segment,x=previous[0]+(current[0]-previous[0])*t,z=previous[1]+(current[1]-previous[1])*t;
      positions.push([x,field.at(x,z),z]);next+=step;
    }
    distance+=segment;previous=current;
  }
  const last=points.at(-1),lastPosition=[last[0],field.at(last[0],last[1]),last[1]];
  if(!positions.length||Math.hypot(positions.at(-1)[0]-lastPosition[0],positions.at(-1)[2]-lastPosition[2])>.13)
    positions.push(lastPosition);
  const shape=new T.LatheGeometry([
    new T.Vector2(0,0),new T.Vector2(.005,.0015),new T.Vector2(.006,.009),
    new T.Vector2(.004,.011),new T.Vector2(.004,.013),new T.Vector2(.0025,.013),
    new T.Vector2(.0025,.016),new T.Vector2(.001,.017),new T.Vector2(0,.0175)
  ],7);
  const orange=new T.Color('#ff852e'),ivory=new T.Color('#fff1ce'),red=new T.Color('#ed4536');
  const colours=[],p=shape.attributes.position;
  for(let i=0;i<p.count;i++) {
    const y=p.getY(i),c=y>.013?red:y>.009?ivory:orange;colours.push(c.r,c.g,c.b);
  }
  shape.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  const material=new T.MeshBasicMaterial({vertexColors:true});
  const mesh=new T.InstancedMesh(shape,material,positions.length);
  mesh.name='SwimCourseBuoys';mesh.castShadow=false;mesh.receiveShadow=false;
  positions.forEach(([x,y,z],i)=>{
    matrix.position.set(x,y+.008,z);
    matrix.updateMatrix();mesh.setMatrixAt(i,matrix.matrix);
  });
  positions.forEach(([x,y,z],i)=>{
    matrix.position.set(x,y-.00006,z);matrix.scale.setScalar(.038);
    matrix.updateMatrix();mesh.setMatrixAt(i,matrix.matrix);
  });
  mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();scene.add(mesh);
  return mesh;
}

export function buildCourse(scene,course,field,night,network,end,road=raceRoad(course,field,network)) {
  if(end===0) return ()=>{};
  const reached=course.indexAt(end);
  const points=network.points.slice(0,reached+1);
  if(end>course.progressAtIndex(reached)) {const {x,z}=network.position(end);points.push([x,z]);}
  const dock=course.dockIndex,legs=[[0,dock,'water']];
  let cursor=dock;
  for(const bore of network.spans) {
    if(cursor<bore.first) legs.push([cursor,bore.first,'road']);
    legs.push([bore.first,bore.last,bore.kind,bore]);cursor=bore.last;
  }
  legs.push([cursor,points.length-1,'road']);
  const lines=[], widthUniform={value:1};
  const buoys=swimBuoys(scene,points.slice(0,Math.min(dock,points.length-1)+1),field);
  const widthAt=i=>road.halfWidth(Math.min(end,course.progressAtIndex(i)));
  const roadRow=i=>i>reached?road.sample(end):road.row(i);
  const lamps=roadLamps(scene,points,field,night,network.covered,course.localRoad,
    i=>i>=dock&&(i<course.railStartIndex||i>course.railEndIndex)?roadRow(i):null);
  const portals=tunnelPortals(scene,network.mouths.filter(m=>m.index<=reached),widthAt);
  const batches=new Map(),traces=new Map(),waterTrace=[];
  const waterLast=Math.min(dock,points.length-1);
  for(let i=0;i<waterLast;i+=2) {
    const next=Math.min(i+2,waterLast),[x,z]=points[i],[u,v]=points[next];
    waterTrace.push(x,field.at(x,z)+.021,z,u,field.at(u,v)+.021,v);
  }
  if(waterTrace.length) traces.set('water',waterTrace);
  for(const [first,legEnd,kind,bore] of legs) {
    const last=Math.min(legEnd,points.length-1);if(last<=first) continue;
    if(kind==='water') continue;
    if(!batches.has(kind)) batches.set(kind,{vertices:[],spine:[],uv:[],indices:[]});
    const {vertices,spine,uv,indices}=batches.get(kind),offset=vertices.length/3,style=bore?'tunnel':kind;
    if(!traces.has(style)) traces.set(style,[]);
    const centre=traces.get(style);
    let km=0,previous,previousDepth=0;
    if(kind==='road'&&!bore) {
      let prev,traceKm=-Infinity,previousTrace;
      function add(row,tip=false) {
        const {x,z,sx,sz,left,right}=row;
        const i=vertices.length/3,mid=(left+right)/2;
        if(prev) km+=Math.hypot(x-prev.x,z-prev.z);
        vertices.push(x-sx,left,z-sz,x+sx,right,z+sz);
        uv.push(0,km,1,km);spine.push(x,mid,z,1,x,mid,z,1);
        if(prev) indices.push(i-2,i-1,i,i,i-1,i+1);
        prev=row;
        if(tip||km-traceKm>=.050) {
          const point=[x,mid+.001,z];
          if(previousTrace) centre.push(...previousTrace,...point);
          previousTrace=point;traceKm=km;
        }
      }
      add(road.row(first));
      for(let i=first+1;i<=last;i++) {
        const section=road.section(i-1,end);
        section.forEach((row,j)=>add(row,i===last&&j===section.length-1));
      }
      continue;
    }
    for(let i=first;i<=last;i++) {
      const [x,z]=points[i], before=points[Math.max(0,i-1)], after=points[Math.min(i+1,points.length-1)];
      const dx=after[0]-before[0],dz=after[1]-before[1],len=Math.hypot(dx,dz)||1;
      if(i>first) km+=Math.hypot(x-before[0],z-before[1]);
      const width=kind==='rail'?.046:.032;
      const p=Math.min(end,course.progressAtIndex(i)),ground=field.at(x,z),y=bore?network.floor(bore,p,ground):ground;
      const row=kind==='road'?roadRow(i):null;
      for(const side of [-1,1]) {
        const px=x+side*(row?.sx??-width*dz/len),pz=z+side*(row?.sz??width*dx/len);
        const surface=network.floor(bore,p,field.at(px,pz))+(kind==='road'?.00045:.036);
        vertices.push(px,surface,pz);uv.push((side+1)/2,km);
        spine.push(x,y+.010,z,Number(kind==='road'));
      }
      if(i>first && Math.min(previousDepth,ground-y)<.10) {
        const a=offset+2*(i-first-1);indices.push(a,a+1,a+2,a+2,a+1,a+3);
      }
      previousDepth=ground-y;
      if((i-first)%2===0||i===last) {
        const pt=[x,ground+.062,z];
        if(previous) centre.push(...previous,...pt);previous=pt;
      }
    }
  }
  for(const [kind,{vertices,spine,uv,indices}] of batches) {
    const geometry=new T.BufferGeometry();
    geometry.name=`Race${kind}Ribbon`;
    geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    geometry.setAttribute('spine',new T.Float32BufferAttribute(spine,4));
    geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geometry.setIndex(indices);
    const ribbon=new T.ShaderMaterial({side:T.DoubleSide,uniforms:{widthFactor:widthUniform,night},
      vertexShader:`attribute vec4 spine;uniform float widthFactor;varying vec2 track;void main(){track=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(mix(spine.xyz,position,mix(widthFactor,1.,spine.w)),1.);}`,
      fragmentShader:`varying vec2 track;uniform float night;void main(){float side=abs(track.x-.5)*2.;
        float aa=fwidth(side);
        vec3 col=${kind==='road' ?
          `mix(vec3(.092,.10,.10),vec3(.70,.68,.59),(1.-smoothstep(.012,.012+aa,side))*step(.6,fract(track.y/.008)));
           col=mix(col,mix(vec3(.71,.14,.075),vec3(.86,.78,.62),step(.5,fract(track.y/.006))),smoothstep(${1-kerb/.00325}-aa,${1-kerb/.00325}+aa,side))` :
          `mix(vec3(.21,.14,.12),vec3(.81,.8,.71),step(.48,side)*step(side,.74))`};
        col=mix(col,col*vec3(.30,.39,.57)+vec3(.60,.23,.055)*smoothstep(.76,.92,side),night);gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`});
    scene.add(new T.Mesh(geometry,ribbon));
  }
  for(const [kind,centre] of traces) {
    const tunnel=kind==='tunnel',water=kind==='water',geo=new LineSegmentsGeometry();geo.setPositions(centre);
    const mat=new LineMaterial({color:tunnel?'#ffe0a6':water?'#a0c8ca':'#ed673e',linewidth:tunnel?1.7:water?3:2.55,
      transparent:true,dashed:kind!=='road'&&!water,dashSize:tunnel?.62:.4,gapSize:tunnel?.52:.32,depthWrite:false});
    if(kind==='road') {
      mat.onBeforeCompile=s=>{
        s.vertexShader=s.vertexShader.replace('vec4 clipStart = projectionMatrix * start;',`
          start.y+=.018*smoothstep(.35,2.4,-start.z);
          end.y+=.018*smoothstep(.35,2.4,-end.z);
          vec4 clipStart = projectionMatrix * start;`);
        s.fragmentShader=s.fragmentShader.replace('gl_FragColor = vec4( diffuseColor.rgb, alpha );',
          'gl_FragColor = vec4(diffuseColor.rgb,alpha*smoothstep(.22,2.4,1./gl_FragCoord.w));');
      };
    }
    const line=new LineSegments2(geo,mat);line.computeLineDistances();scene.add(line);lines.push({mat,tunnel,water});
    line.name=`Race${kind}Trace`;
    if(tunnel) {
      const ink=mat.clone();ink.color.set('#38414a');ink.linewidth=3.0;
      const casing=new LineSegments2(geo,ink);casing.renderOrder=1;line.renderOrder=2;
      scene.add(casing);      lines.push({mat:ink,tunnel,water:false});
    }
  }
  return distance=>{
    lamps.visible=night.value>.015 && distance<380;
    if(buoys) buoys.visible=distance<65;
    widthUniform.value=clamp(distance/5.5,.085,1);
    portals(portalScale(distance),distance);
    for(const {mat:m,tunnel,water} of lines) {
      m.opacity=(water?.32*clamp((90-distance)/35,0,1):tunnel?.70*clamp((distance-1.6)/9,0,1):1)*clamp((2000-distance)/900,0,1);
      if(tunnel) m.dashScale=1/clamp(distance/45,1,7);
      m.visible=m.opacity>0;
      m.depthTest=distance<100;
    }
  };
}
