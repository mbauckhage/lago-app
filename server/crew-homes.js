import { randomUUID } from 'node:crypto';
import { setupRaceBuildings, hasSurveyedHome } from './race-buildings.js';
import { searchSwissAddresses, resolveSwissAddress, lookupOpenStreetMapFootprint } from './swiss-addresses.js';

export function setupCrewHomes(app, db, member, error) {
  setupRaceBuildings(app, db, member, error);

  async function settings(id) {
    const { rows } = await db.query(`
      SELECT h.label, h.revision, g.id, g.name,
             coalesce(gm.shared_home_revision=h.revision,false) AS shared
      FROM members m LEFT JOIN member_homes h ON h.member_id=m.id
      LEFT JOIN group_members gm ON gm.member_id=m.id
      LEFT JOIN lago_groups g ON g.id=gm.group_name
      WHERE m.id=$1 ORDER BY g.name,g.id`, [id]);
    return {
      address: rows[0]?.label ?? '', revision: rows[0]?.revision ?? null,
      groups: rows.filter(row => row.id).map(({ id, name, shared }) => ({ id, name, shared }))
    };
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
      const home = await resolveSwissAddress(addressId);
      await db.query(`INSERT INTO member_homes (member_id,revision,label,egid,lat,lon)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (member_id) DO UPDATE SET revision=excluded.revision,label=excluded.label,
          egid=excluded.egid,lat=excluded.lat,lon=excluded.lon,footprint=NULL`,
        [id, randomUUID(), home.label, home.egid, home.lat, home.lon]);
    }
    return refresh(id);
  });

  app.patch('/api/me/home', async req => {
    const { id } = await member(req);
    const { groupId, shared, revision } = req.body ?? {};
    if (typeof groupId !== 'string' || typeof shared !== 'boolean' || typeof revision !== 'string') {
      throw error(400, 'Ungültige Freigabe.');
    }
    const stale = () => error(409, 'Adresse oder Gruppe hat sich geändert. Öffne dein Profil erneut.');
    if (shared) {
      const { rows: [home] } = await db.query(`SELECT h.* FROM member_homes h
        JOIN group_members gm USING (member_id)
        WHERE h.member_id=$1 AND gm.group_name=$2 AND h.revision::text=$3`, [id, groupId, revision]);
      if (!home) throw stale();
      if (!home.footprint && !hasSurveyedHome(home.egid)) {
        const footprint = await lookupOpenStreetMapFootprint(home);
        if (footprint) await db.query('UPDATE member_homes SET footprint=$1 WHERE member_id=$2 AND revision=$3',
          [footprint, id, revision]);
      }
    }
    const { rowCount } = await db.query(`UPDATE group_members gm SET shared_home_revision=CASE WHEN $4 THEN h.revision END
      FROM member_homes h WHERE gm.member_id=$1 AND gm.group_name=$2
      AND h.member_id=gm.member_id AND h.revision::text=$3`, [id, groupId, revision, shared]);
    if (!rowCount) throw stale();
    return refresh(id);
  });
}
