import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import Fastify from 'fastify';
import {Triangle,Vector3} from 'three';
import {memberHomeOverlay,setupRaceBuildings} from '../server/race-buildings.js';
import {accentSurveyVertices,readSurveyTile,survey,surveyedTown,surveyPlaces,touchesSurvey,townTerrainWeight} from '../src/crew-race/rapperswil-data.js';
import {radius} from '../src/crew-race/geodesy.js';

const catalogue=JSON.parse(gunzipSync(readFileSync(new URL('../server/data/rapperswil.json.gz',import.meta.url))));
const sample=Object.keys(catalogue.addresses).filter(name=>{
  const r=catalogue.buildings[catalogue.addresses[name]];
  return Object.values(r.ranges).flat().length===1 && surveyedTown(...r.ll) && townTerrainWeight(...r.ll)===1;
});
const usedEgids=new Set();
const selection=sample.filter(address=>{
  const egid=catalogue.addresses[address];
  if(usedEgids.has(egid)) return false;
  usedEgids.add(egid);return true;
}).slice(0,5);
const homeRows=selection.map((address,i)=>{
  const egid=catalogue.addresses[address],ll=catalogue.buildings[egid].ll;
  return {id:101+i,name:`Fictitious rider ${i+1}`,home_egid:egid,home_lat:ll[1],home_lon:ll[0],home_visible:true};
});

test('all municipal shells are neutral; the chosen register entries accent only their surveyed walls and roofs',()=>{
  assert.ok(!Object.hasOwn(survey,'targets'));
  const overlay=memberHomeOverlay(homeRows),places=surveyPlaces(overlay);
  const stats=places.map(a=>({a,record:catalogue.buildings[a.egid],walls:0,roofs:0,total:0,distance:Infinity,low:Infinity,high:-Infinity,tiles:new Set()}));
  const tri=new Triangle(),nearest=new Vector3(),centre=new Vector3(0,-radius,0),scale=1/(1000*survey.quant);
  const digest=createHash('sha256');let total=0,objects=0;
  for(const t of survey.tiles) {
    const bytes=readFileSync(new URL(`../src/crew-race/assets/rapperswil/${t.key}.rjb.gz`,import.meta.url));digest.update(bytes);
    const raw=gunzipSync(bytes);
    const {vertices,indices,edges}=readSurveyTile(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),t);
    const n=vertices.length/4;assert.ok(edges.every(i=>i<n) && indices.every(i=>i<n));
    for(let i=3;i<vertices.length;i+=4) assert.ok(vertices[i]>=0&&vertices[i]<=2);
    const owners=new Uint32Array(n);
    for(const [j,{a}] of stats.entries()) {
      const ranges=a.ranges[t.key]??[];accentSurveyVertices(vertices,ranges,a.slot);
      for(const [start,count] of ranges) owners.fill(j+1,start,start+count);
    }
    const vertex=(out,i)=>out.fromArray(vertices,4*i).multiplyScalar(scale).add(new Vector3(...t.origin));
    for(let i=0;i<indices.length;i+=3) {
      const [a,b,c]=[indices[i],indices[i+1],indices[i+2]],tag=vertices[4*a+3];
      assert.equal(tag,vertices[4*b+3]);assert.equal(tag,vertices[4*c+3]);
      assert.equal(tag>=3,owners[a]!==0);
      if(tag<3) continue;
      assert.equal(owners[a],owners[b]);assert.equal(owners[a],owners[c]);
      const row=stats[owners[a]-1];row.total++;row.tiles.add(t.key);
      assert.equal(Math.floor(tag/3),row.a.slot);
      vertex(tri.a,a);vertex(tri.b,b);vertex(tri.c,c);
      for(const p of [tri.a,tri.b,tri.c]) {
        const height=(p.distanceTo(centre)-radius)*1000;
        row.low=Math.min(row.low,height);row.high=Math.max(row.high,height);
      }
      if(tag%3===0) row.walls++;
      if(tag%3===1) {
        row.roofs++;const anchor=new Vector3(...row.a.anchor);
        row.distance=Math.min(row.distance,tri.closestPointToPoint(anchor,nearest).distanceTo(anchor)*1000);
      }
    }
    total+=indices.length/3;objects+=t.buildings;
  }
  assert.equal(digest.digest('hex').slice(0,24),overlay.revision);
  assert.equal(total,survey.triangles);assert.equal(objects,survey.objects);assert.ok(objects>=survey.registeredBuildings);
  assert.equal(new Set(places.slice(0,5).map(a=>a.slot)).size,Math.min(5,places.length));
  for(const [i,{a,record,walls,roofs,total,distance,low,high,tiles}] of stats.entries()) {
    assert.equal(a.egid,catalogue.addresses[selection[i]]);assert.ok(walls>0&&roofs>0);assert.equal(total,record.triangles);
    assert.deepEqual([...tiles].sort(),a.tiles.toSorted());
    assert.ok(surveyedTown(...record.ll));
    assert.ok(distance<.05,`${a.label}: focus is ${distance} m from the actual roof`);
    if(Object.values(a.ranges).flat().length===1) assert.ok(Math.abs((high-low)-a.size[2])<.09,`${a.label}: vertical scale changed`);
    assert.ok(Math.abs(high-survey.terrain.datum-record.top)<.05,`${a.label}: wrong height datum`);
  }
  assert.ok(survey.maxEdgeErrorMetres<Math.sqrt(3)/survey.quant);
});

