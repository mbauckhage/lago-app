import { hasSurveyedHome, memberHomeOverlay } from './race-buildings.js';
import { lookupOpenStreetMapFootprint, resolveSwissAddress, searchSwissAddresses } from './swiss-addresses.js';

const standings = `
  WITH season AS (SELECT extract(year FROM now() AT TIME ZONE 'Europe/Zurich')::integer AS year),
  awards AS (
    SELECT r.member_id, (5 * count(*))::double precision AS points
    FROM events e JOIN responses r ON r.event_id=e.id AND r.status='Going'
    JOIN event_guests g ON g.event_id=r.event_id AND g.member_id=r.member_id
    WHERE $1=ANY(e.groups) AND NOT e.cancelled AND coalesce(e.ends_at,e.starts_at)<=now()
      AND extract(year FROM e.starts_at AT TIME ZONE 'Europe/Zurich')=(SELECT year FROM season)
    GROUP BY r.member_id
  )
  SELECT m.id,m.name,m.photo,m.birthday,m.nicknames,m.category,
    (SELECT year FROM season) AS race_year, coalesce(a.points,0) AS race_attendance_points,
    0 AS race_hosting_points, 0 AS race_driving_points, 0 AS race_no_show_points,
    coalesce(a.points,0) AS race_points
  FROM group_members gm JOIN members m ON m.id=gm.member_id AND m.approved
  LEFT JOIN awards a ON a.member_id=m.id
  WHERE gm.group_name=$1 ORDER BY race_points DESC,m.name,m.id`;

const homeFields = 'address,shared';
const ownHome = `SELECT ${homeFields},egid,lat,lon FROM crew_member_homes WHERE group_id=$1 AND member_id=$2`;
const privateSettings = home => ({ address: home?.address ?? '', shared: home?.shared ?? false });

export function setupCrews(app, db, member, error, {
  search = searchSwissAddresses, resolve = resolveSwissAddress, footprint = lookupOpenStreetMapFootprint
} = {}) {
  async function withCrew(req, write, action) {
    const connection = await db.connect();
    try {
      await connection.query('BEGIN');
      const user = await member(req, 'approved', connection);
      const keys = [req.params.id, user.id];
      // Serialize home edits against removal/rejoin, including an in-flight address verification.
      const membership = await connection.query(`SELECT gm.member_id FROM group_members gm
        JOIN members m ON m.id=gm.member_id AND m.approved WHERE gm.group_name=$1 AND gm.member_id=$2
        FOR ${write ? 'UPDATE' : 'SHARE'} OF gm FOR SHARE OF m`, keys);
      if (!membership.rowCount) throw error(404, 'Diese Crew ist nicht verfügbar.');
      const result = await action(connection, keys);
      await connection.query('COMMIT');
      return result;
    } catch (err) {
      await connection.query('ROLLBACK');
      throw err;
    } finally {
      connection.release();
    }
  }

  app.get('/api/crews/:id/race', req => withCrew(req, false, async (db, [id]) =>
    (await db.query(standings, [id])).rows));

  app.get('/api/crews/:id/buildings', req => withCrew(req, false, async (db, [id]) => {
    const { rows } = await db.query(`SELECT m.name,h.egid,h.lat,h.lon,h.footprint FROM crew_member_homes h
      JOIN members m ON m.id=h.member_id AND m.approved WHERE h.group_id=$1 AND h.shared ORDER BY m.id`, [id]);
    return memberHomeOverlay(rows);
  }));

  app.post('/api/me/home-addresses', async req => {
    await member(req);
    return { results: await search(req.body?.query) };
  });

  app.get('/api/crews/:id/home', req => withCrew(req, false, async (db, keys) =>
    privateSettings((await db.query(ownHome, keys)).rows[0])));

  app.put('/api/crews/:id/home', req => withCrew(req, true, async (db, keys) => {
    const { addressId, shared } = req.body ?? {};
    if (Object.keys(req.body ?? {}).length !== 1 ||
        !(typeof shared === 'boolean' || addressId === null || (Number.isSafeInteger(addressId) && addressId > 0))) {
      throw error(400, 'Wähle eine Adresse oder ändere ihre Freigabe.');
    }
    const { rows: [previous] } = await db.query(ownHome, keys);
    let updated;
    if (addressId === null) {
      await db.query('DELETE FROM crew_member_homes WHERE group_id=$1 AND member_id=$2', keys);
    } else if (addressId !== undefined) {
      const home = await resolve(addressId);
      const { rows } = await db.query(`INSERT INTO crew_member_homes (group_id,member_id,address_id,address,egid,lat,lon)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (group_id,member_id) DO UPDATE SET
        address_id=excluded.address_id,address=excluded.address,egid=excluded.egid,lat=excluded.lat,lon=excluded.lon,
        footprint=NULL,shared=false RETURNING ${homeFields}`, [...keys, home.addressId, home.label, home.egid, home.lat, home.lon]);
      updated = rows[0];
    } else if (shared && !previous) {
      throw error(400, 'Wähle zuerst deine Adresse aus.');
    } else if (previous && shared !== previous.shared) {
      const shape = shared && !hasSurveyedHome(previous.egid)
        ? await footprint({ lon: previous.lon, lat: previous.lat }) : null;
      const { rows } = await db.query(`UPDATE crew_member_homes SET shared=$3,footprint=$4
        WHERE group_id=$1 AND member_id=$2 RETURNING ${homeFields}`, [...keys, shared, shape]);
      updated = rows[0];
    } else {
      updated = previous;
    }
    if (Boolean(previous?.shared) !== Boolean(updated?.shared)) {
      await db.query(`SELECT pg_notify('lago_changes',member_id::text) FROM group_members WHERE group_name=$1`, [keys[0]]);
    }
    return privateSettings(updated);
  }));
}
