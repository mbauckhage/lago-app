import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lookupOpenStreetMapFootprint,resolveSwissAddress,searchSwissAddresses} from '../server/swiss-addresses.js';

const response=(body,status=200)=>({ok:status<300,status,json:async()=>body});

test('Swiss address search returns sanitized, verified address candidates only',async()=>{
  let requested;
  const fetchImpl=async url=>{
    requested=new URL(url);
    return response({results:[
      {attrs:{origin:'address',featureId:'9999901_0',label:'<b>Demo-Testgasse 1</b> &amp; Platz',
        lat:47.2,lon:8.8,links:[{title:'ch.swisstopo.amtliches-gebaeudeadressverzeichnis',
          href:'/rest/services/ech/MapServer/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/999990001'}]}},
      {attrs:{origin:'layer',featureId:'1_0',label:'Not an address',lat:47,lon:8,links:[]}}
    ]});
  };
  assert.deepEqual(await searchSwissAddresses('Testgasse 1',fetchImpl),[
    {addressId:999990001,egid:9999901,label:'Demo-Testgasse 1 & Platz',lat:47.2,lon:8.8}
  ]);
  assert.equal(requested.searchParams.get('origins'),'address');
  assert.equal(requested.searchParams.get('sr'),'4326');
  await assert.rejects(searchSwissAddresses('ab',fetchImpl),{statusCode:400});
});

test('selected official address id resolves to the authoritative building id and WGS84 position',async()=>{
  const fetchImpl=async url=>{
    assert.match(String(url),/999990001\?f=json&sr=4326$/);
    return response({feature:{attributes:{adr_egaid:999990001,bdg_egid:9999901,
      stn_label:'Demo-Testgasse',adr_number:'1',zip_label:'0000 Testort'},
    geometry:{x:8.500035,y:47.300024,spatialReference:{wkid:4326}}}});
  };
  const result=await resolveSwissAddress(999990001,fetchImpl);
  assert.equal(result.addressId,999990001);
  assert.equal(result.egid,9999901);
  assert.equal(result.label,'Demo-Testgasse 1 0000 Testort');
  assert.ok(Math.abs(result.lon-8.5000)<.002);
  assert.ok(Math.abs(result.lat-47.3000)<.002);
  await assert.rejects(resolveSwissAddress(0,fetchImpl),{statusCode:400});
});

test('OSM footprint lookup selects a nearby closed building and estimates a bounded height',async()=>{
  const fetchImpl=async(url,options)=>{
    assert.equal(new URLSearchParams(options.body).has('data'),true);
    return response({elements:[
      {type:'way',tags:{building:'yes','building:levels':'3'},geometry:[
        {lon:8.50003,lat:47.30002},{lon:8.50010,lat:47.30002},
        {lon:8.50010,lat:47.30008},{lon:8.50003,lat:47.30002}
      ]},
      {type:'way',tags:{building:'yes'},geometry:[
        {lon:9,lat:48},{lon:9.1,lat:48},{lon:9.1,lat:48.1},{lon:9,lat:48}
      ]}
    ]});
  };
  assert.deepEqual(await lookupOpenStreetMapFootprint({lat:47.300025,lon:8.500035},fetchImpl),{
    coordinates:[[8.50003,47.30002],[8.5001,47.30002],[8.5001,47.30008],[8.50003,47.30002]],
    height:9
  });
});

test('an unavailable OSM footprint leaves the verified address usable with the schematic fallback',async()=>{
  assert.equal(await lookupOpenStreetMapFootprint({lat:47.300025,lon:8.500035},async()=>{throw new Error('offline');}),null);
});
