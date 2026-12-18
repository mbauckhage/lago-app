import * as T from 'three';
import { countryRings, project } from './illustration.js';
import { cameraRail, flightAt, flightFov, makeFlightPlan, nearestPlace, occupiedPositions, retimeFlight } from './flight-path.js';
import { basis, clamp, ease, geographic, normal, radius, surfacePoint, worldXZ, wrap } from './geodesy.js';
import { terrainField } from './earth-atlas.js';
import { planetSurface } from './earth-surface.js';
import { worldDetail } from './world-detail.js';
import { clearance, explorer, flightCamera, gestures, riderCamera } from './atlas-camera.js';
import { carHeight,raceRoad,roadLeg } from './race-road.js';
import { atmosphere } from './sky.js';
import { buildCourse } from './track.js';
import { seedamm } from './seedamm.js';
import { courseTunnels } from './tunnels.js';
import { tunnelCutaways } from './tunnel-cutaways.js';
import { landmarks, scenery, vehicles, worldSymbols } from './models.js';
import { liveWeather } from './live-weather.js';
import { weatherEffects } from './weather-effects.js';
import { sceneDay,sunHeight } from './sun.js';
import { atlasNames } from './map-names.js';
import { rapperswilBuildings } from './rapperswil.js';
import { townTerrainWeight } from './rapperswil-data.js';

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
  const small=images.compact;
  const renderer=new T.WebGLRenderer({canvas,alpha:false,antialias:!small,powerPreference:'high-performance'});
  const aspect=canvas.clientWidth/Math.max(1,canvas.clientHeight)||1;
  const scene=new T.Scene(), race=new T.Group(), camera=new T.PerspectiveCamera(flightFov,aspect,.018,70000);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const detail=worldDetail(invalidate),field=terrainField(images,detail),tunnels=courseTunnels(course,field);
  const rail=cameraRail(course,field.at,landmarks,tunnels),nav=explorer(field,townTerrainWeight);
  const start=tunnels.position(0),home=new T.Vector3(start.x,start.y+.14,start.z);
  const director=flightCamera(rail,field,home);
  const overviewTarget=new T.Vector3(...surfacePoint(8.22,46.82,field.height(8.22,46.82)+.025));
  const overhead=new T.Vector3(.05,.92,.4).normalize();
  const overview={look:overviewTarget,anchor:overviewTarget,eye:new T.Vector3()};
  const boundary=countryRings[0].filter((_,i)=>i%6===0).map(ll=>new T.Vector3(...surfacePoint(...ll,field.height(...ll))));
  const pointer=new T.Vector3(),centre=new T.Vector3(0,-radius,0),ray=new T.Vector3(),markerPoint=new T.Vector3();
  const screenMatrix=new T.Matrix4(),screenPoint=new T.Vector3(),anchors=new Map(),anchorNodes=new Map();
  let pinSlots=new Map();
  const measure=document.createElement('canvas').getContext('2d');
  const abort=new AbortController(), {signal}=abort;
  let frame=0,wake,dead=false,active=false,playing=false,clock=0,previous=0,lastUI=-Infinity,lastInput=-Infinity;
  let frameSum=0,frames=0,width=1,height=1,density=1,uiDirty=true,lastMinute=-1,selectedRegion=null;
  let mode='overview',focusId=null,groups=[],fleet,timing=rail.timing(aspect),plan=makeFlightPlan([],timing),pose=overview;
  let routeEnd=0,courseLayer,trace=()=>{},reachedPlaces=[places[0]],reachedMouths=[],lastRows;
  function schedule() {
    if(!dead && active && !frame && !document.hidden) frame=requestAnimationFrame(render);
  }
  function invalidate() {uiDirty=true;schedule();}
  const dayClock=sceneDay(),sun={value:new T.Vector3()},night={value:0},feed=liveWeather(invalidate);
  const weather=weatherEffects(scene,field,feed,small,sun),names=atlasNames(field,invalidate);
  const town=rapperswilBuildings(scene,night,invalidate,small,field);
  let addresses=[];
  function setBuildings(places) {
    town.setHighlights(places);addresses=places.map(a=>({...a,roof:a.anchor
      ?new T.Vector3(...a.anchor)
      :new T.Vector3(...surfacePoint(a.lon,a.lat,field.height(a.lon,a.lat)+.025+(a.footprint?.height??6)*.001))}));
    if(selectedRegion?.building) selectedRegion=null;
  }
  const relief=planetSurface(scene,images,schedule,small,detail,field,sun,weather.uniforms);
  weather.setTerrain(relief.terrainUniforms);
  const sky=atmosphere(scene,images.vapour,weather.uniforms,sun,weather.cloudsAt,feed.upperHeight,field,small);
  const hemisphere=new T.HemisphereLight('#fff8e4','#adc0bc',.80);
  const ambient=new T.AmbientLight('#f0eddd',.55);
  scene.add(race,ambient,hemisphere);
  const light=new T.DirectionalLight('#fff0d6',1.47), lightOffset=new T.Vector3(-62,95,43);
  const dusk=new T.Color('#ff9a5c'),noon=new T.Color('#fff1d2'),fogDay=new T.Color('#b7cfd2'),fogNight=new T.Color('#202e49');
  const lastSun=new T.Vector3();let lastShadow=-Infinity;
  light.position.copy(lightOffset);scene.add(light,light.target);
  renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;
  light.castShadow=true;light.shadow.mapSize.setScalar(small?512:1024);
  Object.assign(light.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:1,far:170});
  light.shadow.camera.updateProjectionMatrix();light.shadow.bias=-.00028;light.shadow.normalBias=.014;light.shadow.intensity=.44;
  race.add(seedamm(course.seedamm,tunnels));
  const cutaways=tunnelCutaways(scene,small);
  const symbols=worldSymbols(scene,field,course,schedule,small,night,tunnels);
  const nearTicino=m=>Math.hypot((m.ll[0]-8.90)*76,(m.ll[1]-46.425)*111.2);
  const bookmarks={rail:tunnels.mouths.find(m=>m.bore.kind==='rail'),
    road:tunnels.mouths.filter(m=>m.bore.kind==='road').reduce((a,b)=>nearTicino(a)<nearTicino(b)?a:b)};
  race.add(scenery(field,tunnels,night));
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
  function manual(next) {if(playing) dayClock.hold(Date.now());playing=false;mode=next;focusId=null;selectedRegion=null;lastUI=-Infinity;invalidate();}
  function nowLight() {dayClock.live();lastUI=-Infinity;invalidate();}
  function reset() {manual('overview');nowLight();pose=overview;}
  const rates=[1,1.5,2,3,5];
  let rateIndex=0,openingHoldMs=0;
  function replay(holdMs=0) {
    dayClock.begin();clock=0;previous=0;rateIndex=0;openingHoldMs=holdMs;playing=true;focusId=null;lastUI=-Infinity;schedule();
  }
  function cyclePlaybackRate() {
    if(!playing) return;
    rateIndex=(rateIndex+1)%rates.length;
    lastUI=-Infinity;
    invalidate();
  }
  function focus(id) {
    const group=groups.find(g=>g.riders.some(r=>r.id===id));if(!group) return;
    manual('focus');focusId=id;
    pose=riderCamera(rail,field,group);
  }
  function locate(lon,lat,distance=14,regionName=null,tilt=1.02) {
    manual('explore');nav.set([lon,lat],distance,Math.PI+.20,tilt);
    if(regionName) selectedRegion={name:regionName,region:'Wetterregion',lon,lat};
  }
  function locateBuilding(id) {
    const a=addresses.find(a=>a.id===id);if(!a) throw new RangeError('Unbekanntes Gebäude');
    const ll=geographic(a.roof.x,a.roof.y,a.roof.z);
    const top=a.roof.distanceTo(centre)-radius-field.height(...ll);
    const distance=Math.max(.14,(a.size?Math.hypot(a.size[0],a.size[1])*.0025:.04)/Math.min(1,camera.aspect));
    const height=a.size?.[2]??a.footprint?.height??6;
    manual('explore');nav.set(ll,distance,Math.PI+.52,.82,Math.max(.002,top-height*.0003));
    selectedRegion={name:a.label,lon:ll[0],lat:ll[1],building:a};
  }
  function locatePortal(kind) {
    const m=bookmarks[kind];if(!reachedMouths.includes(m)) return;
    const ll=geographic(m.x,m.y,m.z);
    manual('explore');nav.set(ll,.85,-m.angle,.28);
    selectedRegion={name:m.bore.name,region:kind==='rail'?'Autozug · Südportal':'Tunnelportal · schematische Rennstrecke',lon:ll[0],lat:ll[1],progress:course.progressAtIndex(m.index)};
  }
  function flyStage(name) {
    const place=reachedPlaces.find(p=>p.name===name);if(!place) return;
    replay();clock=retimeFlight({kind:'course',progress:Math.max(0,place.progress-.006),t:0},plan);
  }
  function begin() {
    if(!active) return;
    if(playing||mode!=='explore') {
      nav.adopt(pose.eye,pose.look);manual('explore');
    }
    lastInput=performance.now();invalidate();
  }
  function zoom(factor,instant=reduced.matches) {begin();nav.zoom(factor,instant);schedule();}
  gestures(surface,canvas,{begin,reset,zoom,pan:(x,y)=>{begin();nav.pan(x,y,height);},
    orbit:(angle,dy)=>{begin();nav.orbit(angle,dy,height);},
    rotate:(x,y)=>{begin();nav.rotate(x,y,height);}},signal);

  function updateRows(rows,end) {
    const old=flightAt(plan,clock);
    const routeChanged=end!==routeEnd || !courseLayer,rowsChanged=lastRows!==rows;
    if(rowsChanged||routeChanged) {
      const positions=rowsChanged?occupiedPositions(rows):groups,road=raceRoad(course,field,tunnels);
      if(rowsChanged) {
        lastRows=rows;groups=positions.map(g=>{
          const position=tunnels.position(g.progress);
          const {x,y,z,bore}=position;
          let height=y+(bore?.kind==='rail'?.24:.16);
          if(!bore&&roadLeg(course,g.progress)) {
            const row=road.sample(g.progress);
            height=(row.left+row.right)/2+carHeight+.001;
          }
          return {...g,position,anchor:new T.Vector3(x,height,z)};
        });
        if(fleet) {race.remove(fleet);release(fleet);}
        fleet=vehicles(course,groups.filter(g=>!g.position.bore),road);race.add(fleet);
      }
      routeEnd=end;reachedPlaces=places.filter(p=>p.progress<=end);
      reachedMouths=tunnels.mouths.filter(m=>course.progressAtIndex(m.index)<=end);
      if(selectedRegion?.progress>end) selectedRegion=null;
      if(courseLayer) {race.remove(courseLayer);release(courseLayer);}
      courseLayer=new T.Group();race.add(courseLayer);
      trace=buildCourse(courseLayer,course,field,night,tunnels,end,road);symbols.setCourse(end,road);
      cutaways.set(course,tunnels,groups,end,road);
    }
    if(rowsChanged) timing=rail.timing(camera.aspect,groups);
    plan=makeFlightPlan(groups,timing,routeEnd);
    if(playing && old.kind==='pullback' && old.progress!==routeEnd) reset();
    else if(playing) clock=retimeFlight(old,plan);
    renderer.shadowMap.needsUpdate=true;
    if(focusId!==null) {
      if(rows.some(r=>r.id===focusId)) focus(focusId);else reset();
    }
    lastUI=-Infinity;invalidate();
  }
  function resize() {
    if(!canvas.clientWidth||!canvas.clientHeight) return;
    width=canvas.clientWidth;height=canvas.clientHeight;
    camera.userData.height=height;
    density=Math.min(devicePixelRatio||1,small?1.4:1.55,Math.sqrt(1350000/(width*height)));
    renderer.setPixelRatio(density);renderer.setSize(width,height,false);
    if(camera.aspect!==width/height) {
      const old=playing?flightAt(plan,clock):null;
      camera.aspect=width/height;timing=rail.timing(camera.aspect,groups);plan=makeFlightPlan(groups,timing,routeEnd);
      if(old) clock=retimeFlight(old,plan);
    }
    fit();lastUI=-Infinity;invalidate();
  }
  function budget(ms) {
    if(ms<=0||ms>1000) return;
    frameSum+=Math.min(ms,150);frames++;
    if(frames<18) return;
    if(frameSum/frames>30 && density>.73) {density=Math.max(.72,density*.82);renderer.setPixelRatio(density);}
    frames=0;frameSum=0;
  }
  // Only selection and collision tests run at HUD cadence. Project the small
  // visible set with the exact camera that drew this frame, in CSS pixels.
  function positionNode(key,node) {
    const item=anchors.get(key);
    let visible=false;
    if(item) {
      screenPoint.copy(item.anchor);
      screenPoint.applyMatrix4(screenMatrix);
      visible=screenPoint.z>=-1 && screenPoint.z<=1 && Math.abs(screenPoint.x)<=1 && Math.abs(screenPoint.y)<=1;
      if(visible) {
        const x=(screenPoint.x+1)*width/2,y=(1-screenPoint.y)*height/2+(item.offsetY??0);
        if(x!==node.x||y!==node.y) {node.el.style.translate=`${x}px ${y}px`;node.x=x;node.y=y;}
      }
    }
    if(node.visible!==visible) {node.el.style.visibility=visible?'visible':'hidden';node.visible=visible;}
  }
  function bindAnnotation(key,el) {
    if(!el) {anchorNodes.delete(key);return;}
    const node={el};anchorNodes.set(key,node);positionNode(key,node);
  }
  function render(now) {
    frame=0;if(!active||document.hidden||dead) return;
    clearTimeout(wake);
    const firstFrame=!previous,elapsed=firstFrame?0:Math.max(0,now-previous);
    const dt=!playing&&elapsed>180?1/60:Math.min(.18,elapsed/1000);previous=now;
    detail.tick(dt||1/60);
    let shot;
    if(playing) {
      const held=Math.min(elapsed,openingHoldMs);
      openingHoldMs-=held;
      const seconds=(elapsed-held)/1000*rates[rateIndex];
      dayClock.advance(seconds,plan.duration-clock);
      clock+=seconds;shot=flightAt(plan,clock);
      if(shot.kind==='overview') reset();else pose=director(shot,overview);
    } else if(mode==='explore') pose=nav.pose(dt||1/60);
    if(playing||pose.moving||now-lastInput<160) budget(elapsed);
    camera.position.copy(pose.eye);
    const ll=geographic(pose.anchor.x,pose.anchor.y,pose.anchor.z);
    const seaAltitude=pose.eye.distanceTo(centre)-radius,range=pose.eye.distanceTo(pose.look);
    const up=normal(...ll),b=basis(...ll);
    camera.up.set(...up).lerp(pointer.set(...normal(0,90)),ease(clamp((seaAltitude-110)/4800,0,1))).normalize();
    camera.lookAt(pose.look);
    camera.near=clamp(Math.max(.02,seaAltitude)*.0004,range<.16?.0025:range<.24?.006:.012,6);
    camera.far=Math.max(280,Math.sqrt(Math.max(0,seaAltitude)*(2*radius+Math.max(0,seaAltitude)))+1600,45000*(1-clamp((140-seaAltitude)/110,0,1)));
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    const real=Date.now(),solar=dayClock.sample(real),lightLevel=sunHeight(solar.direction,up);
    sun.value.set(...solar.direction);night.value=lightLevel.night;
    const wx=weather.update(camera,ll,range,lightLevel,real,now,reduced.matches);
    const {air,immersion,cover:cloud}=sky.update(camera,seaAltitude,lightLevel,ll,real,feed.revision);
    const groundFog=wx.fog;
    // At building scale fog belongs between the eye and the surface. A uniform
    // screen veil would whiten the nearest house as much as the distant hillside.
    const streetMist=wx.mist*townTerrainWeight(...ll)*(1-ease(clamp((range-.4)/1.2,0,1)));
    scene.fog.color.copy(fogNight).lerp(fogDay,lightLevel.lit);
    scene.fog.density=streetMist+air*(.0048+cloud*.002+groundFog*.012+(wx.local?.intensity??0)*.006)/(1+Math.max(0,seaAltitude)/7);
    detail.update(ll,range,!playing);
    relief.update(camera,pose.anchor,range);
    const newBuildings=town.update(camera,pose.anchor,range,height,selectedRegion?.building);
    const added=symbols.update(ll,range,detail.revision,detail.footprints);
    hemisphere.position.set(...up);
    ambient.intensity=.22+.40*lightLevel.lit*air+.23*(1-air);
    hemisphere.intensity=.15+.70*lightLevel.lit;
    light.color.copy(dusk).lerp(noon,1-air*(1-ease(clamp((lightLevel.sine+.01)/.36,0,1))));
    light.intensity=1.85*(1-air*(1-ease(clamp((lightLevel.sine+.035)/.115,0,1))))*(1-air*.64*cloud);
    light.shadow.intensity=.51*(1-cloud*.65)*lightLevel.lit;
    light.target.position.copy(pose.anchor);light.position.copy(pose.anchor).addScaledVector(sun.value,125);
    if(range<70 && lightLevel.sine>-.025 && now-lastShadow>(small?180:95) &&
      (added||newBuildings||lastSun.distanceToSquared(sun.value)>.000025||lastShadowAnchor.distanceToSquared(pose.anchor)>.58)) {
      lastSun.copy(sun.value);lastShadowAnchor.copy(pose.anchor);lastShadow=now;renderer.shadowMap.needsUpdate=true;
    }
    const swissDistance=pose.eye.distanceTo(home);
    race.visible=swissDistance<2400;
    if(race.visible) trace(range);
    cutaways.render(renderer,camera,range);
    renderer.render(scene,camera);
    screenMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    names.updateTerrain(detail.heightVersion);
    const moving=playing||pose.moving,interval=small?80:55,minute=Math.floor(real/60000);
    const due=uiDirty||moving||minute!==lastMinute;
    const throttle=moving||now-lastInput<160;
    if(due && (!throttle||now-lastUI>=interval)) {
      lastUI=now;lastMinute=minute;uiDirty=false;
      const kind=playing?shot.kind:mode, t=pose.anchor;
      const group=shot?.stop??(focusId===null?null:groups.find(g=>g.riders.some(r=>r.id===focusId)));
      const landmark=kind==='course'?timing.landmarkAt(shot.progress):null;
      const kmPerPixel=2*range*Math.tan(T.MathUtils.degToRad(camera.fov*.5))/height;
      const {marks,labels}=annotations(t,range,kind,swissDistance,landmark,ll,kmPerPixel,now);
      anchors.clear();
      for(const mark of marks) anchors.set(mark.key,mark);
      for(const label of labels) anchors.set(label.key,label);
      const [x,z]=worldXZ(ll), nearest=nearestPlace(reachedPlaces,x,z), country=field.country(...ll);
      const near=Math.abs(ll[0]-8)<5 && Math.hypot(nearest.xz[0]-x,nearest.xz[1]-z)<24;
      const p=group?.progress??(playing?shot.progress:null);
      const bore=p!==null?tunnels.at(p):null,railLeg=p!==null && p>=course.railStart && p<=course.railEnd;
      if(selectedRegion && Math.hypot((ll[0]-selectedRegion.lon)*76,(ll[1]-selectedRegion.lat)*111.2)>(selectedRegion.building ? .09 : 2)) selectedRegion=null;
      const shuttle=routeEnd>=course.railEnd?'Autozug · Sagliains–Klosters':'Autozug ab Sagliains';
      const place=kind==='explore' && selectedRegion?selectedRegion:bore?{name:bore.name,region:bore.kind==='rail'?`Im Tunnel · ${shuttle}`:'Unterirdisch · schematische Rennstrecke'}:railLeg?{name:'Vereina',region:shuttle}:
        near && (kind!=='explore'||country==='Schweiz')?nearest:{name:country,region:'Topografischer Weltatlas'};
      ray.copy(pose.look).sub(pose.eye);
      const heading=wrap(Math.atan2(ray.dot(pointer.set(...b.east)),ray.dot(pointer.set(...b.north)))*180/Math.PI,360);
      onView({kind,place,country,heading,landmark,agl:clearance(pose.eye,field),range,immersion:Math.max(immersion,wx.mist-streetMist*Math.exp(-range)),detailStatus:[detail.status,town.status].filter(Boolean).join(' · '),xy:project(ll),marks,labels,
        weather:feed.info(...ll,real),solarTime:solar.time,solarMode:solar.mode,solarPhase:solar.phase,sunAltitude:Math.asin(lightLevel.sine)*180/Math.PI,night:lightLevel.night,
        playbackRate:rates[rateIndex],
        roadPortal:reachedMouths.includes(bookmarks.road),railPortal:reachedMouths.includes(bookmarks.rail),
        courseProgress:shot?.progress,courseKm:kind==='course'||kind==='rider'?timing.distanceAt(shot.progress):undefined,dip:shot?.dip??0,
        riders:group?.riders??[]});
    }
    anchorNodes.forEach((node,key)=>positionNode(key,node));
    // The automatic hold starts after the first globe frame is ready to display.
    if(firstFrame&&playing&&openingHoldMs>0) previous=performance.now();
    if(moving) {uiDirty=true;schedule();}
    else if(due && throttle && now-lastUI<interval && uiDirty) wake=setTimeout(schedule,interval-(now-lastUI)+1);
    else wake=setTimeout(schedule,wx.animate?(small?66:42):60000-real%60000+20);
  }
  const lastShadowAnchor=new T.Vector3(Infinity,Infinity,Infinity);
  let reserved=[],hudTime=-Infinity;
  function hud(now) {
    if(now-hudTime>260) {
      const bounds=canvas.getBoundingClientRect(),root=surface.parentElement;
      const nodes=[...root.querySelectorAll('.weather-pop,.locator,.tools,details[open] > .map-panel'),root.parentElement.querySelector('.race-ticker')];
      reserved=nodes.filter(Boolean).map(el=>{const r=el.getBoundingClientRect();return [r.left-bounds.left+r.width/2,r.top-bounds.top+r.height/2,r.width,r.height];});
      hudTime=now;
    }
    return reserved;
  }
  function annotations(t,range,kind,distance,landmark,ll,scale,now) {
    const marks=[],labels=[],boxes=[],reserved=hud(now),nextSlots=new Map();
    const collides=(x,y,w,h,gap=3)=>boxes.some(b=>Math.abs(x-b[0])<(w+b[2])/2+gap && Math.abs(y-b[1])<(h+b[3])/2+gap);
    const visibleAnchor=(v,max)=>{
      if(range<70 && v.distanceToSquared(t)>max*max) return false;
      pointer.copy(v).project(camera);
      return Math.abs(pointer.x)<.97 && pointer.y>-.8 && pointer.y<.85 && pointer.z>-1 && pointer.z<1;
    };
    const expanded=g=>Number(pinSlots.get(g.riders[0].id)?.compact===false);
    const ordered=kind==='orbit'||distance>1200?[]:groups.slice().sort((a,b)=>{
      if(kind==='overview') return a.riders[0].rank-b.riders[0].rank;
      const keep=kind==='rider'||kind==='focus'?0:expanded(b)-expanded(a);
      return keep||a.anchor.distanceToSquared(t)-b.anchor.distanceToSquared(t);
    });
    measure.font=`650 ${width<=600?10:12}px system-ui`;
    for(const g of ordered) {
      if(!visibleAnchor(g.anchor,Math.max(10,range*3))) continue;
      const x=(pointer.x+1)*width/2,y=(1-pointer.y)*height/2;
      const racer=g.riders.find(r=>r.id===focusId)??g.riders[0], extra=g.riders.length-1;
      const tunnel=g.position.bore?.name;
      const w=Math.min(width<=600?94:144,measure.measureText(racer.name).width)+34+(extra?20:0)+(tunnel?18:0);
      const id=g.riders[0].id,old=pinSlots.get(id),gap=old && !old.compact?2:6;
      const fits=lift=>x>=w/2+gap && x+w/2+gap<=width && y-lift>=23+gap && !collides(x,y-lift-11,w,23,gap);
      const stem=old?.stem??[9,36,63].find(fits)??9,compact=!fits(stem);
      nextSlots.set(id,{stem,compact});boxes.push([x,y-stem-11,compact?20:w,23]);
      marks.push({key:'rider/'+racer.id,racer,extra,tunnel,anchor:g.anchor,stem,compact});
    }
    pinSlots=nextSlots;
    if(range<10) for(const home of addresses) {
      if(!visibleAnchor(home.roof,Math.max(1.5,range*3))) continue;
      const x=(pointer.x+1)*width/2,y=(1-pointer.y)*height/2-7,w=measure.measureText(home.label).width+14;
      if(x<w/2+4||x>width-w/2-4||y<8||y>height-25||collides(x,y,w,18)||
        reserved.some(b=>Math.abs(x-b[0])<(w+b[2])/2+3&&Math.abs(y-b[1])<(18+b[3])/2+2)) continue;
      boxes.push([x,y,w,18]);labels.push({name:home.label,key:`home/${home.id}`,type:'home',anchor:home.roof.clone(),offsetY:-7});
    }
    measure.font='italic 13px Georgia';
    for(const {name,xz:[x,z],height:heightAboveGround} of landmarks) {
      if(name!==landmark && (kind==='course'||kind==='orbit'||range>35||distance>1200)) continue;
      if(!visibleAnchor(markerPoint.set(x,field.at(x,z)+heightAboveGround,z),name===landmark?Infinity:Math.max(10,range*.8))) continue;
      const sx=(1+pointer.x)*width/2,sy=(1-pointer.y)*height/2+10,w=measure.measureText(name).width+10;
      if(sx<w/2+4||sx>width-w/2-4||sy<8||sy>height-25||collides(sx,sy+8,w,17) ||
        reserved.some(b=>Math.abs(sx-b[0])<(w+b[2])/2+3 && Math.abs(sy+8-b[1])<(17+b[3])/2+2)) continue;
      boxes.push([sx,sy+8,w,17]);labels.push({name,key:'site/'+name,type:'site',anchor:markerPoint.clone(),offsetY:10});
    }
    labels.push(...names.layout({camera,ll,range,width,height,scale,boxes,reserved,featured:labels,guided:playing,now,extra:detail.labels}));
    return {marks,labels};
  }
  function setActive(value) {
    active=value;previous=0;
    feed.setActive(value&&!document.hidden);
    if(!value) {clearTimeout(wake);cancelAnimationFrame(frame);frame=0;}else invalidate();
  }
  document.addEventListener('visibilitychange',()=>{
    previous=0;feed.setActive(active&&!document.hidden);if(document.hidden){clearTimeout(wake);cancelAnimationFrame(frame);frame=0;}else invalidate();
  },{signal});
  surface.parentElement.addEventListener('toggle',()=>{hudTime=-Infinity;invalidate();},{capture:true,signal});
  window.addEventListener('online',feed.retry,{signal});
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();reset();
  function dispose() {
    dead=true;abort.abort();clearTimeout(wake);cancelAnimationFrame(frame);observer.disconnect();feed.dispose();names.dispose();weather.dispose();detail.dispose();town.dispose();symbols.dispose();relief.dispose();sky.dispose();
    anchorNodes.clear();anchors.clear();cutaways.dispose();light.shadow.dispose();release(scene);renderer.dispose();if(!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }
  return {updateRows,setBuildings,focus,locate,locateBuilding,locatePortal,flyStage,reset,replay,cyclePlaybackRate,zoom,nowLight,bindAnnotation,setActive,dispose};
}
