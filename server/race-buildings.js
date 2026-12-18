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
    const shared = byBuilding.get(egid);
    if (shared) {
      shared.name += ' & ' + row.name.trim();
      continue;
    }
    const surveyed = buildings[egid];
    const location = surveyed
      ? {id: `survey-${egid}`, size: surveyed.size, anchor: surveyed.anchor, ranges: surveyed.ranges, source: 'swisstopo'}
      : {id: `member-${row.id}`, lon: Number(row.home_lon), lat: Number(row.home_lat),
         footprint: row.home_footprint ?? null, source: row.home_footprint ? 'openstreetmap' : 'approximate'};
    const target = {...location, name: row.name.trim(), egid, slot: 1 + index % 5};
    byBuilding.set(egid, target);
    targets.push(target);
  }
  return {revision,targets};
}

export function setupRaceBuildings(app, db, member, error) {
  app.get('/api/race/buildings', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { id } = await member(req);
    const group = req.query.group;
    if (typeof group !== 'string' || !group) throw error(400, 'Wähle eine Crew.');
    // Check access and read shared positions in the same database snapshot.
    const { rows } = await db.query(`
      SELECT homes.* FROM group_members viewer
      LEFT JOIN (
        SELECT gm.group_name,m.id,m.name,true AS home_visible,h.egid AS home_egid,
          h.lat AS home_lat,h.lon AS home_lon,h.footprint AS home_footprint
        FROM group_members gm JOIN members m ON m.id=gm.member_id
        JOIN member_homes h ON h.member_id=m.id AND (h.all_crews OR h.revision=gm.shared_home_revision)
        WHERE m.approved
      ) homes ON homes.group_name=viewer.group_name
      WHERE viewer.member_id=$1 AND viewer.group_name=$2 ORDER BY homes.id`, [id, group]);
    if (!rows.length) throw error(403, 'Du gehörst dieser Crew nicht an.');
    return memberHomeOverlay(rows.filter(row => row.id != null));
  });
}
