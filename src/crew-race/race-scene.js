import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { countryRings, project } from './illustration.js';
import { buildCourse, buildRelief, heightField, texture } from './landscape.js';
import { landmarks, scenery, vehicles } from './models.js';
import { clamp, coursePosition, ease, flightAt, lonLat, makeFlightPlan, nearestPlace, occupiedPositions, retimeFlight, worldXZ } from './flight-path.js';

function release(root) {
  const geometries = new Set(), materials = new Set(), maps = new Set();
  root.traverse(o => {
    if (o.geometry) geometries.add(o.geometry);
    if (o.material) materials.add(o.material);
    if (o.isInstancedMesh) o.dispose();
  });
  for (const m of materials) { if (m.map) maps.add(m.map); if (m.alphaMap) maps.add(m.alphaMap); m.dispose(); }
  for (const t of maps) t.dispose();
  for (const g of geometries) g.dispose();
}

function orbitObjects(image,cloudImage) {
  const orbit = new T.Group(), radius = 6371;
  const earth = new T.Mesh(new T.SphereGeometry(radius,112,64),new T.MeshLambertMaterial({ map:texture(image), fog:false }));
  const [lon,lat] = lonLat(0,0).map(T.MathUtils.degToRad);
  const sl=Math.sin(lon), cl=Math.cos(lon), sp=Math.sin(lat), cp=Math.cos(lat);
  earth.quaternion.setFromRotationMatrix(new T.Matrix4().set(-sl,0,-cl,0, cp*cl,sp,-cp*sl,0, sp*cl,-cp,-sp*sl,0, 0,0,0,1));
  earth.position.y=-radius;
  orbit.add(earth);
  const mask=new T.Texture(cloudImage);mask.needsUpdate=true;
  const weather=new T.Mesh(new T.SphereGeometry(radius*1.0018,100,54), new T.MeshLambertMaterial({
    color:'#fffdf0', alphaMap:mask,transparent:true,opacity:.87,depthWrite:false,fog:false
  }));
  weather.position.copy(earth.position);weather.quaternion.copy(earth.quaternion);orbit.add(weather);
  const air = new T.Mesh(new T.SphereGeometry(radius*1.013,100,54), new T.ShaderMaterial({
    side:T.BackSide, transparent:true, depthWrite:false, blending:T.AdditiveBlending,
    vertexShader:`varying vec3 n; varying vec3 v; void main(){vec4 p=modelViewMatrix*vec4(position,1.); n=normalMatrix*normal; v=-p.xyz; gl_Position=projectionMatrix*p;}`,
    fragmentShader:`varying vec3 n; varying vec3 v; void main(){float rim=pow(clamp(1.+dot(normalize(n),normalize(v)),0.,1.),5.);
      gl_FragColor=vec4(.22,.62,1.,rim*.85);}`
  }));
  air.position.y=-radius; orbit.add(air);
  const stars=[];
  let seed=921;
  const random=() => (seed=seed*16807%2147483647)/2147483647;
  for (let i=0;i<3800;i++) {
    const theta=random()*Math.PI*2, y=random()*2-1, r=Math.sqrt(1-y*y);
    stars.push(44000*r*Math.cos(theta),44000*y-radius,44000*r*Math.sin(theta));
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(stars,3));
  orbit.add(new T.Points(geo,new T.PointsMaterial({color:'#cfdfeb', size:1.55, sizeAttenuation:false, fog:false})));
  return orbit;
}

function cloudBank(home) {
  const cloud=new T.Group(), canvas=document.createElement('canvas');
  canvas.width=256;canvas.height=160;
  const ctx=canvas.getContext('2d');
  let seed=567;
  const rand=()=>(seed=seed*16807%2147483647)/2147483647;
  for (let i=0;i<72;i++) {
    const a=rand()*Math.PI*2, r=Math.sqrt(rand()), x=128+Math.cos(a)*r*76, y=82+Math.sin(a)*r*35, s=12+rand()*38;
    const grad=ctx.createRadialGradient(x,y,0,x,y,s);
    grad.addColorStop(0,'rgba(250,248,237,.63)');grad.addColorStop(.48,'rgba(227,235,231,.32)');grad.addColorStop(1,'rgba(205,225,230,0)');
    ctx.fillStyle=grad;ctx.fillRect(x-s,y-s,2*s,2*s);
  }
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const material=new T.SpriteMaterial({map,transparent:true,opacity:.8,depthWrite:false, fog:false});
  for (let i=0;i<28;i++) {
    const puff=new T.Sprite(material), scale=8+rand()*28;
    puff.position.set(home.x+(rand()-.5)*68,9+rand()*39,home.z+(rand()-.38)*63);
    puff.scale.set(scale,scale*.49,1);
    cloud.add(puff);
  }
  return cloud;
}

