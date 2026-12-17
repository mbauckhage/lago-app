import * as T from 'three';
import { coursePosition, worldXZ } from './flight-path.js';
import { unproject } from './illustration.js';

const sites = {
  castle: ['Schloss Rapperswil',[8.8146,47.2281]], palace: ['Bundeshaus',[7.4443,46.9466]],
  bridge: ['Kapellbrücke',[8.3075,47.0519]], zurich: ['Grossmünster',[8.5438,47.3701]],
  abbey: ['Stiftsbezirk',[9.376,47.4234]], cathedral: ['Kathedrale Lausanne',[6.635,46.5226]],
  camp: ['Camping Tenero',[8.875,46.177]], horn: ['Matterhorn · 4478 m',[7.6586,45.9763]]
};
export const landmarks = Object.values(sites).map(([name,ll])=>({name,xz:worldXZ(ll)}));

function randomSource(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

// Batch repeated parts by their geometry, not by building or tree.
function workshop(cellSize = Infinity) {
  const roof = new T.Shape();
  roof.moveTo(-.5, 0); roof.lineTo(.5, 0); roof.lineTo(0, 1); roof.closePath();
  const parts = {
    box: () => new T.BoxGeometry(1,1,1).translate(0,.5,0),
    roof: () => new T.ExtrudeGeometry(roof, { depth: 1, bevelEnabled: false }).translate(0,0,-.5),
    spire: () => new T.ConeGeometry(.5,1,4).rotateY(Math.PI/4).translate(0,.5,0),
    fir: () => new T.LatheGeometry([[.04,0],[.04,.17],[.48,.13],[.23,.47],[.34,.40],[.13,.77],[.22,.69],[0,1]]
      .map(([r,h])=>new T.Vector2(r,h)),6),
    drum: () => new T.CylinderGeometry(.5,.52,1,12).translate(0,.5,0),
    dome: () => new T.SphereGeometry(.5,16,8,0,Math.PI*2,0,Math.PI/2).scale(1,2,1),
    crown: () => new T.IcosahedronGeometry(.5,0).translate(0,.5,0)
  };
  const batches = new Map(), frame = new T.Object3D(), item = new T.Object3D();
  function base(x,y,z,angle=0,scale=1) {
    frame.position.set(x,y,z); frame.rotation.y=angle; frame.scale.setScalar(scale); frame.updateMatrix();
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
    const material = new T.MeshLambertMaterial({ flatShading: true }), templates=new Map();
    for (const {type,items} of batches.values()) {
      if (!templates.has(type)) templates.set(type,parts[type]());
      const mesh = new T.InstancedMesh(templates.get(type),material,items.length);
      items.forEach(([matrix,color],i) => { mesh.setMatrixAt(i,matrix); mesh.setColorAt(i,new T.Color(color)); });
      mesh.computeBoundingSphere();
      mesh.castShadow=true;
      root.add(mesh);
    }
    return root;
  }
  return { base,part,finish };
}

export function scenery(field, places, course, small) {
  const { base,part,finish } = workshop(), rand = randomSource(7921);
  const stone = '#e8d9ae', white = '#f2e7cb', tile = '#aa503a', slate = '#53656b', copper = '#71a298';
  const set = (ll,angle,scale=1) => {
    const [x,z] = worldXZ(ll);
    base(x,field.at(x,z),z,angle,scale);
  };
  const house = (x,z,w,h,d,wall,cap) => {
    part('box',x,0,z,w,h,d,wall);
    part('roof',x,h,z,w*1.14,w*.46,d*1.1,cap);
  };
  function tower(x,z,w,h,top,color=tile) {
    part('box',x,0,z,w,h,w,white);
    part('box',x,h*.72,z+w*.51,w*.19,h*.15,.025,slate);
    part('spire',x,h,z,w*1.64,top,w*1.64,color);
  }
  // Distinct silhouettes: Rapperswil's three unequal towers and enclosed palas.
  set(sites.castle[1],-.55,.74);
  part('box',0,-.11,0,.7,.17,1.3,'#9b987c');
  house(0,-.15,.42,.55,1.05,stone,tile);
  part('box',.24,0,.03,.12,.43,.84,stone);
  tower(-.22,-.62,.31,.9,.42); tower(.28,.42,.32,.72,.36); tower(-.25,.4,.32,1.07,.51);
  for (const z of [-.49,-.29,-.09,.11]) {
    part('box',.215,.31,z,.015,.11,.055,slate);
    part('box',-.215,.31,z,.015,.11,.055,slate);
  }
  const [startX,startZ]=coursePosition(course,0),[runX,runZ]=coursePosition(course,.0004);
  base(startX,field.at(startX,startZ)+.04,startZ,-Math.atan2(runZ-startZ,runX-startX));
  for (const z of [-.22,.22]) part('box',0,0,z,.026,.29,.026,slate);
  for (let i=0;i<8;i++) for (let j=0;j<2;j++) {
    part('box',0,.23+j*.055,-.1925+i*.055,.035,.055,.055,(i+j)%2?slate:white);
  }
  // Federal Palace: domed central block, lantern, colonnade and two parliamentary wings.
  set(sites.palace[1],.15);
  part('box',0,0,0,1.8,.34,.61,stone);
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
  for (const ll of [[10.096,46.762],[9.884,46.856]]) {
    set(ll,-.55); part('box',0,0,0,.75,.1,.46,slate);
    part('box',-.29,.1,0,.15,.43,.46,stone); part('box',.29,.1,0,.15,.43,.46,stone);
    part('box',0,.53,0,.74,.14,.47,stone);
  }

  const roadCells=new Set();
  const cell=(x,z)=>Math.round(x/.32)+','+Math.round(z/.32);
  for (const point of course.path) {
    const [x,z]=worldXZ(unproject(point));
    for (const dx of [-.16,.16]) for (const dz of [-.16,.16]) roadCells.add(cell(x+dx,z+dz));
  }
  for (const p of places.filter(p => ['Rapperswil','Bern','Luzern','Lausanne','Zürich','St. Gallen','Scuol','Sent','Fiesch','Tenero'].includes(p.name))) {
    const [cx,cz] = p.xz;
    for (let i=0;i<42;i++) {
      const r=.8+rand()*2.2, a=rand()*Math.PI*2, x=cx+Math.cos(a)*r, z=cz+Math.sin(a)*r*.62;
      if (field.land(x,z)!==2 || roadCells.has(cell(x,z))) continue;
      base(x,field.at(x,z),z,Math.round(a*2)/2);
      house(0,0,.11+rand()*.16,.10+rand()*.16,.16+rand()*.2,rand()>.5?white:stone,rand()>.45?tile:slate);
    }
  }
  const trees=workshop(24), forest = ['#385e49','#466c4c','#405f4e','#58724c','#678058'];
  for (let i=0;i<(small ? 9500 : 21000);i++) {
    const x=field.left+rand()*(field.right-field.left), z=field.top+rand()*(field.bottom-field.top);
    if (field.land(x,z)!==3) continue;
    const altitude=field.at(x,z), conifers=altitude>1.8 || rand()>.62;
    for (let j=0;j<4;j++) {
      const px=x+(rand()-.5)*.55, pz=z+(rand()-.5)*.55;
      if (field.land(px,pz)!==3 || roadCells.has(cell(px,pz))) continue;
      const h=.09+rand()*.16;
      trees.base(px,field.at(px,pz)-.013,pz,rand()*6);
      if (!conifers) trees.part('box',0,0,0,h*.095,h*.33,h*.095,'#695b45');
      trees.part(conifers?'fir':'crown',0,conifers?0:h*.2,0,h*.76,h*.92,h*.76,forest[Math.floor(rand()*forest.length)]);
    }
  }
  return {built:finish(),forest:trees.finish()};
}

export function vehicles(course, field, groups) {
  const {base,part,finish} = workshop();
  for (const {progress,riders} of groups) {
    const [x,z]=coursePosition(course,progress);
    const [ax,az]=coursePosition(course,Math.max(0,progress-.00012));
    const [bx,bz]=coursePosition(course,Math.min(1,progress+.00012));
    const a=-Math.atan2(bz-az,bx-ax), rail=progress>=course.railStart && progress<=course.railEnd;
    const water=progress>0 && progress<course.waterEnd, y=field.at(x,z)+.085;
    base(x,y,z,a);
    if (rail) {
      part('box',.32,0,0,.96,.22,.34,'#bd493b'); part('box',.59,.22,0,.35,.18,.32,'#d95d49');
      part('box',.6,.29,.16,.22,.08,.02,'#314958');
    }
    riders.slice(0,4).forEach(({color},i) => {
      const lane=(i-(Math.min(riders.length,4)-1)/2)*.24;
      const px=x+Math.sin(a)*lane,pz=z+Math.cos(a)*lane;
      base(px,rail ? y+.24 : field.at(px,pz)+.084,pz,a);
      part('box',0,0,0,.42,.105,.2,water?'#eee5cf':color);
      part('box',-.03,.105,0,.2,.08,.16,water?color:'#314655');
      if (!water) for (const px of [-.15,.15]) for (const pz of [-.1,.1]) part('box',px,-.015,pz,.085,.085,.048,'#1b262d');
    });
  }
  return finish();
}
