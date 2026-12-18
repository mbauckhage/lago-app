import * as T from 'three';
import {clamp,ease,geographic,radians,surfacePoint,wrap} from './geodesy.js';

const seed=i=>{const f=Math.sin(i*12.9898+78.233)*43758.5453;return f-Math.floor(f);};
const schematicKm=9;

// Each proxy bounds a soft ellipsoid. Integrate its view-ray chord analytically:
// one instanced draw, no noise volume, iterative ray march or offscreen pass.
export function upperClouds(scene,small,sun,cloudsAt,background,heightAt) {
  const ring=small?3:4,cell=small?.28:.22,reach=cell*111*(ring-.6);
  const strands=small?1:2,limit=(2*ring+1)**2*strands;
  const geometry=new T.InstancedBufferGeometry().copy(new T.SphereGeometry(1.16,8,5));
  const attribute=(name,size)=>{
    const a=new T.InstancedBufferAttribute(new Float32Array(limit*size),size).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute(name,a);return a;
  };
  const centers=attribute('origin',3),axes=attribute('radii',3),params=attribute('bank',3);
  const uniforms={sun,wxOpacity:{value:0},reach:{value:reach}};
  const material=new T.ShaderMaterial({name:'AtlasCloudHigh',side:T.BackSide,transparent:true,depthWrite:false,uniforms,
    vertexShader:`attribute vec3 origin,radii,bank;uniform vec3 sun;uniform float reach;
      varying vec3 point,eye,light;varying float mass,phase,day;
      void main(){
        vec3 up=normalize(origin+vec3(0.,6371.,0.)),ref=abs(up.z)>.96?vec3(1.,0.,0.):vec3(0.,0.,1.);
        vec3 east=normalize(cross(up,ref)),across=cross(east,up);
        vec3 along=east*cos(bank.x)+across*sin(bank.x),side=cross(along,up);
        vec3 d=cameraPosition-origin;
        eye=vec3(dot(d,along),dot(d,up),dot(d,side))/radii;
        point=position;
        light=vec3(dot(sun,along),dot(sun,up),dot(sun,side));
        day=smoothstep(-.12,.13,light.y);
        mass=bank.y*(1.-smoothstep(reach*.74,reach,length(d-up*dot(d,up))));phase=bank.z;
        vec3 p=position*radii;
        gl_Position=projectionMatrix*viewMatrix*vec4(origin+along*p.x+up*p.y+side*p.z,1.);
      }`,
    fragmentShader:`uniform float wxOpacity;varying vec3 point,eye,light;varying float mass,phase,day;
      void main(){
        vec3 ray=normalize(point-eye),foot=point-ray*dot(point,ray);
        float depth=1.-dot(foot,foot);if(depth<=0.)discard;
        float halfChord=sqrt(depth),path=halfChord-clamp(dot(eye,ray),-halfChord,halfChord);
        vec3 sampleAt=foot-ray*halfChord*.45;
        float fibre=sampleAt.z*13.+sampleAt.y*2.+3.6*sampleAt.x*sampleAt.x+phase;
        float strands=.24+.76*smoothstep(-.86,.8,sin(fibre)+.52*sin(2.4*fibre+sampleAt.x*3.));
        float alpha=wxOpacity*mass*path*.5*depth*strands;
        vec3 n=normalize(foot-ray*halfChord);
        float rim=.5+.5*dot(n,light);
        vec3 lit=mix(vec3(.64,.73,.81),vec3(1.,.98,.91),rim);
        gl_FragColor=vec4(mix(vec3(.12,.16,.24),lit,day),alpha);
      }`});
  const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;mesh.visible=false;scene.add(mesh);
  let previous='',count=0;
  const up=new T.Vector3(),along=new T.Vector3(),side=new T.Vector3(),d=new T.Vector3(),ref=new T.Vector3();
  function update(camera,alt,opacity,now,revision) {
    mesh.visible=false;
    if(opacity<=0) return 0;
    const {x,y,z}=camera.position;
    const [lon,lat]=geographic(x,y,z),j=Math.floor((lat+90)/cell);
    const cols=row=>Math.max(1,Math.round(360/cell*Math.cos(((row+.5)*cell-90)*radians)));
    const col=row=>Math.floor((lon+180)/360*cols(row));
    const key=`${j}/${col(j)}/${revision}/${Math.floor(now/60000)}`;
    if(key!==previous) {
      count=0;previous=key;
      for(let row=j-ring;row<=j+ring;row++) {
        const n=cols(row);
        for(let dx=-ring;dx<=Math.min(ring,n-ring-1);dx++) {
          const i=wrap(col(row)+dx,n),id=row*4096+i;
          const x=(i+.25+.5*seed(id))/n*360-180,y=(row+.25+.5*seed(id+1))*cell-90;
          if(Math.abs(y)>=90) continue;
          const [,,high,w]=cloudsAt(x,y);
          const mass=high*w+(w<1?(1-w)*background(x,y):0);
          if(mass<=.015) continue;
          const metres=w>0?heightAt(x,y,now):null;
          const h=metres==null?schematicKm:metres/1000;
          const yaw=.24+.37*Math.sin(x*.45+y*.6)+.28*(seed(id+2)-.5);
          for(let k=0;k<strands;k++) {
            const s=seed(id+5+k),width=cell*111*(.49+.32*s),depth=cell*111*(.18+.13*seed(id+8+k));
            const z=y+k*cell*.22;
            centers.setXYZ(count,...surfacePoint(x,z,h+(k-.5*(strands-1))*.24));
            axes.setXYZ(count,width,.30+.36*s,depth);
            params.setXYZ(count,yaw+.12*k,mass*(small?.74:.64),id%61+k*2.7);count++;
          }
        }
      }
      geometry.instanceCount=count;
      for(const a of [centers,axes,params]) a.needsUpdate=true;
    }
    uniforms.wxOpacity.value=opacity;mesh.visible=count>0;
    if(!mesh.visible||alt<4||alt>15) return 0;
    let mist=0;
    for(let i=0;i<count;i++) {
      up.fromBufferAttribute(centers,i);d.subVectors(camera.position,up);
      if(d.lengthSq()>axes.getX(i)**2) continue;
      up.y+=6371;up.normalize();
      const y=d.dot(up)/axes.getY(i);if(Math.abs(y)>=1) continue;
      ref.set(Math.abs(up.z)>.96?1:0,0,Math.abs(up.z)>.96?0:1);
      along.crossVectors(up,ref).normalize().applyAxisAngle(up,-params.getX(i));side.crossVectors(along,up);
      const r2=y*y+(d.dot(along)/axes.getX(i))**2+(d.dot(side)/axes.getZ(i))**2;
      mist=Math.max(mist,params.getY(i)*ease(clamp(1-r2,0,1)));
    }
    return .46*mist*opacity;
  }
  return {update};
}
