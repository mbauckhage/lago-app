import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

function readCatalogue() {
  const file=readFileSync(new URL('./data/rapperswil.json.gz',import.meta.url));
  return JSON.parse(gunzipSync(file).toString('utf8'));
}

// The catalogue covers the whole town; only the deployment knows which
// addresses the crew bookmarked. Never accept a selection from the request.
export function raceBuildingOverlay(setting,load=readCatalogue) {
  const names=JSON.parse(setting || '[]');
  if(!Array.isArray(names)||names.some(n=>typeof n!=='string'||!n.trim()))
    throw new Error('LAGO_RACE_BUILDINGS must be a JSON array of street addresses.');
  if(!names.length) return {revision:null,targets:[]};
  const {revision,addresses,buildings}=load(),seen=new Set();
  const targets=names.map((input,i)=>{
    const name=input.trim().normalize('NFC'),egid=Object.hasOwn(addresses,name) && addresses[name];
    if(!egid || !buildings[egid] || seen.has(egid))
      throw new Error(`LAGO_RACE_BUILDINGS entry ${i+1} must identify a distinct surveyed building.`);
    seen.add(egid);
    const {size,anchor,ranges}=buildings[egid];
    return {name,egid,size,anchor,ranges};
  });
  return {revision,targets};
}

export function setupRaceBuildings(app,db,member,error,setting=process.env.LAGO_RACE_BUILDINGS) {
  let overlay;
  app.get('/api/race/buildings',async(req,reply)=>{
    reply.header('Cache-Control','private, no-store');
    const user=await member(req);
    const {rowCount}=await db.query("SELECT 1 FROM group_members WHERE member_id=$1 AND group_name='Lago Nostre'",[user.id]);
    if(!rowCount) throw error(403,'Diese Karte ist deiner Crew nicht zugeordnet.');
    return overlay??=raceBuildingOverlay(setting);
  });
}