test('stale survey revisions and malformed dynamic home targets are rejected',()=>{
  const overlay=memberHomeOverlay(homeRows.slice(0,1));
  assert.throws(()=>surveyPlaces({...overlay,revision:'old'}),/Vermessungsstand/);
  assert.throws(()=>surveyPlaces({...overlay,targets:[{...overlay.targets[0],slot:99}]}),/Ungültige/);
  assert.deepEqual(surveyPlaces(memberHomeOverlay([])),[]);
});

test('member homes follow the saved owner identity and shared EGID, never standings order',()=>{
  const [address]=sample,egid=catalogue.addresses[address],ll=catalogue.buildings[egid].ll;
  const overlay=memberHomeOverlay([
    {id:24,name:'Nilo Bergwind',home_egid:egid,home_lat:ll[1],home_lon:ll[0],home_visible:true},
    {id:18,name:'Alva Licht',home_egid:egid,home_lat:ll[1],home_lon:ll[0],home_visible:true},
    {id:19,name:'Hidden Rider',home_egid:egid,home_lat:ll[1],home_lon:ll[0],home_visible:false}
  ]);
  const places=surveyPlaces(overlay);
  assert.equal(places.length,1);
  assert.equal(places[0].label,'Nilo Bergwind & Alva Licht');
  assert.equal(places[0].egid,egid);
  const external=surveyPlaces(memberHomeOverlay([{
    id:25,name:'Miro Moos',home_egid:999999999,home_lon:8.7,home_lat:47.3,home_visible:true,
    home_footprint:{coordinates:[[8.7,47.3],[8.7001,47.3],[8.7001,47.3001],[8.7,47.3]],height:7}
  }]));
  assert.equal(external[0].label,'Miro Moos');
  assert.equal(external[0].footprint.height,7);
  const approximate=surveyPlaces(memberHomeOverlay([{
    id:26,name:'Fina Wolke',home_egid:999999998,home_lon:8.7,home_lat:47.3,home_visible:true,home_footprint:null
  }]));
  assert.equal(approximate[0].source,'approximate');
  assert.equal(approximate[0].footprint,null);
});

test('a crew map requires current membership and never returns another crew’s homes',async t=>{
  const app=Fastify();t.after(()=>app.close());
  const error=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
  const egid=catalogue.addresses[sample[0]],ll=catalogue.buildings[egid].ll;
  const homes=[
    {id:17,name:'Lea Keller',home_egid:egid,home_lat:ll[1],home_lon:ll[0],home_visible:true},
    {id:18,name:'Noah Frei',home_egid:egid,home_lat:ll[1],home_lon:ll[0],home_visible:false}
  ];
  const member=async req=>{
    if(!req.headers.session) throw error(401,'Sign in');
    if(req.headers.session==='pending') throw error(403,'Pending');
    return {id:req.headers.session==='crew'?1:2};
  };
  const db={query:async(sql,[viewer,group])=>{
    assert.match(sql,/h\.all_crews OR h\.revision=gm\.shared_home_revision/);
    assert.match(sql,/homes.group_name=viewer.group_name/);
    if(viewer!==1) return {rows:[]};
    if(group==='North & West') return {rows:homes.filter(h=>h.home_visible)};
    if(group==='private') return {rows:[{id:null}]};
    return {rows:[]};
  }};
  setupRaceBuildings(app,db,member,error);
  const headers={session:'crew'};
  assert.equal((await app.inject({url:'/api/race/buildings',headers})).statusCode,400);
  assert.equal((await app.inject({url:'/api/race/buildings?group=unknown',headers})).statusCode,403);
  assert.deepEqual((await app.inject({url:'/api/race/buildings?group=private',headers})).json().targets,[]);
  for(const [session,status] of [['',401],['pending',403],['other',403],['crew',200]]) {
    const res=await app.inject({url:'/api/race/buildings?group=North%20%26%20West',headers:{session}});
    assert.equal(res.statusCode,status,res.body);assert.equal(res.headers['cache-control'],'private, no-store');
    if(status===200) assert.deepEqual(surveyPlaces(res.json()).map(a=>[a.label,a.egid]),[['Lea Keller',egid]]);
    else assert.equal(res.json().targets,undefined);
  }
});

test('local survey coverage does not replace neighbouring towns; corrupted tiles are not accepted',()=>{
  assert.ok(surveyedTown(8.815,47.226));assert.ok(!surveyedTown(8.805,47.202));
  assert.equal(townTerrainWeight(8.54,47.38),0);
  const [x,y]=survey.boundary[0][0][0];
  assert.ok(touchesSurvey(x-.0001,y-.0001,x+.0001,y+.0001));assert.ok(!touchesSurvey(8.75,47.20,8.76,47.21));
  const t=survey.tiles[0];assert.throws(()=>readSurveyTile(new ArrayBuffer(16),t),/Unvollständiges/);
  assert.throws(()=>readSurveyTile(new ArrayBuffer(t.bytes),t),/Ungültiges/);
});
