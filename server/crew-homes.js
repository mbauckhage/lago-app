import { randomUUID } from 'node:crypto';
import { setupRaceBuildings, hasSurveyedHome } from './race-buildings.js';
import { searchSwissAddresses, resolveSwissAddress, lookupOpenStreetMapFootprint } from './swiss-addresses.js';

export function setupCrewHomes(app, db, member, error) {
  setupRaceBuildings(app, db, member, error);

  async function settings(id) {
    const { rows } = await db.query('SELECT label FROM member_homes WHERE member_id=$1', [id]);
    return { address: rows[0]?.label ?? '' };
  }

  async function refresh(id) {
    await db.query(`SELECT pg_notify('lago_changes', peer.member_id::text)
      FROM group_members own JOIN group_members peer USING (group_name)
      WHERE own.member_id=$1`, [id]);
    return settings(id);
  }

  app.get('/api/me/home', async req => settings((await member(req)).id));
  app.post('/api/me/home-addresses', async req => {
    await member(req);
    return { results: await searchSwissAddresses(req.body?.query) };
  });

  app.put('/api/me/home', async req => {
    const { id } = await member(req);
    const addressId = req.body?.addressId;
    if (addressId === null) {
      await db.query('DELETE FROM member_homes WHERE member_id=$1', [id]);
    } else {
      if (req.body?.showOnAllCrewMaps !== true) throw error(409, 'Bitte lade dein Profil neu.');
      const home = await resolveSwissAddress(addressId);
      const footprint = hasSurveyedHome(home.egid) ? null : await lookupOpenStreetMapFootprint(home);
      await db.query(`INSERT INTO member_homes (member_id,revision,label,egid,lat,lon,footprint,all_crews)
        VALUES ($1,$2,$3,$4,$5,$6,$7,true)
        ON CONFLICT (member_id) DO UPDATE SET revision=excluded.revision,label=excluded.label,
          egid=excluded.egid,lat=excluded.lat,lon=excluded.lon,footprint=excluded.footprint,all_crews=true`,
        [id, randomUUID(), home.label, home.egid, home.lat, home.lon, footprint]);
    }
    return refresh(id);
  });
}
