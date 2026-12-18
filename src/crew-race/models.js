import * as T from 'three';
import { coursePosition, worldXZ } from './flight-path.js';
import { basis, radians, surfacePoint, wrap } from './geodesy.js';
import { facadeMaterial } from './night-lights.js';
import { surveyedTown,touchesSurvey } from './rapperswil-data.js';
import { carHeight,carLength,carWidth,roadLeg } from './race-road.js';

const sites = {
  castle: ['Schloss Rapperswil',[8.8146,47.2272]], palace: ['Bundeshaus',[7.4443,46.9466]],
  bridge: ['Kapellbrücke',[8.3075,47.0519]], zurich: ['Grossmünster',[8.5438,47.3701]],
  abbey: ['Stiftsbezirk',[9.376,47.4234]], cathedral: ['Kathedrale Lausanne',[6.635,46.5226]],
  camp: ['Camping Tenero',[8.875,46.177]], horn: ['Matterhorn · 4478 m',[7.6586,45.9763]]
};
export const landmarks = Object.entries(sites).map(([key,[name,ll]])=>({
  name,xz:worldXZ(ll),reach:key==='horn'?52:22,height:key==='horn'?.08:key==='castle'?.025:.16
}));

function randomSource(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

function hull() {
  const outline=[[.5,0],[.22,.5],[-.5,.4],[-.5,-.4],[.22,-.5]],n=outline.length;
  const vertices=[...outline.flatMap(([x,z])=>[x*.86,0,z*.64]),...outline.flatMap(([x,z])=>[x,1,z])],faces=[];
  for(let i=0;i<n;i++) {
    const j=(i+1)%n;
    faces.push(i,i+n,j,j,i+n,j+n);
    if(i>0&&i<n-1) faces.push(0,i,i+1,n,n+i+1,n+i);
  }
  const mesh=new T.BufferGeometry();
  mesh.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  mesh.setIndex(faces);mesh.computeVertexNormals();
  return mesh;
}

// Batch repeated parts by their geometry, not by building or tree.
function workshop(cellSize = Infinity,kit=null) {
  const roof = new T.Shape();
  roof.moveTo(-.5, 0); roof.lineTo(.5, 0); roof.lineTo(0, 1); roof.closePath();
  const parts = {
    box: () => new T.BoxGeometry(1,1,1).translate(0,.5,0),
    hull,
    roof: () => new T.ExtrudeGeometry(roof, { depth: 1, bevelEnabled: false }).translate(0,0,-.5),
    spire: () => new T.ConeGeometry(.5,1,4).rotateY(Math.PI/4).translate(0,.5,0),
    fir: () => new T.LatheGeometry([[.04,0],[.04,.17],[.48,.13],[.23,.47],[.34,.40],[.13,.77],[.22,.69],[0,1]]
      .map(([r,h])=>new T.Vector2(r,h)),6),
    drum: () => new T.CylinderGeometry(.5,.52,1,12).translate(0,.5,0),
    dome: () => new T.SphereGeometry(.5,16,8,0,Math.PI*2,0,Math.PI/2).scale(1,2,1),
    crown: () => new T.IcosahedronGeometry(.5,0).translate(0,.5,0)
  };
  const batches = new Map(), frame = new T.Object3D(), item = new T.Object3D();
  function base(x,y,z,angle=0,scale=1,tangent=null) {
    frame.position.set(x,y,z);frame.rotation.set(0,angle,0);
    if(tangent) frame.quaternion.premultiply(tangent);
    frame.scale.setScalar(scale); frame.updateMatrix();
  }
  function part(type, x,y,z, w,h,d, color, angle=0) {
    const key=`${type}:${Math.floor(frame.position.x/cellSize)}:${Math.floor(frame.position.z/cellSize)}`;
    let batch = batches.get(key);
    if (!batch) { batch = {type,items:[]}; batches.set(key,batch); }
    item.position.set(x,y,z); item.scale.set(w,h,d); item.rotation.y=angle; item.updateMatrix();
    batch.items.push([new T.Matrix4().multiplyMatrices(frame.matrix,item.matrix),color]);
  }
  function finish() {
    const root = new T.Group();
    const material=kit?.material??new T.MeshLambertMaterial({flatShading:true}),templates=kit?.templates??new Map();
    for (const {type,items} of batches.values()) {
      const shape=type==='facade'?'box':type;
      if (!templates.has(shape)) templates.set(shape,parts[shape]());
      const mesh = new T.InstancedMesh(templates.get(shape),type==='facade'?kit.facade:material,items.length);
      items.forEach(([matrix,color],i) => { mesh.setMatrixAt(i,matrix); mesh.setColorAt(i,new T.Color(color)); });
      mesh.computeBoundingSphere();
      mesh.castShadow=true;
      root.add(mesh);
    }
    return root;
  }
  return { base,part,finish };
}

export function scenery(field,network,night) {
  const {base,part,finish}=workshop(Infinity,{facade:facadeMaterial(night)});
  const stone = '#e8d9ae', white = '#f2e7cb', tile = '#aa503a', slate = '#53656b', copper = '#71a298';
  const set = (ll,angle,scale=1) => {
    const [x,z] = worldXZ(ll);
    base(x,field.at(x,z),z,angle,scale*.32);
  };
  const house = (x,z,w,h,d,wall,cap) => {
    part('facade',x,0,z,w,h,d,wall);
    part('roof',x,h,z,w*1.14,w*.46,d*1.1,cap);
  };
  function tower(x,z,w,h,top,color=tile) {
    part('facade',x,0,z,w,h,w,white);
    part('box',x,h*.72,z+w*.51,w*.19,h*.15,.025,slate);
    part('spire',x,h,z,w*1.64,top,w*1.64,color);
  }
  const start=network.position(0),run=network.position(.0004);
  const heading=-Math.atan2(run.z-start.z,run.x-start.x),span=.009,rise=.011,check=span/8;
  const ground=z=>field.at(start.x+Math.sin(heading)*z,start.z+Math.cos(heading)*z);
  const grade=Math.max(ground(-span/2),ground(span/2));
  base(start.x,grade,start.z,heading);
  for (const z of [-span/2,span/2]) {
    const foot=ground(z)-grade;
    part('box',0,foot,z,.00042,rise-check*.5-foot,.00042,slate);
  }
  for (let i=0;i<8;i++) for (let j=0;j<2;j++) {
    part('box',0,rise-(2-j)*check,-span/2+(i+.5)*check,.00056,check,check,(i+j)%2?slate:white);
  }
  // Federal Palace: domed central block, lantern, colonnade and two parliamentary wings.
  set(sites.palace[1],.15);
  part('facade',0,0,0,1.8,.34,.61,stone);
  for (const x of [-.71,.71]) {
    part('box',x,.34,0,.4,.18,.6,white); part('spire',x,.52,0,.6,.18,.87,copper);
  }
  part('box',0,.34,0,.74,.22,.77,stone); part('drum',0,.56,0,.48,.16,.48,white);
  part('dome',0,.72,0,.58,.34,.58,copper); part('drum',0,1.06,0,.1,.13,.1,stone);
  part('spire',0,1.19,0,.14,.12,.14,copper);
  for (const x of [-.24,-.08,.08,.24]) part('drum',x,0,.39,.066,.36,.066,white);
  // Chapel Bridge and the octagonal Wasserturm.
  set(sites.bridge[1],-.8);
  part('box',0,.13,0,.18,.08,1.62,'#927048'); part('roof',0,.34,0,.27,.15,1.68,tile);
  for (const z of [-.7,-.35,0,.35,.7]) for (const x of [-.08,.08]) part('box',x,-.12,z,.035,.47,.045,'#785941');
  part('drum',.18,0,.31,.32,.57,.32,stone); part('spire',.18,.57,.31,.53,.27,.53,tile);
  for (const style of ['zurich','abbey','cathedral']) {
    set(sites[style][1],.25);
    house(0,0,.42,.48,1.05,white,slate);
    if (style === 'cathedral') {
      tower(-.18,.35,.28,.8,.46,slate); tower(0,-.27,.23,.95,.58,slate);
    } else for (const x of [-.24,.24]) {
      tower(x,.4,.26,.88,.22,style === 'abbey' ? copper : slate);
      if (style === 'abbey') part('dome',x,.89,.4,.36,.16,.36,copper);
    }
  }
  set(sites.camp[1],-.45);
  part('box',0,0,0,.52,.24,.21,'#c9533c'); part('box',0,.24,0,.51,.07,.22,white);
  for (const x of [-.14,0,.15]) part('box',x,.13,.107,.095,.075,.015,'#385763');
  for (const x of [-.36,.41,.69]) part('roof',x,0,-.34,.19,.15,.25,'#d7ad64');
  return finish();
}

function closeBuildings(footprints,field,night) {
  const vertices=[],colors=[],uv=[];
  const wall=new T.Color('#e3d3b6'),cap=new T.Color('#aa7864');
  let corners=0;
  function tri(a,b,c,color,coords=[0,-1,0,-1,0,-1]) {vertices.push(...a,...b,...c);uv.push(...coords);for(let i=0;i<3;i++) colors.push(color.r,color.g,color.b);}
  for(const {rings,h} of footprints) {
    corners+=rings.reduce((sum,r)=>sum+r.length,0);
    if(corners>6500) break;
    const poly=rings.map(r=>r.map(([x,y])=>new T.Vector2(x*360-180,Math.atan(Math.sinh(Math.PI*(1-2*y)))/radians)));
    const bottom=[],top=[];
    let high=-Infinity;
    for(const ring of poly) for(const p of ring) {
      const z=field.height(p.x,p.y);high=Math.max(high,z);bottom.push(surfacePoint(p.x,p.y,z-.002));
    }
    for(const ring of poly) for(const p of ring) top.push(surfacePoint(p.x,p.y,high+h/1000));
    let offset=0;
    for(const ring of poly) {
      for(let j=0;j<ring.length;j++) {
        const a=offset+j,b=offset+(j+1)%ring.length,w=Math.hypot(...bottom[a].map((v,i)=>v-bottom[b][i])),hh=h/1000;
        tri(bottom[a],bottom[b],top[b],wall,[0,0,w,0,w,hh]);tri(bottom[a],top[b],top[a],wall,[0,0,w,hh,0,hh]);
      }
      offset+=ring.length;
    }
    for(const [a,b,c] of T.ShapeUtils.triangulateShape(poly[0],poly.slice(1))) tri(top[a],top[b],top[c],cap);
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.computeVertexNormals();
  const mesh=new T.Mesh(g,facadeMaterial(night,true));
  mesh.castShadow=true;return mesh;
}

export function worldSymbols(scene,field,course,invalidate,small,night,network) {
  const root=new T.Group();scene.add(root);
  const kit={material:new T.MeshLambertMaterial({flatShading:true}),facade:facadeMaterial(night),templates:new Map()};
  const forest=['#406c58','#557b60','#678963','#74986d','#4d785b'];
  const walls=['#e3cfac','#e0c3a0','#ede0bb','#d8b49a'],roofs=['#b67052','#bd795a','#8e8176','#a25e48'];
  const cell=(x,z)=>Math.round(x/.20)+','+Math.round(z/.20), lane=new Set(), cache=new Map();
  const degrees=.026,reach=2;
  let lastRevision=0,lastCell='',mapped=null,mesh;
  function create(i,j,nx) {
    const west=i/nx*360-180,south=j*degrees-90,span=360/nx;
    const mid=[west+span*.5,south+degrees*.5],b=basis(...mid);
    const tangent=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(
      new T.Vector3(...b.east),new T.Vector3(...b.up),new T.Vector3(...b.north).negate()));
    const rand=randomSource(1+(i*11383+j*7351)%2147483629),batch=workshop(Infinity,kit);
    const size=small?8:11,rotation=rand()*Math.PI,alpine=mid[0]>5&&mid[0]<11&&mid[1]>45&&mid[1]<49;
    function stand(lon,lat,ang) {
      const el=field.height(lon,lat);
      const position=surfacePoint(lon,lat,el-.005);
      if(alpine && lane.has(cell(position[0],position[2]))) return false;
      batch.base(...position,ang,1,tangent);return true;
    }
    for(let v=0;v<size;v++) for(let u=0;u<size;u++) {
      const lon=west+(u+.25+.5*rand())*span/size,lat=south+(v+.25+.5*rand())*degrees/size;
      const zone=field.cover(lon,lat);
      if(zone===3||zone===4) {
        const fir=zone===3 && (field.height(lon,lat)>1.55||rand()>.4);
        for(let k=0;k<4;k++) {
          const x=lon+(rand()-.5)*span/size*.64,y=lat+(rand()-.5)*degrees/size*.64;
          if(field.surveyRoof(x,y)) continue;
          if(!stand(x,y,rand()*6)) continue;
          const h=(.048+rand()*.068)*(surveyedTown(x,y) ? .24 : 1),col=forest[Math.floor(rand()*forest.length)];
          if(!fir) batch.part('box',0,0,0,h*.10,h*.30,h*.10,'#7c715d');
          batch.part(fir?'fir':'crown',0,fir?0:h*.23,0,h*.74,h*.90,h*.78,col);
        }
      } else if(!mapped && (zone===6 || (zone===5 && rand()<.025)) && !touchesSurvey(lon-.0013,lat-.0009,lon+.0013,lat+.0009)) {
        if(!stand(lon,lat,rotation+Math.floor(rand()*2)*Math.PI/2)) continue;
        const w=.033+rand()*.043,d=w*(1.1+rand()),h=.035+rand()*.064;
        batch.part('facade',0,0,0,w,h,d,walls[Math.floor(rand()*4)]);
        batch.part('roof',0,h,0,w*1.1,w*.38,d*1.04,roofs[Math.floor(rand()*4)]);
      }
    }
    return batch.finish();
  }
  function discard(group) {root.remove(group);group.traverse(o=>{if(o.isInstancedMesh) o.dispose();});}
  function setCourse(end,road) {
    lane.clear();
    const tip=network.position(end);
    for(let i=0;i<network.points.length-1 && course.progressAtIndex(i)<end;i++) {
      if(network.covered[i]||network.covered[i+1]) continue;
      const [x,z]=network.points[i],[u,v]=course.progressAtIndex(i+1)<=end?network.points[i+1]:[tip.x,tip.z];
      const onRoad=i>=course.dockIndex&&(i<course.railStartIndex||i>=course.railEndIndex);
      if(!onRoad||course.localRoad(i)) {
        for(const dx of [-.1,.1]) for(const dz of [-.1,.1]) lane.add(cell(x+dx,z+dz));
        continue;
      }
      const width=road.halfWidth(course.progressAtIndex(i))+.08;
      const dx=u-x,dz=v-z,d2=dx*dx+dz*dz;
      // Include a symbol's footprint and the half-diagonal of its grid cell.
      const reach=width+Math.SQRT2*.10;
      for(let a=Math.ceil((Math.min(x,u)-reach)/.20);a<=Math.floor((Math.max(x,u)+reach)/.20);a++)
        for(let b=Math.ceil((Math.min(z,v)-reach)/.20);b<=Math.floor((Math.max(z,v)+reach)/.20);b++) {
          const wx=a*.20-x,wz=b*.20-z,t=d2?Math.min(1,Math.max(0,(wx*dx+wz*dz)/d2)):0;
          if((wx-t*dx)**2+(wz-t*dz)**2<=reach**2) lane.add(`${a},${b}`);
        }
    }
    for(const g of cache.values()) discard(g);cache.clear();lastCell='';
  }
  function update(ll,range,revision,footprints) {
    if(lastRevision!==revision || Boolean(mapped)!==Boolean(footprints)) {for(const g of cache.values()) discard(g);cache.clear();lastCell='';}
    if(mapped!==footprints || lastRevision!==revision) {
      if(mesh) {scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();mesh=null;}
      mapped=footprints;
      if(mapped) {mesh=closeBuildings(mapped,field,night);scene.add(mesh);}
    }
    lastRevision=revision;
    root.visible=range<64;if(!root.visible) return;
    const j0=Math.floor((ll[1]+90)/degrees), wants=[];
    const cellKey=`${j0}/${Math.floor(ll[0]/degrees*3)}`;
    if(lastCell===cellKey) return false;
    for(let offset=-reach;offset<=reach;offset++) {
      const j=j0+offset,lat=(j+.5)*degrees-90;
      if(Math.abs(lat)>89.9) continue;
      const nx=Math.max(12,Math.round(360*Math.cos(lat*radians)/degrees)),i0=Math.floor((ll[0]+180)*nx/360);
      for(let dx=-reach;dx<=reach;dx++) {
        const i=wrap(i0+dx,nx);wants.push({i,j,nx,key:`${i}/${j}`,d:dx*dx+offset*offset});
      }
    }
    let built=0,incomplete=false;
    for(const g of root.children) g.visible=false;
    for(const {i,j,nx,key} of wants.sort((a,b)=>a.d-b.d)) {
      let g=cache.get(key);
      if(!g) {
        if(built>=3) {incomplete=true;invalidate();continue;}
        built++;g=create(i,j,nx);root.add(g);cache.set(key,g);
      }
      g.visible=true;
    }
    if(cache.size>70) for(const [key,g] of cache) if(!g.visible) {discard(g);cache.delete(key);if(cache.size<=50) break;}
    if(!incomplete) lastCell=cellKey;
    return built>0;
  }
  return {update,setCourse,dispose(){for(const g of cache.values()) discard(g);for(const g of kit.templates.values()) g.dispose();kit.material.dispose();kit.facade.dispose();}};
}

export function boatPosition(course,field,progress) {
  const berth=.036/course.lengthKm,step=.012/course.lengthKm;
  const p=Math.max(berth,Math.min(progress,course.waterEnd-berth));
  const [x,z]=coursePosition(course,p),[ax,az]=coursePosition(course,p-step),[bx,bz]=coursePosition(course,p+step);
  return {x,z,y:field.at(x,z),heading:-Math.atan2(bz-az,bx-ax),water:true};
}

export function vehicles(course, field, groups,road) {
  const {base,part,finish} = workshop();
  for (const {progress,riders,position} of groups) {
    const {x,z,bore,y:floor}=position;
    const count=Math.min(riders.length,4);
    if(progress<course.waterEnd) {
      const {x,z,heading}=position.water?position:boatPosition(course,field,progress);
      riders.slice(0,count).forEach(({color},i)=>{
        const lane=(i-(count-1)/2)*.004,px=x+Math.sin(heading)*lane,pz=z+Math.cos(heading)*lane;
        base(px,field.at(px,pz),pz,heading,1.5);
        part('hull',0,-.00017,0,.005,.00066,.00172,'#eae2ca');
        part('box',-.00033,.00049,0,.00096,.00025,.00124,color);
        part('box',-.00060,.00074,0,.00018,.00033,.00124,color);
        part('box',.00063,.00049,0,.00026,.00018,.00068,'#304958');
      });
      continue;
    }
    if(roadLeg(course,progress)) {
      riders.slice(0,count).forEach(({color},i)=>{
        const p=road.stagger(progress,i,count),row=road.sample(p),w=Math.hypot(row.sx,row.sz),lane=w*.46;
        const bank=bore?0:(row.right-row.left)/(2*w);
        const forward=new T.Vector3(row.dx,row.grade,row.dz).normalize();
        const up=new T.Vector3(-row.dz,bank,row.dx).cross(forward).normalize();
        const lateral=new T.Vector3().crossVectors(forward,up);
        const rotation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(forward,up,lateral));
        const bed=bore?row.boreFloor+.012:(row.left+row.right)/2+lane*bank;
        base(row.x+lane*lateral.x,bed,row.z+lane*lateral.z,0,1,rotation);
        part('box',0,.00029,0,carLength,.00066,.00188,color);
        part('box',-.00025,.00095,0,.00237,carHeight-.00095,.00166,'#314655');
        for(const axle of [-.00148,.00148]) for(const side of [-1,1])
          part('box',axle,0,side*(carWidth-.00024)/2,.00068,.00068,.00024,'#1b262d');
      });
      continue;
    }
    const [ax,az]=coursePosition(course,Math.max(0,progress-.00012));
    const [bx,bz]=coursePosition(course,Math.min(1,progress+.00012));
    const y=floor+(bore ? .016 : .085),a=-Math.atan2(bz-az,bx-ax);
    base(x,y,z,a,.5);
    const length=count*.39+.06,cab=length*.5+.19;
    part('box',0,.055,0,length,.074,.26,'#983c31');
    part('box',0,.129,0,length,.018,.24,'#baa888');
    part('box',cab,.06,0,.35,.19,.28,'#b74738');
    part('box',cab+.014,.25,0,.27,.11,.26,'#344e5b');
    part('box',cab+.014,.36,0,.30,.027,.29,'#e1c4a4');
    for(const side of [-1,1]) {
      part('box',0,.143,side*.124,length,.016,.018,'#e7bb72');
      part('box',cab+.178,.17,side*.095,.014,.036,.042,'#ffdea0');
      for(const axle of [-length*.37,length*.37,cab]) part('box',axle,.012,side*.095,.085,.065,.044,'#263238');
    }
    riders.slice(0,count).forEach(({color},i) => {
      const along=(i-(count-1)/2)*.195;
      base(x+Math.cos(a)*along,y+.08,z-Math.sin(a)*along,a,.41);
      part('box',0,0,0,.42,.105,.2,color);
      part('box',-.03,.105,0,.2,.08,.16,'#314655');
      for (const px of [-.15,.15]) for (const pz of [-.1,.1]) part('box',px,-.015,pz,.085,.085,.048,'#1b262d');
    });
  }
  return finish();
}