export function createRaceScene(canvas, surface, images, course, places, { onView, onLost }) {
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
  const scene=new T.Scene(), stage=new T.Group();
  const camera=new T.PerspectiveCamera(43,1,.035,70000);
  const controls=new OrbitControls(camera,surface);
  controls.enableDamping=false;
  controls.screenSpacePanning=false;
  controls.minPolarAngle=.06;controls.maxPolarAngle=Math.PI*.405;
  controls.minDistance=4.2;controls.rotateSpeed=.62;controls.panSpeed=.75;controls.zoomSpeed=.84;
  controls.listenToKeyEvents(canvas);
  let frame=0, dead=false, active=false, playing=false, clock=0, last=0, lastUI=-Infinity;
  let width=1,height=1, density=1, slowFrames=0, slowSum=0;
  let groups=[],plan=makeFlightPlan([]),fleet, focusId=null, viewMode='overview', overviewDistance=300;
  const small=canvas.clientWidth<700 || matchMedia('(pointer: coarse)').matches;
  const field=heightField(images[0],small?2:1);
  const [hx,hz]=coursePosition(course,0), home=new T.Vector3(hx,field.at(hx,hz)+.35,hz);
  const overview=new T.Vector3(-3,1,1), overhead=new T.Vector3(.05,.92,.4).normalize();
  const boundary=countryRings[0].filter((_,i)=>i%6===0).map(ll=>{
    const [x,z]=worldXZ(ll);return new T.Vector3(x,field.at(x,z),z);
  });
  const pointer=new T.Vector3(), spot=new T.Vector3(), eye=new T.Vector3();
  const typeMeasure=document.createElement('canvas').getContext('2d');
  const orbit=orbitObjects(images[3],images[4]), clouds=cloudBank(home);
  scene.add(stage,orbit,clouds,new T.HemisphereLight('#fff8e4','#92a2a3',1.52));
  const sun=new T.DirectionalLight('#fff2d6',1.75);
  const lightOffset=new T.Vector3(-62,95,43);
  sun.position.copy(lightOffset);scene.add(sun,sun.target);
  renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;
  sun.castShadow=true;sun.shadow.mapSize.setScalar(small?512:1024);
  Object.assign(sun.shadow.camera,{left:-17,right:17,top:17,bottom:-17,near:1,far:170});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias=-.00035;sun.shadow.normalBias=.022;sun.shadow.intensity=.48;
  const grid=new T.GridHelper(740,74,'#45616b','#45616b');
  grid.position.y=-2.34; grid.material.transparent=true;grid.material.opacity=.075;stage.add(grid);
  const fog=new T.FogExp2('#a6babb',.00135);
  const relief=buildRelief(stage,field,images,Math.min(4,renderer.capabilities.getMaxAnisotropy()),schedule,small);
  const trace=buildCourse(stage,course,field);
  const models=scenery(field,places,course,small);
  stage.add(models.built,models.forest);
  const abort=new AbortController();
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();onLost();
  },{signal:abort.signal});

  function fit() {
    const right=new T.Vector3().crossVectors(camera.up,overhead).normalize();
    const up=new T.Vector3().crossVectors(overhead,right);
    const tan=Math.tan(T.MathUtils.degToRad(camera.fov*.5));
    overviewDistance=Math.max(...boundary.map(p=>{
      pointer.copy(p).sub(overview);
      return pointer.dot(overhead)+Math.max(Math.abs(pointer.dot(right))/(tan*camera.aspect*.91),Math.abs(pointer.dot(up))/(tan*.71));
    }));
    controls.maxDistance=overviewDistance*1.65;
  }
  function region() {
    stage.visible=true;orbit.visible=false;clouds.visible=false;
    camera.near=.04;camera.far=2400;
    scene.fog=fog;
  }
  function applyCamera() {
    camera.position.copy(eye);
    controls.target.copy(spot);
    camera.lookAt(spot);
  }
  function overviewPose() {
    spot.copy(overview);
    eye.copy(overview).addScaledVector(overhead,overviewDistance);
  }
  function trackPose(p, factor=1) {
    const [x,z]=coursePosition(course,p);
    const [ax,az]=coursePosition(course,clamp(p-.004,0,1)), [bx,bz]=coursePosition(course,clamp(p+.004,0,1));
    const distance=Math.max(2,Math.hypot(bx-ax,bz-az));
    spot.set(x,field.at(x,z)+.26,z);
    eye.set(x+(3.6-3.1*(bx-ax)/distance)*factor,spot.y+7.7*factor,z+(10.1-3.1*(bz-az)/distance)*factor);
    // Keep an intervening ridge from hiding a kart in a deep valley, not just the camera above ground.
    for (let i=1;i<=30;i++) {
      const t=i/30;
      const ground=field.at(x+(eye.x-x)*t,z+(eye.z-z)*t);
      eye.y=Math.max(eye.y,spot.y+(ground+.07-spot.y)/t+1.1);
    }
  }
  function poseShot(shot) {
    const {kind,t,progress}=shot;
    region();
    let veil=0;
    if (kind==='orbit') {
      const e=ease(t), range=38*Math.pow(19500/38,1-e);
      const bearing=-.38-.87*(1-e), pitch=.8+.23*e;
      eye.set(home.x+range*Math.cos(pitch)*Math.sin(bearing), home.y+range*Math.sin(pitch),
        home.z+range*Math.cos(pitch)*Math.cos(bearing));
      spot.copy(home);spot.y-=6371*(1-ease(clamp(t/.52,0,1)));
      orbit.visible=t<.945; stage.visible=t>.48;clouds.visible=t>.45;
      scene.fog=t>.945?fog:null;
      camera.near=Math.max(.08,range*.00075);camera.far=orbit.visible?72000:2400;
      veil=ease(clamp((t-.8)/.145,0,1))*.93;
    } else if (kind==='arrival') {
      trackPose(0);
      const e=ease(t), pitch=1.03, bear=-.38;
      pointer.set(home.x+38*Math.cos(pitch)*Math.sin(bear),home.y+38*Math.sin(pitch),home.z+38*Math.cos(pitch)*Math.cos(bear));
      eye.lerp(pointer,1-e);spot.lerp(home,1-e);
      clouds.visible=t<.85;veil=(1-ease(clamp(t/.7,0,1)))*.93;
    } else if (kind==='pullback') {
      trackPose(1);
      const e=ease(t);
      spot.lerp(overview,e);
      eye.lerp(pointer.copy(overview).addScaledVector(overhead,overviewDistance),e);
    } else {
      trackPose(progress,kind==='rider'?1-.25*Math.sin(t*Math.PI)**2:1);
    }
    applyCamera();
    return veil;
  }
  function schedule() {
    if (!dead && active && !frame && !document.hidden) frame=requestAnimationFrame(render);
  }
  function manual(mode) {
    playing=false;last=0;lastUI=-Infinity;focusId=null;viewMode=mode;
    region();schedule();
  }
  function reset() {
    manual('overview');overviewPose();applyCamera();schedule();
  }
  function replay() {
    clock=0;last=0;playing=true;focusId=null;lastUI=-Infinity;
    schedule();
  }
  function focus(id) {
    const group=groups.find(g=>g.riders.some(r=>r.id===id));
    if (!group) return;
    manual('focus');focusId=id;trackPose(group.progress,.78);applyCamera();schedule();
  }
  function interrupt() {
    if (playing && ['orbit','arrival'].includes(flightAt(plan,clock).kind)) reset();
    manual('explore');
  }
  controls.addEventListener('start',interrupt);
  controls.addEventListener('change',schedule);
  function zoom(factor) {
    if (playing) interrupt();
    if (viewMode==='overview') viewMode='explore';
    pointer.copy(camera.position).sub(controls.target);
    const length=clamp(pointer.length()*factor,controls.minDistance,controls.maxDistance);
    camera.position.copy(controls.target).add(pointer.setLength(length));
    schedule();
  }
  function updateRows(rows) {
    const old=flightAt(plan,clock);
    groups=occupiedPositions(rows).map(g=>{
      const [x,z]=coursePosition(course,g.progress);
      return {...g,anchor:new T.Vector3(x,field.at(x,z)+.43,z)};
    });
    plan=makeFlightPlan(groups);
    if (playing) clock=retimeFlight(old,plan);
    if (fleet) { stage.remove(fleet);release(fleet); }
    fleet=vehicles(course,field,groups);stage.add(fleet);
    renderer.shadowMap.needsUpdate=true;
    if (focusId!==null) {
      if (rows.some(row=>row.id===focusId)) focus(focusId);
      else reset();
    }
    lastUI=-Infinity;schedule();
  }
  function resize() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    width=canvas.clientWidth;height=canvas.clientHeight;
    density=Math.min(window.devicePixelRatio || 1,small?1.45:1.7,Math.sqrt(1500000/(width*height)));
    renderer.setPixelRatio(density);renderer.setSize(width,height,false);
    camera.aspect=width/height;fit();
    if (!playing && viewMode==='overview') { overviewPose();applyCamera(); }
    lastUI=-Infinity;schedule();
  }
  function render(now) {
    frame=0;
    if (!active || document.hidden || dead) return;
    let veil=0, shot;
    if (playing) {
      const elapsed=last?now-last:0;
      clock+=Math.min(.18,elapsed/1000);last=now;
      if (elapsed>0 && elapsed<400) {
        slowSum+=elapsed;slowFrames++;
        if (slowFrames>=24) {
          if (slowSum/slowFrames>34 && density>.76) {
            density=Math.max(.75,density*.8);renderer.setPixelRatio(density);
          }
          slowFrames=0;slowSum=0;
        }
      }
      shot=flightAt(plan,clock);
      if (shot.kind==='overview') reset();
      else veil=poseShot(shot);
    }
    if (!playing && viewMode==='explore') {
      const t=controls.target;
      const x=clamp(t.x,field.left,field.right),z=clamp(t.z,field.top,field.bottom),y=field.at(x,z)+.26;
      camera.position.add(pointer.set(x-t.x,y-t.y,z-t.z));t.set(x,y,z);
      camera.position.y=Math.max(camera.position.y,field.at(camera.position.x,camera.position.z)+1.2);
      camera.lookAt(t);
    }
    const distance=camera.position.distanceTo(controls.target);
    fog.density=Math.min(.0022,.13/distance);
    if (stage.visible) {
      relief.update(controls.target,distance);
      models.forest.visible=distance<100;
      if (models.forest.visible && sun.target.position.distanceToSquared(controls.target)>1.3) {
        sun.target.position.copy(controls.target);sun.position.copy(controls.target).add(lightOffset);
        renderer.shadowMap.needsUpdate=true;
      }
    }
    trace(distance);
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    renderer.render(scene,camera);
    if (!playing || now-lastUI>60) {
      lastUI=now;
      const kind=playing?shot.kind:viewMode, t=controls.target;
      const place=nearestPlace(places,t.x,t.z);
      const marks=[], labels=[], occupied=[];
      if (!orbit.visible && !clouds.visible) {
        const collision=(l,r,top,bottom)=>occupied.some(box=>l<box[1]+3 && r>box[0]-3 && top<box[3]+3 && bottom>box[2]-3);
        const byPriority=groups.slice().sort((a,b)=>kind==='overview' ? a.riders[0].rank-b.riders[0].rank :
          a.anchor.distanceToSquared(t)-b.anchor.distanceToSquared(t));
        typeMeasure.font=`650 ${width<=600?10:12}px system-ui`;
        for (const g of byPriority) {
          const v=pointer.copy(g.anchor).project(camera);
          if (Math.abs(v.x)>.97 || v.y<-.78 || v.y>.88 || v.z< -1 || v.z>1) continue;
          const x=(v.x+1)*width/2,y=(1-v.y)*height/2;
          const racer=g.riders.find(r=>r.id===focusId) ?? g.riders[0], extra=g.riders.length-1;
          const labelWidth=Math.min(width<=600?94:144,typeMeasure.measureText(racer.name).width)+34+(extra?20:0);
          let compact=false, stem;
          for (const lift of [9,36,63]) {
            if (x<labelWidth/2 || x+labelWidth/2>width || y-lift<24) continue;
            if (!collision(x-labelWidth/2,x+labelWidth/2,y-lift-23,y-lift)) { stem=lift;break; }
          }
          if (!stem) { compact=true;stem=9; }
          const half=compact?10:labelWidth/2;
          occupied.push([x-half,x+half,y-stem-23,y-stem]);
          marks.push({racer,extra,x,y,stem,compact});
        }
        typeMeasure.font='italic 13px Georgia';
        for (const {name,xz:[x,z]} of landmarks) {
          if (distance<100 && Math.hypot(x-t.x,z-t.z)>distance*.65) continue;
          if (distance>=100 && !['Matterhorn · 4478 m','Bundeshaus','Schloss Rapperswil','Camping Tenero'].includes(name)) continue;
          const v=pointer.set(x,field.at(x,z)+.15,z).project(camera);
          const sx=(1+v.x)*width/2, sy=(1-v.y)*height/2+10;
          if (sx<60 || sx>width-60 || sy<94 || sy>height-126 || v.z< -1 || v.z>1) continue;
          const half=(typeMeasure.measureText(name).width+10)/2;
          if (collision(sx-half,sx+half,sy,sy+18)) continue;
          occupied.push([sx-half,sx+half,sy,sy+18]);labels.push({name,x:sx,y:sy});
        }
      }
      const group=shot?.stop ?? (focusId===null?null:groups.find(g=>g.riders.some(r=>r.id===focusId)));
      const ll=lonLat(t.x,t.z);
      const p=group?.progress ?? (playing?shot.progress:null);
      const rail=p!==null && p>=course.railStart && p<=course.railEnd;
      const kmPerPixel=2*distance*Math.tan(T.MathUtils.degToRad(camera.fov*.5))/height;
      const extent=kmPerPixel*(width<600?42:78), unit=10**Math.floor(Math.log10(extent));
      const km=unit*(extent/unit>=5?5:extent/unit>=2?2:1);
      onView({kind,place:rail?{name:'Vereina',region:'Autozug · Sagliains–Klosters'}:place,ll,xy:project(ll),
        progress:playing?clock/plan.duration:1,veil,marks,labels,riders:group?.riders ?? [],
        scale:{km,width:km/kmPerPixel,label:km>=1?`${km} km`:`${Math.round(km*1000)} m`}});
    }
    if (playing) schedule();
  }
  function setActive(value) {
    active=value;controls.enabled=value;last=0;
    if (!value) { cancelAnimationFrame(frame);frame=0; }
    else schedule();
  }
  function key(event) {
    if (['+','='].includes(event.key)) zoom(.72);
    else if (event.key==='-') zoom(1.38);
    else if (event.key==='Home' || event.key==='Escape') reset();
    else if (event.key.startsWith('Arrow')) { interrupt(); return; }
    else return;
    event.preventDefault();
  }
  canvas.addEventListener('keydown',key,{capture:true,signal:abort.signal});
  document.addEventListener('visibilitychange',()=>{
    last=0;if (document.hidden) {cancelAnimationFrame(frame);frame=0;} else schedule();
  },{signal:abort.signal});
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  resize();reset();
  function dispose() {
    dead=true;abort.abort();cancelAnimationFrame(frame);observer.disconnect();controls.dispose();
    relief.dispose();sun.shadow.dispose();release(scene);renderer.dispose();renderer.forceContextLoss();
  }
  return {updateRows,focus,reset,replay,zoom,setActive,dispose};
}
