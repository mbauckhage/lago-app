import * as T from 'three';
import { imageTexture, meta, reliefScale } from './earth-atlas.js';
import { clamp, geographic, meridian, normal, parallel, radians, radius } from './geodesy.js';
import { survey } from './rapperswil-data.js';

const charts=import.meta.glob('./assets/landcover/*.png',{query:'?url',import:'default',eager:true});
const extent=([w,s,e,n])=>new T.Vector4(w,s,e-w,n-s);
const sp=Math.sin(parallel*radians), cp=Math.cos(parallel*radians);
const slots=4;
const regionUV=`vec2 local=(ll-region.xy)/region.zw;
    float edge=min(min(local.x,local.y),min(1.-local.x,1.-local.y));`;
export const terrainHeightGLSL=`
      uniform vec4 region,extraBounds,townRect;uniform vec2 townFade;uniform sampler2D earthDEM,alpsDEM,extraDEM,townDEM;uniform float detailMix;
      vec3 field(sampler2D tex,vec2 uv) {vec2 sz=vec2(textureSize(tex,0));return texture2D(tex,(uv*(sz-1.)+.5)/sz).rgb;}
      vec2 dataAt(vec2 ll) {
        ${regionUV}
        vec3 raw;
        if(edge>=.035) raw=field(alpsDEM,local);
        else {
          raw=field(earthDEM,vec2(fract(ll.x/360.+.5),clamp(ll.y/180.+.5,0.,1.)));
          if(edge>0.) raw=mix(raw,field(alpsDEM,local),smoothstep(0.,.035,edge));
        }
        float h=dot(raw.rg,vec2(65280.,255.))*${reliefScale};
        vec2 townEdge=min(ll-townRect.xy,townRect.xy+townRect.zw-ll)/townFade;
        if(min(townEdge.x,townEdge.y)>0.) {
          vec2 uv=(ll-townRect.xy)/townRect.zw;
          float fitted=dot(field(townDEM,uv).rg,vec2(65280.,255.))*.0001+${survey.terrain.datum*.001};
          h=mix(h,fitted,smoothstep(0.,1.,min(townEdge.x,townEdge.y)));
        }
        if(edge<0. && detailMix>0.) {
          vec2 uv=vec2(mod(ll.x-extraBounds.x,360.),ll.y-extraBounds.y)/extraBounds.zw;
          float blend=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
          if(blend>0.) h=mix(h,dot(field(extraDEM,uv).rg,vec2(65280.,255.))*${reliefScale},smoothstep(0.,.1,blend)*detailMix);
        }
        return vec2(h,raw.b*255.);
      }`;

// Each instance is a geodetic quadtree cell, including its edge skirt. Zoom changes
// a small array of rectangles, not mesh topology or a country-sized vertex buffer.
function patchMesh(n,capacity) {
  const p=[],indices=[],cols=n+1;
  for (let j=0;j<=n;j++) for(let i=0;i<=n;i++) {
    p.push(i/n,j/n,0);
    const a=j*cols+i;
    if(i<n && j<n) indices.push(a,a+1,a+cols,a+1,a+cols+1,a+cols);
  }
  for(const [a,step] of [[0,1],[n,cols],[cols*cols-1,-1],[n*cols,-cols]]) {
    let prev;
    for(let i=0;i<=n;i++) {
      const k=a+i*step,b=p.length/3;
      p.push(p[k*3],p[k*3+1],1);
      if(i) indices.push(k-step,prev,k,k,prev,b);
      prev=b;
    }
  }
  const geo=new T.InstancedBufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(p,3));
  geo.setAttribute('normal',new T.Float32BufferAttribute(new Float32Array(p.length),3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(p.length/3*2),2));
  const cells=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('cell',cells);geo.setIndex(indices);geo.instanceCount=0;
  return {geo,cells};
}

