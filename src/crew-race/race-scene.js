import * as T from 'three';
import { countryRings, project } from './illustration.js';
import { cameraRail, coursePosition, flightAt, flightFov, makeFlightPlan, nearestPlace, occupiedPositions, retimeFlight } from './flight-path.js';
import { basis, clamp, ease, geographic, normal, radius, surfacePoint, worldXZ, wrap } from './geodesy.js';
import { terrainField } from './earth-atlas.js';
import { planetSurface } from './earth-surface.js';
import { worldDetail } from './world-detail.js';
import { clearance, explorer, flightCamera, gestures } from './atlas-camera.js';
import { atmosphere } from './sky.js';
import { buildCourse } from './track.js';
import { landmarks, scenery, vehicles, worldSymbols } from './models.js';

function release(root) {
  const geometries=new Set(),materials=new Set(),textures=new Set();
  root.traverse(o=>{
    if(o.geometry) geometries.add(o.geometry);
    if(o.material) materials.add(o.material);
    if(o.isInstancedMesh) o.dispose();
  });
  for(const m of materials) {if(m.map) textures.add(m.map);if(m.alphaMap) textures.add(m.alphaMap);m.dispose();}
  textures.forEach(t=>t.dispose());geometries.forEach(g=>g.dispose());
}

export function createRaceScene(canvas,surface,images,course,places,{onView,onLost}) {
  const renderer=new T.WebGLRenderer({canvas,alpha:false,antialias:true,powerPreference:'high-performance'});
  const aspect=canvas.clientWidth/Math.max(1,canvas.clientHeight)||1;
  const scene=new T.Scene(), race=new T.Group(), camera=new T.PerspectiveCamera(flightFov,aspect,.018,70000);
  const small=canvas.clientWidth<700||matchMedia('(pointer: coarse)').matches;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const detail=worldDetail(schedule),field=terrainField(images,detail), rail=cameraRail(course,field.at,landmarks), nav=explorer(field);
  const [hx,hz]=coursePosition(course,0), home=new T.Vector3(hx,field.at(hx,hz)+.14,hz);
  const director=flightCamera(rail,field,home);
  const overviewTarget=new T.Vector3(...surfacePoint(8.22,46.82,field.height(8.22,46.82)+.025));
  const overhead=new T.Vector3(.05,.92,.4).normalize();
  const overview={look:overviewTarget,anchor:overviewTarget,eye:new T.Vector3()};
  const boundary=countryRings[0].filter((_,i)=>i%6===0).map(ll=>new T.Vector3(...surfacePoint(...ll,field.height(...ll))));
  const pointer=new T.Vector3(),centre=new T.Vector3(0,-radius,0),ray=new T.Vector3();
  const measure=document.createElement('canvas').getContext('2d');
  const abort=new AbortController(), {signal}=abort;
  let frame=0,dead=false,active=false,playing=false,clock=0,previous=0,lastUI=-Infinity,lastInput=-Infinity;
  let frameSum=0,frames=0,width=1,height=1,density=1;
  let mode='overview',focusId=null,groups=[],fleet,timing=rail.timing(aspect),plan=makeFlightPlan([],timing),pose=overview;
  function schedule() {
    if(!dead && active && !frame && !document.hidden) frame=requestAnimationFrame(render);
  }
  const relief=planetSurface(scene,images,schedule,small,detail,field), sky=atmosphere(scene,images.vapour);
  const hemisphere=new T.HemisphereLight('#fff8e4','#adc0bc',.80);
  scene.add(race,new T.AmbientLight('#f0eddd',.68),hemisphere);
  const light=new T.DirectionalLight('#fff0d6',1.47), lightOffset=new T.Vector3(-62,95,43);
  light.position.copy(lightOffset);scene.add(light,light.target);
  renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;
  light.castShadow=true;light.shadow.mapSize.setScalar(small?512:1024);
  Object.assign(light.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:1,far:170});
  light.shadow.camera.updateProjectionMatrix();light.shadow.bias=-.00028;light.shadow.normalBias=.014;light.shadow.intensity=.44;
  const trace=buildCourse(race,course,field), symbols=worldSymbols(scene,field,course,schedule,small);
  race.add(scenery(field,course));
  scene.fog=new T.FogExp2('#c3d6d5',.003);
  canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();onLost();},{signal});

  function fit() {
    const right=new T.Vector3().crossVectors(new T.Vector3(0,1,0),overhead).normalize();
    const up=new T.Vector3().crossVectors(overhead,right),tan=Math.tan(T.MathUtils.degToRad(camera.fov*.5));
    const distance=Math.max(...boundary.map(p=>{
      pointer.copy(p).sub(overviewTarget);
      return pointer.dot(overhead)+Math.max(Math.abs(pointer.dot(right))/(tan*camera.aspect*.9),Math.abs(pointer.dot(up))/(tan*.69));
    }));
    overview.eye.copy(overviewTarget).addScaledVector(overhead,distance);
  }
  function manual(next) {playing=false;mode=next;focusId=null;lastUI=-Infinity;schedule();}
  function reset() {manual('overview');pose=overview;}
  function replay() {clock=0;previous=0;playing=true;focusId=null;lastUI=-Infinity;schedule();}
  function focus(id) {
    const group=groups.find(g=>g.riders.some(r=>r.id===id));if(!group) return;
    manual('focus');focusId=id;
    const look=group.anchor,eye=new T.Vector3(...rail.pose(group.progress).eye).sub(look).setLength(2.8).add(look);
    const gap=clearance(eye,field);
    if(gap<.25) eye.addScaledVector(pointer.copy(eye).sub(centre).normalize(),.25-gap);
    pose={eye,look,anchor:look};
  }
  function locate(lon,lat,distance=14) {
    manual('explore');nav.set([lon,lat],distance,Math.PI+.20,1.02);
  }
  function flyStage(name) {
    const place=places.find(p=>p.name===name);if(!place) return;
    let best=Infinity,progress=0;
    for(let i=0;i<2400;i++) {
      const [x,z]=coursePosition(course,i/2400),d=Math.hypot(x-place.xz[0],z-place.xz[1]);
      if(d<best) {best=d;progress=i/2400;}
    }
    replay();clock=retimeFlight({kind:'course',progress:Math.max(0,progress-.006),t:0},plan);
  }
  function begin() {
    if(!active) return;
    if(playing||mode!=='explore') {
      nav.adopt(pose.eye,pose.look);manual('explore');
    }
    lastInput=performance.now();schedule();
  }
  function zoom(factor,instant=reduced.matches) {begin();nav.zoom(factor,instant);schedule();}
  gestures(surface,canvas,{begin,reset,zoom,pan:(x,y)=>{begin();nav.pan(x,y,height);},
    rotate:(x,y)=>{begin();nav.rotate(x,y,height);}},signal);

  function updateRows(rows) {
    const old=flightAt(plan,clock);
    groups=occupiedPositions(rows).map(g=>{
      const [x,z]=coursePosition(course,g.progress);return {...g,anchor:new T.Vector3(x,field.at(x,z)+.16,z)};
    });
    plan=makeFlightPlan(groups,timing);if(playing) clock=retimeFlight(old,plan);
    if(fleet) {race.remove(fleet);release(fleet);}
    fleet=vehicles(course,field,groups);race.add(fleet);renderer.shadowMap.needsUpdate=true;
    if(focusId!==null) {
      if(rows.some(r=>r.id===focusId)) focus(focusId);else reset();
    }
    lastUI=-Infinity;schedule();
  }
  function resize() {
    if(!canvas.clientWidth||!canvas.clientHeight) return;
    width=canvas.clientWidth;height=canvas.clientHeight;
    density=Math.min(devicePixelRatio||1,small?1.4:1.55,Math.sqrt(1350000/(width*height)));
    renderer.setPixelRatio(density);renderer.setSize(width,height,false);
    if(camera.aspect!==width/height) {
      const old=playing?flightAt(plan,clock):null;
      camera.aspect=width/height;timing=rail.timing(camera.aspect);plan=makeFlightPlan(groups,timing);
      if(old) clock=retimeFlight(old,plan);
    }
    fit();lastUI=-Infinity;schedule();
  }
  function budget(ms) {
    if(ms<=0||ms>150) return;
    frameSum+=ms;frames++;
    if(frames<18) return;
    if(frameSum/frames>30 && density>.73) {density=Math.max(.72,density*.82);renderer.setPixelRatio(density);}
    frames=0;frameSum=0;
  }
  function render(now) {
    frame=0;if(!active||document.hidden||dead) return;
    const elapsed=previous?now-previous:0,dt=!playing&&elapsed>180?1/60:Math.min(.18,elapsed/1000);previous=now;
    detail.tick(dt||1/60);
    let shot;
    if(playing) {
      clock+=elapsed/1000;shot=flightAt(plan,clock);
      if(shot.kind==='overview') reset();else pose=director(shot,overview);
    } else if(mode==='explore') pose=nav.pose(dt||1/60);
    if(playing||pose.moving||now-lastInput<160) budget(elapsed);
    camera.position.copy(pose.eye);
    const ll=geographic(pose.anchor.x,pose.anchor.y,pose.anchor.z);
    const seaAltitude=pose.eye.distanceTo(centre)-radius,range=pose.eye.distanceTo(pose.look);
    const up=normal(...ll),b=basis(...ll);
    camera.up.set(...up).lerp(pointer.set(...normal(0,90)),ease(clamp((seaAltitude-110)/4800,0,1))).normalize();
    camera.lookAt(pose.look);
    camera.near=clamp(Math.max(.02,seaAltitude)*.0004,.012,6);
    camera.far=Math.max(280,Math.sqrt(Math.max(0,seaAltitude)*(2*radius+Math.max(0,seaAltitude)))+1600,45000*(1-clamp((140-seaAltitude)/110,0,1)));
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    const {day,immersion}=sky.update(camera,seaAltitude);
    scene.fog.density=day*.006/(1+Math.max(0,seaAltitude)/8);
    detail.update(ll,range,!playing);
    relief.update(camera,pose.anchor,range);
    const added=symbols.update(ll,range,detail.revision,detail.footprints);
    hemisphere.position.set(...up);
    if(added||light.target.position.distanceToSquared(pose.anchor)>(range<70?.72:140)) {
      light.target.position.copy(pose.anchor);
      light.position.copy(pose.anchor).addScaledVector(pointer.set(...b.east),lightOffset.x)
        .addScaledVector(pointer.set(...up),lightOffset.y).addScaledVector(pointer.set(...b.north),lightOffset.z);
      renderer.shadowMap.needsUpdate=range<70;
    }
    const swissDistance=pose.eye.distanceTo(home);
    race.visible=swissDistance<2400;
    if(race.visible) trace(range);
    renderer.render(scene,camera);
    if(!playing||now-lastUI>=55) {
      lastUI=now;
      const kind=playing?shot.kind:mode, t=pose.anchor;
      const group=shot?.stop??(focusId===null?null:groups.find(g=>g.riders.some(r=>r.id===focusId)));
      const landmark=kind==='course'?timing.landmarkAt(shot.progress):null;
      const {marks,labels}=annotations(t,range,kind,swissDistance,landmark);
      const [x,z]=worldXZ(ll), nearest=nearestPlace(places,x,z), country=field.country(...ll);
      const near=Math.abs(ll[0]-8)<5 && Math.hypot(nearest.xz[0]-x,nearest.xz[1]-z)<24;
      const p=group?.progress??(playing?shot.progress:null);
      const railLeg=p!==null && p>=course.railStart && p<=course.railEnd;
      const place=railLeg?{name:'Vereina',region:'Autozug · Sagliains–Klosters'}:
        near && (kind!=='explore'||country==='Schweiz')?nearest:{name:country,region:'Topografischer Weltatlas'};
      const kmPerPixel=2*range*Math.tan(T.MathUtils.degToRad(camera.fov*.5))/height;
      const w=kmPerPixel*(width<600?42:78), unit=10**Math.floor(Math.log10(w)), km=unit*(w/unit>=5?5:w/unit>=2?2:1);
      ray.copy(pose.look).sub(pose.eye);
      const heading=wrap(Math.atan2(ray.dot(pointer.set(...b.east)),ray.dot(pointer.set(...b.north)))*180/Math.PI,360);
      onView({kind,place,country,ll,heading,landmark,agl:clearance(pose.eye,field),range,immersion,detailStatus:detail.status,xy:project(ll),marks,labels,
        courseProgress:shot?.progress,courseKm:kind==='course'?rail.distanceAt(shot.progress):undefined,
        progress:playing?clock/plan.duration:1,riders:group?.riders??[],
        scale:{km,width:km/kmPerPixel,label:km>=1?`${km} km`:`${Math.round(km*1000)} m`}});
    }
    if(playing || pose.moving) schedule();
  }
  function annotations(t,range,kind,distance,landmark) {
    const marks=[],labels=[],boxes=[];
    if(kind==='orbit'||distance>1200) return {marks,labels};
    const collides=(x,y,w,h)=>boxes.some(b=>Math.abs(x-b[0])<(w+b[2])/2+3 && Math.abs(y-b[1])<(h+b[3])/2+2);
    const visibleAnchor=(v,max)=>{
      if(range<70 && v.distanceToSquared(t)>max*max) return false;
      pointer.copy(v).project(camera);
      return Math.abs(pointer.x)<.97 && pointer.y>-.8 && pointer.y<.85 && pointer.z>-1 && pointer.z<1;
    };
    const ordered=groups.slice().sort((a,b)=>kind==='overview'?a.riders[0].rank-b.riders[0].rank:
      a.anchor.distanceToSquared(t)-b.anchor.distanceToSquared(t));
    measure.font=`650 ${width<=600?10:12}px system-ui`;
    for(const g of ordered) {
      if(!visibleAnchor(g.anchor,Math.max(10,range*3))) continue;
      const x=(pointer.x+1)*width/2,y=(1-pointer.y)*height/2;
      const racer=g.riders.find(r=>r.id===focusId)??g.riders[0], extra=g.riders.length-1;
      const w=Math.min(width<=600?94:144,measure.measureText(racer.name).width)+34+(extra?20:0);
      let stem;
      for(const lift of [9,36,63]) if(x>=w/2 && x+w/2<=width && y-lift>=24 && !collides(x,y-lift-11,w,23)) {stem=lift;break;}
      const compact=!stem;stem??=9;boxes.push([x,y-stem-11,compact?20:w,23]);
      marks.push({racer,extra,x,y,stem,compact});
    }
    measure.font='italic 13px Georgia';
    for(const {name,xz:[x,z],height:heightAboveGround} of landmarks) {
      if(kind==='course' && name!==landmark) continue;
      if(range>=100 && !['Matterhorn · 4478 m','Bundeshaus','Schloss Rapperswil','Camping Tenero'].includes(name)) continue;
      if(!visibleAnchor(new T.Vector3(x,field.at(x,z)+heightAboveGround,z),name===landmark?Infinity:Math.max(10,range*.8))) continue;
      const sx=(1+pointer.x)*width/2,sy=(1-pointer.y)*height/2+10,w=measure.measureText(name).width+10;
      if(sx<60||sx>width-60||sy<90||sy>height-126||collides(sx,sy+8,w,17)) continue;
      boxes.push([sx,sy+8,w,17]);labels.push({name,x:sx,y:sy});
    }
    return {marks,labels};
  }
  function setActive(value) {
    active=value;previous=0;
    if(!value) {cancelAnimationFrame(frame);frame=0;}else schedule();
  }
  document.addEventListener('visibilitychange',()=>{
    previous=0;if(document.hidden){cancelAnimationFrame(frame);frame=0;}else schedule();
  },{signal});
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();reset();
  function dispose() {
    dead=true;abort.abort();cancelAnimationFrame(frame);observer.disconnect();detail.dispose();symbols.dispose();relief.dispose();sky.dispose();
    light.shadow.dispose();release(scene);renderer.dispose();if(!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }
  return {updateRows,focus,locate,flyStage,reset,replay,zoom,setActive,dispose};
}
