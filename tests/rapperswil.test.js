import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import Fastify from 'fastify';
import {Triangle,Vector3} from 'three';
import {raceBuildingOverlay,setupRaceBuildings} from '../server/race-buildings.js';
import {accentSurveyVertices,readSurveyTile,survey,surveyedTown,surveyPlaces,touchesSurvey,townTerrainWeight} from '../src/crew-race/rapperswil-data.js';
import {radius} from '../src/crew-race/geodesy.js';

const catalogue=JSON.parse(gunzipSync(readFileSync(new URL('../server/data/rapperswil.json.gz',import.meta.url))));
const sample=Object.keys(catalogue.addresses).filter(name=>{
  const r=catalogue.buildings[catalogue.addresses[name]];
  return Object.values(r.ranges).flat().length===1 && surveyedTown(...r.ll) && townTerrainWeight(...r.ll)===1;
});
const configured=JSON.parse(process.env.LAGO_RACE_BUILDINGS || '[]');
const selection=configured.length?configured:[0,.2,.4,.6,.8].map(f=>sample[Math.floor(f*sample.length)]);

test('all municipal shells are neutral; the chosen register entries accent only their surveyed walls and roofs',()=>{
  assert.ok(!Object.hasOwn(survey,'targets'));
  const overlay=raceBuildingOverlay(JSON.stringify(selection)),places=surveyPlaces(overlay);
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

test('stale survey revisions, unknown or duplicate register selections are rejected',()=>{
  const [name]=sample,overlay=raceBuildingOverlay(JSON.stringify([name]));
  assert.throws(()=>surveyPlaces({...overlay,revision:'old'}),/Vermessungsstand/);
  assert.throws(()=>raceBuildingOverlay('["Not in the register"]'),/entry 1/);
  assert.throws(()=>raceBuildingOverlay(JSON.stringify([name,name])),/entry 2/);
  assert.deepEqual(surveyPlaces(raceBuildingOverlay(undefined)),[]);
});

test('only an approved member of the standings crew receives the selected overlay',async t=>{
  const app=Fastify();t.after(()=>app.close());
  const error=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
  const member=async req=>{
    if(!req.headers.session) throw error(401,'Sign in');
    if(req.headers.session==='pending') throw error(403,'Pending');
    return {id:req.headers.session==='crew'?1:2};
  };
  const db={query:async(sql,[id])=>({rowCount:Number(id===1&&sql.includes("group_name='Lago Nostre'"))})};
  setupRaceBuildings(app,db,member,error,JSON.stringify([sample[0]]));
  for(const [session,status] of [['',401],['pending',403],['other',403],['crew',200]]) {
    const res=await app.inject({url:'/api/race/buildings',headers:{session}});
    assert.equal(res.statusCode,status);assert.equal(res.headers['cache-control'],'private, no-store');
    if(status===200) assert.deepEqual(surveyPlaces(res.json()).map(a=>a.egid),[catalogue.addresses[sample[0]]]);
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