export function planetSurface(scene,images,invalidate,small,detail,field,solar,weather) {
  const base=imageTexture(images.worldChart,true), regional=imageTexture(images.alpineChart,true), start=imageTexture(images.startChart,true);
  const world=imageTexture(images.worldField), alps=imageTexture(images.alpineField),town=imageTexture(images.townField);
  const shade=imageTexture(images.worldShade), localShade=imageTexture(images.alpineShade);
  for(const t of [world,alps,town]) {t.generateMipmaps=false;t.minFilter=T.LinearFilter;}
  base.wrapS=T.RepeatWrapping;
  const U={earthDEM:{value:world},alpsDEM:{value:alps},region:{value:extent(meta.alps)},alpineMap:{value:regional},
    startMap:{value:start},homeRect:{value:extent(meta.start)},viewRange:{value:200},
    printShade:{value:shade},localShade:{value:localShade},townDEM:{value:town},townRect:{value:extent(survey.terrain.bounds)},
    townFade:{value:new T.Vector2(...survey.terrain.fade)},sunDirection:solar,...weather,...detail.uniforms};
  const tiles=Array.from({length:slots},(_,i)=>{
    const map={value:base}, rect={value:new T.Vector4(500,500,1,1)};
    U[`ink${i}`]=map;U[`rect${i}`]=rect;
    return {map,rect,key:null,pending:false};
  });
  let closed=false;
  const failed=new Set();
  function updateCharts(ll,d) {
    if(d>68) return;
    const [w,s,e,n]=meta.detail,du=(e-w)/meta.cols,dv=(n-s)/meta.rows;
    const cx=(ll[0]-w)/du,cy=(n-ll[1])/dv;
    const candidates=[];
    for(let j=Math.floor(cy)-1;j<=Math.floor(cy)+1;j++) for(let i=Math.floor(cx)-1;i<=Math.floor(cx)+1;i++) {
      if(i<0||j<0||i>=meta.cols||j>=meta.rows) continue;
      candidates.push({key:`${i}-${j}`,i,j,r:(i+.5-cx)**2+(j+.5-cy)**2});
    }
    const wanted=candidates.sort((a,b)=>a.r-b.r).slice(0,slots);
    for(const entry of wanted) {
      if(tiles.some(t=>t.key===entry.key)||failed.has(entry.key)) continue;
      if(tiles.filter(t=>t.pending).length>=2) break;
      const slot=tiles.find(t=>!t.pending && !wanted.some(v=>v.key===t.key));
      if(!slot) continue;
      slot.key=entry.key;slot.pending=true;
      const img=new Image();img.src=charts[`./assets/landcover/${entry.key}.png`];
      img.decode().then(()=>{
        if(closed) return;
        if(slot.map.value!==base) slot.map.value.dispose();
        slot.map.value=imageTexture(img,true);
        slot.rect.value.set(w+entry.i*du,n-(entry.j+1)*dv,du,dv);
      }).catch(error=>{
        failed.add(entry.key);console.warn('Rennatlas: Regionalkarte statt Detailausschnitt.',error);
      }).finally(()=>{slot.pending=false;if(!closed) invalidate();});
    }
  }
  const material=new T.MeshLambertMaterial({map:base});
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,U);
    shader.vertexShader=`attribute vec4 cell; varying vec2 vLL,vStreetUV; varying float vHeight; varying float vZone;varying float vSun;uniform vec3 sunDirection;uniform vec4 townInkBounds;
      ${terrainHeightGLSL}\n`+shader.vertexShader
      .replace('#include <beginnormal_vertex>',`vec2 ll=cell.xy+position.xy*cell.zw;
        // Interpolate street-scale UVs relative to the patch, not two nearly
        // equal Mercator world positions: subtracting those loses metres.
        vStreetUV=townInkBounds.z>0.?((cell.xy-townInkBounds.xy)+position.xy*cell.zw)/townInkBounds.zw:vec2(0.);
        vLL=ll;vec2 rad=radians(ll-vec2(${meridian},0.));
        float c=cos(rad.y),s=sin(rad.y),cl=cos(rad.x),sl=sin(rad.x);
        float dp=radians(ll.y-${parallel}),halfSin=sin(rad.x*.5),haversine=2.*halfSin*halfSin;
        vec3 up=normalize(vec3(c*sl,cos(dp)-${cp}*c*haversine,-sin(dp)-${sp}*c*haversine));
        vSun=dot(up,sunDirection);
        vec3 east=vec3(cl,-${cp}*sl,-${sp}*sl),north=cross(up,east);
        vec2 data=dataAt(ll);vHeight=data.x;vZone=data.y;
        bool townPoint=all(greaterThan(ll,townRect.xy)) && all(lessThan(ll,townRect.xy+townRect.zw));
        float dh=max(townPoint?.00012:.004,cell.z/${small?18:24}.);
        float gx=(dataAt(ll+vec2(dh,0.)).x-data.x)/(dh*111.2*max(.05,c));
        float gy=(dataAt(ll+vec2(0.,dh)).x-data.x)/(dh*111.2);
        vec3 objectNormal=normalize(up-east*gx-north*gy);`)
      .replace('#include <begin_vertex>',`float h=data.x-position.z*clamp(cell.z*.26,.085,18.);
        vec3 transformed=up*(${radius}.+h)-vec3(0.,${radius}.,0.);
        // Difference of two Earth radii loses road-scale relief on mobile GPUs.
        if(up.y>.25) transformed.y=h-(${radius}.+h)*dot(up.xz,up.xz)/(1.+up.y);`);
    const detailUniforms=tiles.map((_,i)=>`uniform sampler2D ink${i};uniform vec4 rect${i};`).join('\n');
    const sampleDetail=tiles.map((_,i)=>`vec2 a${i}=(ll-rect${i}.xy)/rect${i}.zw;
      if(all(greaterThanEqual(a${i},vec2(0.))) && all(lessThan(a${i},vec2(1.)))) col=texture2D(ink${i},a${i}).rgb;`).join('\n');
    shader.fragmentShader=`varying vec2 vLL,vStreetUV;varying float vHeight;varying float vZone;varying float vSun;uniform vec4 townInkBounds;
      uniform vec4 wxRect,cloudRect;uniform float wxOpacity;uniform sampler2D localWet,localCloud,earthDEM,alpsDEM;
      uniform vec4 region,homeRect,inkBounds,townRect;uniform sampler2D alpineMap,startMap,globalInk,printShade,localShade,townDEM;uniform float viewRange,streetInkMix;
      ${detailUniforms}
      float inkLine(float value,float weight) {
        float width=max(fwidth(value),.0001);
        return (1.-smoothstep(width*.18,width*weight,abs(fract(value+.5)-.5)))*(1.-smoothstep(.2,.6,width));
      }\n`+shader.fragmentShader.replace('#include <map_fragment>',`
        vec2 ll=vLL;${regionUV}
        vec2 atlasUV=vec2(ll.x/360.+.5,ll.y/180.+.5);
        vec3 col=texture2D(map,atlasUV).rgb;
        if(edge>0.) col=mix(col,texture2D(alpineMap,local).rgb,smoothstep(0.,.035,edge));
        if(viewRange<90.){
          ${sampleDetail}
          vec2 h=(ll-homeRect.xy)/homeRect.zw;
          if(all(greaterThan(h,vec2(0.))) && all(lessThan(h,vec2(1.)))) {
            vec2 e=min(h,1.-h);col=mix(col,texture2D(startMap,h).rgb,smoothstep(0.,.09,min(e.x,e.y)));
          }
        }
        if(inkBounds.x<3.) {
          vec2 uv=vStreetUV;
          if(townInkBounds.z<=0.) {
            float lat=radians(clamp(ll.y,-85.,85.));
            vec2 merc=vec2(atlasUV.x,(1.-log(tan(.7853981634+lat*.5))/3.14159265)*.5);
            uv=vec2(mod(merc.x-inkBounds.x,1.),merc.y-inkBounds.y)/inkBounds.zw;uv.y=1.-uv.y;
          }
          if(all(greaterThan(uv,vec2(0.))) && all(lessThan(uv,vec2(1.)))) {
            vec4 ink=texture2D(globalInk,uv);vec2 edgeInk=min(uv,1.-uv);
            vec3 paper=townInkBounds.z>0. && col.b>col.r*1.35 && col.g>col.r*1.35?vec3(.63,.53,.39):col;
            col=mix(col,mix(paper,ink.rgb,ink.a),streetInkMix*smoothstep(0.,.16,min(edgeInk.x,edgeInk.y)));
          }
        }
        float townMask=0.,surveyRoof=0.;
        vec2 townUV=(ll-townRect.xy)/townRect.zw;
        if(viewRange<120. && all(greaterThan(townUV,vec2(0.))) && all(lessThan(townUV,vec2(1.)))) {
          float ink=texture2D(townDEM,townUV).b;
          townMask=step(.002,ink);surveyRoof=smoothstep(.08,.17,ink);
          vec3 tone=mix(vec3(.26,.13,.09),vec3(.62,.36,.25),ink);
          col=mix(col,tone,surveyRoof*smoothstep(2.,7.,viewRange)*(1.-smoothstep(65.,120.,viewRange)));
        }
        bool water=col.b>col.r*1.35 && col.g>col.r*1.35;
        vec3 chartColour=col;
        vec2 km=vec2(ll.x*111.2*cos(radians(ll.y)),ll.y*111.2);
        if(!water) {
          float etched=texture2D(printShade,atlasUV).r;
          if(edge>0.) etched=mix(etched,texture2D(localShade,local).r,smoothstep(0.,.035,edge));
          col*=.70+.59*etched;
          float minor=inkLine(vHeight/${reliefScale*100},.92),major=inkLine(vHeight/${reliefScale*500},1.15);
          col*=1.-(minor*.072+major*.14)*(1.-smoothstep(65.,230.,viewRange));
          // A printed field and street-block pattern, never a photographic texture.
          float fields=1.-smoothstep(.04,.22,abs(vZone-5.));
          float blocks=(1.-townMask)*(1.-smoothstep(.04,.23,abs(vZone-6.)));
          vec2 lots=mat2(.91,.42,-.42,.91)*km;
          float block=max(inkLine(lots.x*8.,1.1),inkLine(lots.y*10.,1.1));
          col*=1.+(fields*(.08*sin(lots.x*15.)-.11*inkLine(lots.y*4.,1.)) +blocks*(block*.23-.05))*(1.-smoothstep(12.,40.,viewRange));
        }
        float grid=max(inkLine(ll.x/15.,.8),inkLine(ll.y/15.,.8));
        col=mix(col,vec3(.8,.86,.72),grid*.12*smoothstep(1800.,6000.,viewRange));
        vec2 wxUV=(ll-wxRect.xy)/wxRect.zw;
        if(all(greaterThanEqual(wxUV,vec2(0.))) && all(lessThanEqual(wxUV,vec2(1.)))) {
          vec4 wet=texture2D(localWet,wxUV);
          col*=1.-.13*wet.r;
          if(!water) col=mix(col,vec3(.8,.87,.88),.17*wet.g);
        }
        vec2 cuv=(ll-cloudRect.xy)/cloudRect.zw;
        if(wxOpacity>0. && all(greaterThan(cuv,vec2(0.))) && all(lessThan(cuv,vec2(1.)))) {
          vec4 sky=texture2D(localCloud,cuv);col*=1.-.12*sky.r*sky.a*wxOpacity;
        }
        diffuseColor.rgb*=col;`)
      .replace('#include <opaque_fragment>',`float night=1.-smoothstep(-.12,.04,vSun);
        if(night>0.) {
        float paved=1.-smoothstep(.008,.055,distance(chartColour,vec3(.738,.672,.474)));
        float landCode=edge>0.?texture2D(alpsDEM,local).b*255.:texture2D(earthDEM,atlasUV).b*255.;
        float built=max(1.-smoothstep(.12,.48,abs(landCode-6.)),1.-smoothstep(.01,.07,distance(chartColour,vec3(.651,.468,.356))));
        vec2 block=mat2(.91,.42,-.42,.91)*km*7.7;
        float lit=step(.24,fract(sin(dot(mod(floor(block),4096.),vec2(23.19,63.73)))*43758.54));
        float dots=exp(-19.*dot(fract(block)-.5,fract(block)-.5))*lit;
        float aggregate=smoothstep(.22,1.1,max(fwidth(block.x),fwidth(block.y)));
        float towns=built*mix(dots,.23,aggregate)*mix(.15,1.,smoothstep(3.,35.,viewRange));
        towns=mix(towns,surveyRoof*.18*smoothstep(1.,8.,viewRange),townMask);
        outgoingLight*=mix(vec3(1.),vec3(.28,.43,.70),night);
        outgoingLight+=night*(diffuseColor.rgb*vec3(.018,.035,.065)+vec3(1.,.51,.17)*
          (towns*.95+(water?0.:paved*(.018+.43*built))));
        }
        #include <opaque_fragment>`);
  };
  const capacity=490, grid=small?18:24, {geo,cells}=patchMesh(grid,capacity);
  const mesh=new T.Mesh(geo,material);mesh.frustumCulled=false;mesh.receiveShadow=true;mesh.renderOrder=-2;scene.add(mesh);
  const frustum=new T.Frustum(), vp=new T.Matrix4(), sphere=new T.Sphere(), point=new T.Vector3();
  const root=[], cache=new Map();
  const [townW,townS,townE,townN]=survey.terrain.bounds;
  function node(lon,lat,span,level) {
    const mid=[lon+span/2,lat+span/2],axis=normal(...mid), rad=span*radians;
    const angular=.53*rad*Math.hypot(1,Math.cos(Math.max(0,Math.abs(mid[1])-span*.5)*radians));
    return {lon,lat,span,level,axis,angular,mid,alt:field.height(...mid)};
  }
  for(let j=0;j<4;j++) for(let i=0;i<8;i++) root.push(node(-180+i*45,-90+j*45,45,0));
  function children(n) {
    const key=`${n.lon},${n.lat},${n.level}`;
    if(cache.has(key)) return cache.get(key);
    const d=n.span/2, out=[];
    for(const y of [0,d]) for(const x of [0,d]) out.push(node(n.lon+x,n.lat+y,d,n.level+1));
    if(cache.size>2400) cache.clear();
    cache.set(key,out);return out;
  }
  function update(camera,target,range) {
    U.viewRange.value=range;
    updateCharts(geographic(target.x,target.y,target.z),range);
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const eye=camera.position, r=Math.hypot(eye.x,eye.y+radius,eye.z), altitude=Math.max(.08,r-radius);
    const horizon=Math.acos(clamp(radius/(r+14),0,1));
    let count=0;
    const pending=root.slice();
    while(pending.length) {
      const n=pending.pop(),a=n.axis, dot=(eye.x*a[0]+(eye.y+radius)*a[1]+eye.z*a[2])/r;
      if(dot<Math.cos(horizon+n.angular+.012)) continue;
      point.set(a[0]*(radius+n.alt),a[1]*(radius+n.alt)-radius,a[2]*(radius+n.alt));
      const arc=radius*n.angular;
      sphere.center.copy(point);sphere.radius=arc+Math.min(11,arc*.9+.2);
      if(!frustum.intersectsSphere(sphere)) continue;
      const near=Math.max(.08,(altitude-n.alt)*.42,point.distanceTo(eye)-arc);
      const alpine=n.lon<meta.alps[2] && n.lon+n.span>meta.alps[0] && n.lat<meta.alps[3] && n.lat+n.span>meta.alps[1];
      const spacing=n.span*111.2/grid;
      const detailed=alpine || (detail.hasHeight() && near<240);
      const townPatch=range<22 && n.lon<townE && n.lon+n.span>townW && n.lat<townN && n.lat+n.span>townS;
      const streetScale=alpine&&range<.65&&near<.5;
      if(spacing>(townPatch?.008:streetScale?.018:detailed?.09:1.6) && spacing>near*(townPatch||streetScale?.032:small?.073:.059)
          && count+pending.length+4<capacity && n.level<(townPatch?16:streetScale?15:13)) {
        const kids=children(n);
        for(const child of kids) child.order=eye.x*child.axis[0]+(eye.y+radius)*child.axis[1]+eye.z*child.axis[2];
        pending.push(...kids.sort((a,b)=>a.order-b.order));
      }
      else {cells.setXYZW(count++,n.lon,n.lat,n.span,n.span);}
    }
    geo.instanceCount=count;cells.clearUpdateRanges();cells.addUpdateRange(0,count*4);cells.needsUpdate=true;
  }
  return {update,terrainUniforms:U,dispose(){
    closed=true;for(const t of [regional,start,world,alps,town,shade,localShade,...tiles.map(t=>t.map.value)]) if(t!==base) t.dispose();
    // The scene owns the material, base map and geometry.
  }};
}
