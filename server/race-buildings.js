import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

let catalogue;
function readCatalogue() {
  if(catalogue) return catalogue;
  const file=readFileSync(new URL('./data/rapperswil.json.gz',import.meta.url));
  catalogue=JSON.parse(gunzipSync(file).toString('utf8'));
  return catalogue;
}

export function raceDemoAddresses(load=readCatalogue) {
  const {addresses,buildings}=load(),seen=new Set();
  return Object.entries(addresses).filter(([,egid])=>{
    if(!buildings[egid]||seen.has(egid)) return false;
    seen.add(egid);return true;
  }).slice(0,5).map(([address,egid])=>{
      const {ll}=buildings[egid];
      return {address,egid,lon:ll[0],lat:ll[1]};
    });
}

export function hasSurveyedHome(egid,load=readCatalogue) {
  return Boolean(load().buildings[Number(egid)]);
}

export function memberHomeOverlay(rows,load=readCatalogue) {
  const {revision,buildings}=load(), byBuilding=new Map(), targets=[];
  for(const [index,row] of rows.entries()) {
    if(!(row.home_visible??row.homeVisible)) continue;
    const egid=Number(row.home_egid);
    if(!Number.isSafeInteger(row.id)||typeof row.name!=='string'||!row.name.trim()||
      !Number.isSafeInteger(egid)||egid<1||!Number.isFinite(Number(row.home_lon))||!Number.isFinite(Number(row.home_lat))) continue;
    const surveyed=buildings[egid];
    if(surveyed) {
      const shared=byBuilding.get(egid);
      if(shared) shared.names.push(row.name.trim());
      else {
        const target={id:`survey-${egid}`,name:row.name.trim(),egid,size:surveyed.size,anchor:surveyed.anchor,
          ranges:surveyed.ranges,source:'swisstopo',slot:1+index%5,names:[row.name.trim()]};
        byBuilding.set(egid,target);targets.push(target);
      }
    } else {
      targets.push({id:`member-${row.id}`,name:row.name.trim(),egid,lon:Number(row.home_lon),lat:Number(row.home_lat),
        footprint:row.home_footprint??null,source:row.home_footprint?'openstreetmap':'approximate',slot:1+index%5});
    }
  }
  for(const target of targets) if(target.names) {
    target.name=target.names.join(' & ');
    delete target.names;
  }
  return {revision,targets};
}

export function setupRaceBuildings(app,db,member,error) {
  app.get('/api/race/buildings',async(req,reply)=>{
    reply.header('Cache-Control','private, no-store');
    const user=await member(req);
    const {rowCount}=await db.query("SELECT 1 FROM group_members WHERE member_id=$1 AND group_name='Lago Nostre'",[user.id]);
    if(!rowCount) throw error(403,'Diese Karte ist deiner Crew nicht zugeordnet.');
    const {rows}=await db.query(`SELECT m.id,m.name,m.home_visible,m.home_egid,m.home_lat,m.home_lon,m.home_footprint
      FROM members m JOIN group_members gm ON gm.member_id=m.id
      WHERE gm.group_name='Lago Nostre' AND m.approved AND m.home_visible
        AND m.home_egid IS NOT NULL AND m.home_lat IS NOT NULL AND m.home_lon IS NOT NULL
      ORDER BY m.id`);
    return memberHomeOverlay(rows);
  });
}
