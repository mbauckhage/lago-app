import * as T from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { countryRings, unproject } from './illustration.js';
import { clamp, worldXZ } from './flight-path.js';
import extent from './assets/extent.json';
import heightUrl from './assets/swiss-height.png';
import surfaceUrl from './assets/swiss-surface.webp';
import homeUrl from './assets/rapperswil.webp';
import earthUrl from './assets/blue-marble.webp';
import cloudUrl from './assets/clouds.webp';

const [west, south, east, north] = extent.bounds;
const [left, top] = worldXZ([west, north]), [right, bottom] = worldXZ([east, south]);
const verticalScale = .0018; // metres to atlas kilometres, with 1.8x vertical relief
const detailUrls = import.meta.glob('./assets/detail/*.webp', { eager: true, query: '?url', import: 'default' });

export async function loadAtlas(signal) {
  const images = await Promise.all([heightUrl, surfaceUrl, homeUrl, earthUrl, cloudUrl].map(async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    signal.throwIfAborted();
    return img;
  }));
  return images;
}

function texture(image, anisotropy = 1) {
  const result = new T.Texture(image);
  result.colorSpace = T.SRGBColorSpace;
  result.anisotropy = anisotropy;
  result.needsUpdate = true;
  return result;
}

export function heightField(image, step) {
  const { width, height } = image;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const nx = (width - 1) / step + 1, nz = (height - 1) / step + 1;
  const data = new Float32Array(nx * nz), cover = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = (j * step * width + i * step) * 4;
    data[j * nx + i] = (256 * rgba[k] + rgba[k + 1]) * verticalScale;
    cover[j * nx + i] = rgba[k + 2];
  }
  const dx = (right - left) / (nx - 1), dz = (bottom - top) / (nz - 1);
  function at(x, z) {
    const u = clamp((x - left) / dx, 0, nx - 1), v = clamp((z - top) / dz, 0, nz - 1);
    const i = Math.min(nx - 2, Math.floor(u)), j = Math.min(nz - 2, Math.floor(v));
    const a = i + j * nx, s = u - i, t = v - j;
    // Sample the *rendered triangles*, not a bilinear surface that the road could cut through.
    return s + t <= 1 ? data[a] + s * (data[a+1]-data[a]) + t * (data[a+nx]-data[a]) :
      data[a+nx+1] + (1-s) * (data[a+nx]-data[a+nx+1]) + (1-t) * (data[a+1]-data[a+nx+1]);
  }
  function land(x, z) {
    const i = Math.round((x - left) / dx), j = Math.round((z - top) / dz);
    return i >= 0 && i < nx && j >= 0 && j < nz ? cover[j * nx + i] : 0;
  }
  return { nx, nz, dx, dz, left, top, right, bottom, data, cover, at, land };
}

function terrainTile(field, tx, tz, stride) {
  const { nx, nz, dx, dz, data, cover } = field;
  const cw=(nx-1)/extent.tiles, ch=(nz-1)/extent.tiles, cols=cw/stride+1, rows=ch/stride+1;
  const positions=[], normals=[], uvs=[], indices=[];
  function vertex(i,j,skirt=false) {
    const k=j*nx+i;
    positions.push(left+i*dx,data[k]-(skirt?1.5:0),top+j*dz);
    uvs.push(i/(nx-1),1-j/(nz-1));
    const x=(data[j*nx+Math.max(0,i-1)]-data[j*nx+Math.min(nx-1,i+1)])/(2*dx);
    const z=(data[Math.max(0,j-1)*nx+i]-data[Math.min(nz-1,j+1)*nx+i])/(2*dz);
    const len=Math.hypot(x,1,z);normals.push(x/len,1/len,z/len);
  }
  for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) {
    const x=tx*cw+i*stride, z=tz*ch+j*stride, k=z*nx+x;
    vertex(x,z);
    if (i<cols-1 && j<rows-1 && (cover[k] || cover[k+stride] || cover[k+stride*nx] || cover[k+stride*(nx+1)])) {
      const a=j*cols+i;
      indices.push(a,a+cols,a+1,a+1,a+cols,a+cols+1);
    }
  }
  // Skirts hide sub-pixel cracks where near and distant mesh resolutions meet.
  for (const [count,offset,inc] of [[cols,0,1],[rows,cols-1,cols],[cols,cols*rows-1,-1],[rows,(rows-1)*cols,-cols]]) {
    let prev;
    for (let i=0;i<count;i++) {
      const k=offset+i*inc, at=positions.length/3;
      vertex(tx*cw+(k%cols)*stride,tz*ch+Math.floor(k/cols)*stride,true);
      if (i) indices.push(k-inc,prev,k,k,prev,at);
      prev=at;
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geo.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export function buildRelief(scene, field, images, anisotropy, invalidate, small) {
  const base=texture(images[1],anisotropy), home=texture(images[2],anisotropy);
  const [w,s,e,n] = extent.home;
  const homeRect=new T.Vector4((w-west)/(east-west),(s-south)/(north-south),(e-w)/(east-west),(n-s)/(north-south));
  const tiles=[], count=extent.tiles, tw=(right-left)/count, th=(bottom-top)/count;
  let pending=0, dead=false, tick=0;
  for (let j=0;j<count;j++) for (let i=0;i<count;i++) {
    const url=detailUrls[`./assets/detail/${i}-${j}.webp`];
    if (!url) continue;
    const material=new T.MeshLambertMaterial({map:base,alphaTest:.45});
    const local={value:base}, mix={value:0}, rect=new T.Vector2(i,count-j-1);
    material.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,{homeMap:{value:home},homeRect:{value:homeRect},tileMap:local,tileMix:mix,tileIndex:{value:rect}});
      shader.fragmentShader='uniform sampler2D homeMap,tileMap;\nuniform vec4 homeRect;\nuniform vec2 tileIndex;\nuniform float tileMix;\n'+
        shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        if(tileMix>.5) diffuseColor.rgb=texture2D(tileMap, vMapUv*${count.toFixed(1)}-tileIndex).rgb;
        vec2 localUV = (vMapUv - homeRect.xy) / homeRect.zw;
        if (all(greaterThan(localUV, vec2(0.))) && all(lessThan(localUV, vec2(1.)))) {
          vec2 edge = min(localUV, 1. - localUV);
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(homeMap, localUV).rgb, smoothstep(0., .23, min(edge.x, edge.y)));
        }`);
    };
    const coarse=terrainTile(field,i,j,small?2:4), mesh=new T.Mesh(coarse,material);
    mesh.receiveShadow=true;
    scene.add(mesh);
    tiles.push({i,j,url,mesh,coarse,local,mix,last:0,cx:left+(i+.5)*tw,cz:top+(j+.5)*th});
  }
  function evict(tile) {
    tile.local.value.dispose();tile.local.value=base;tile.mix.value=0;
  }
  function update(target,distance) {
    tick++;
    const wants=[];
    for (const tile of tiles) {
      const near=Math.hypot(Math.max(0,Math.abs(tile.cx-target.x)-tw*.5),Math.max(0,Math.abs(tile.cz-target.z)-th*.5));
      const close=distance<115 && near<Math.min(62,1.4*distance+12);
      if (close && !tile.fine) tile.fine=terrainTile(field,tile.i,tile.j,1);
      tile.mesh.geometry=close?tile.fine:tile.coarse;
      if (distance<70 && near<Math.min(28,distance+6)) {
        tile.last=tick;
        if (!tile.mix.value && !tile.loading && !tile.failed) wants.push([tile,near]);
      }
    }
    const loaded=tiles.filter(t=>t.mix.value && t.last!==tick).sort((a,b)=>a.last-b.last);
    const excess=tiles.filter(t=>t.mix.value).length-(small?5:8);
    for (let i=0;i<Math.min(excess,loaded.length);i++) evict(loaded[i]);
    for (const [tile] of wants.sort((a,b)=>a[1]-b[1]).slice(0,2-pending)) {
      tile.loading=true;pending++;
      const image=new Image();image.src=tile.url;
      image.decode().then(()=>{
        if (!dead && tile.last===tick) { tile.local.value=texture(image,anisotropy);tile.mix.value=1; }
      }).catch(err=>{
        tile.failed=true;
        console.warn('Rennatlas: Detailbild nicht verfügbar; das Landesbild bleibt sichtbar.',err);
      }).finally(()=>{tile.loading=false;pending--;if (!dead) invalidate();});
    }
  }

  const wall = [], colors = [], line = [];
  const upper = new T.Color('#71877d'), lower = new T.Color('#213946');
  const edge = countryRings[0].map(ll => {
    const [x,z] = worldXZ(ll);
    return [x, field.at(x,z), z];
  });
  for (let i = 1; i < edge.length; i++) {
    const a = edge[i-1], b = edge[i], c = [a[0], -2.2, a[2]], d = [b[0], -2.2, b[2]];
    wall.push(...a, ...b, ...c, ...c, ...b, ...d);
    for (const col of [upper,upper,lower,lower,upper,lower]) colors.push(col.r, col.g, col.b);
    line.push(...a);
  }
  const sides = new T.BufferGeometry();
  sides.setAttribute('position', new T.Float32BufferAttribute(wall, 3));
  sides.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  scene.add(new T.Mesh(sides, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })));
  const rim = new T.BufferGeometry();
  rim.setAttribute('position', new T.Float32BufferAttribute(line, 3));
  scene.add(new T.LineLoop(rim, new T.LineBasicMaterial({ color: '#b5c3a6', transparent: true, opacity: .48 })));
  return {update, dispose() {
    dead=true; home.dispose();
    for (const t of tiles) {
      if (t.mix.value) evict(t);
      if (t.mesh.geometry!==t.coarse) t.coarse.dispose();
      if (t.fine && t.mesh.geometry!==t.fine) t.fine.dispose();
    }
  }};
}

export function buildCourse(scene, course, field) {
  const points = course.path.map(p => worldXZ(unproject(p)));
  const segments = [
    [0, course.dockIndex * 32, 'water'],
    [course.dockIndex * 32, course.railStartIndex, 'road'],
    [course.railStartIndex, course.railEndIndex, 'rail'],
    [course.railEndIndex, points.length - 1, 'road']
  ];
  const lines = [];
  for (const [first, last, kind] of segments) {
    const vertices = [], uv = [], indices = [], centre = [];
    let km = 0;
    for (let i = first; i <= last; i++) {
      const [x,z] = points[i];
      const before = points[Math.max(0,i-1)], after = points[Math.min(i+1,points.length-1)];
      const dx = after[0]-before[0], dz = after[1]-before[1], len = Math.hypot(dx,dz) || 1;
      if (i > first) km += Math.hypot(x-before[0], z-before[1]);
      for (const side of [-1,1]) {
        const halfWidth=kind==='water'?.045:kind==='rail'?.09:.115;
        const px = x - side * halfWidth * dz/len, pz = z + side * halfWidth * dx/len;
        vertices.push(px, field.at(px,pz)+.045, pz);
        uv.push((side+1)/2, km);
      }
      if (i > first) {
        const a = 2*(i-first-1);
        indices.push(a,a+1,a+2,a+2,a+1,a+3);
      }
      if ((i-first) % 3 === 0 || i === last) centre.push(x,field.at(x,z)+.09,z);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices,3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uv,2));
    geometry.setIndex(indices);
    const ribbon = new T.ShaderMaterial({
      side: T.DoubleSide,
      vertexShader: `varying vec2 track; void main(){track=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 track; void main(){
        float side=abs(track.x-.5)*2.;
        vec3 color=${kind === 'road' ? `mix(vec3(.085,.085,.075), mix(vec3(1.,.22,.075),vec3(.99,.88,.69),step(.5,fract(track.y*1.6))),smoothstep(.59,.72,side))` :
          kind === 'water' ? `vec3(.13,.74,.85)` : `mix(vec3(.22,.15,.12),vec3(.81,.8,.71),step(.48,side)*step(side,.74))`};
        ${kind === 'water' ? 'if(fract(track.y*2.)>.64) discard;' : ''}
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`
    });
    scene.add(new T.Mesh(geometry,ribbon));
    const lineGeo = new LineGeometry();
    lineGeo.setPositions(centre);
    const mat = new LineMaterial({ color: kind === 'water' ? '#88eff3' : kind === 'rail' ? '#ffc579' : '#ff7749',
      linewidth: 2.6, transparent: true, dashed: kind !== 'road', dashSize: .55, gapSize: .4, depthWrite: false });
    const trace = new Line2(lineGeo, mat);
    trace.computeLineDistances();
    scene.add(trace);
    lines.push(mat);
  }
  return distance => {
    for (const material of lines) {
      material.opacity = clamp(.25 + distance/65, .35, 1);
      material.depthTest=distance<110;
    }
  };
}

export { texture };
