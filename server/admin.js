import { randomUUID } from 'node:crypto';

export function setupAdmin(app, db, member, error, crewEnabled, validatePhoto) {
  const season = "EXTRACT(YEAR FROM now() AT TIME ZONE 'Europe/Zurich')::integer";
  const memberFieldsRace = crewEnabled ? `m.category, coalesce((SELECT points FROM crew_race_points
    WHERE member_id=m.id AND season=${season}),0) AS race_points,` : '';
  const groupFields = crewEnabled ? "id,name,coalesce(photo, '') AS photo" : 'id,name';
  const memberFields = `m.id,m.name,m.email,m.approved,m.admin,m.owner,${memberFieldsRace}
    ARRAY(SELECT group_name FROM group_members WHERE member_id=m.id ORDER BY group_name) AS groups`;
  const invalid = message => error(400, message);
  const validGroupId = id => typeof id === 'string' && id.length > 0 && id.length <= 64;
  const groupName = body => {
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 50) throw invalid('Gib einen Gruppennamen mit höchstens 50 Zeichen ein.');
    return name;
  };

  async function change(req, action) {
    await member(req, 'admin');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Serialize administrative writes, including changes to the caller's own role.
      await client.query('SELECT pg_advisory_xact_lock(34801, 1)');
      await member(req, 'admin', client);
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      if (err.constraint === 'lago_groups_name_key') throw error(409, 'Eine Gruppe mit diesem Namen existiert bereits.');
      throw err;
    } finally {
      client.release();
    }
  }

  app.get('/api/admin/members', async req => {
    await member(req, 'admin');
    const { rows } = await db.query(`SELECT ${memberFields} FROM members m ORDER BY approved,name,id`);
    return rows;
  });

  app.patch('/api/admin/members/:id', async req => {
    const id = Number(req.params.id);
    const { approved, admin, groups, group, category, racePoints } = req.body ?? {};
    if (!Number.isInteger(id) || id < 1 || id > 2147483647 ||
      (approved !== undefined && approved !== true) || (admin !== undefined && typeof admin !== 'boolean') ||
      (groups !== undefined && (!Array.isArray(groups) || !groups.every(validGroupId))) ||
      (group !== undefined && (!validGroupId(group?.id) || typeof group.selected !== 'boolean' || groups !== undefined)) ||
      (category !== undefined && (!crewEnabled || ![null, 'core', 'ad_on', 'circle'].includes(category))) ||
      (racePoints !== undefined && (!crewEnabled || !Number.isInteger(racePoints) || racePoints < 0 || racePoints > 2147483647)) ||
      [approved, admin, groups, group, category, racePoints].every(value => value === undefined)) {
      throw invalid('Wähle ein Konto und eine gültige Änderung.');
    }
    return change(req, async client => {
      const { rows: [person] } = await client.query('SELECT approved,admin,owner FROM members WHERE id=$1 FOR UPDATE', [id]);
      if (!person) throw error(404, 'Dieses Konto ist nicht verfügbar.');
      if (person.owner && admin === false) throw error(403, 'Das Inhaberkonto behält seinen Adminzugriff.');
      if (admin === true && !person.approved && !approved) throw invalid('Gib das Mitglied zuerst frei.');

      const selected = groups !== undefined ? [...new Set(groups)] : group ? [group.id] : [];
      if (selected.length) {
        const { rowCount } = await client.query('SELECT id FROM lago_groups WHERE id=ANY($1::text[])', [selected]);
        if (rowCount !== selected.length) throw invalid('Eine Gruppe ist nicht mehr verfügbar. Öffne die Mitgliederverwaltung erneut.');
      }
      if (approved || admin !== undefined) {
        await client.query('UPDATE members SET approved=approved OR $2,admin=coalesce($3,admin) WHERE id=$1', [id, approved ?? false, admin]);
      }
      if (category !== undefined) await client.query('UPDATE members SET category=$2 WHERE id=$1', [id, category]);
      if (racePoints !== undefined) {
        if (!person.approved && !approved) throw invalid('Gib das Mitglied zuerst frei.');
        await client.query(`INSERT INTO crew_race_points (member_id, season, points) VALUES ($1,${season},$2)
          ON CONFLICT (member_id, season) DO UPDATE SET points=EXCLUDED.points`, [id, racePoints]);
      }
      if (admin !== undefined && admin !== person.admin) {
        await client.query("SELECT pg_notify('lago_changes', 'role:' || $1::integer)", [id]);
      }
      if (groups !== undefined) {
        await client.query('DELETE FROM group_members WHERE member_id=$1 AND NOT group_name=ANY($2::text[])', [id, selected]);
      } else if (group && !group.selected) {
        await client.query('DELETE FROM group_members WHERE member_id=$1 AND group_name=$2', [id, group.id]);
      }
      if (groups !== undefined || group?.selected) {
        await client.query('INSERT INTO group_members (group_name,member_id) SELECT unnest($1::text[]),$2 ON CONFLICT DO NOTHING', [selected, id]);
      }
      if (racePoints !== undefined) {
        await client.query(`SELECT pg_notify('lago_changes', peer.member_id::text)
          FROM group_members own JOIN group_members peer USING (group_name) WHERE own.member_id=$1`, [id]);
      }
      if (approved && !person.approved) {
        await client.query(`SELECT pg_notify('lago_changes',recipient::text) FROM (
          SELECT $1::integer AS recipient
          UNION SELECT h.member_id FROM event_hosts h JOIN event_guests g USING(event_id) WHERE g.member_id=$1
          UNION SELECT other.member_id FROM event_guests other JOIN event_guests g USING(event_id) WHERE g.member_id=$1
        ) recipients`, [id]);
      }
      const { rows: [updated] } = await client.query(`SELECT ${memberFields} FROM members m WHERE m.id=$1`, [id]);
      return updated;
    });
  });

  app.get('/api/admin/groups', async req => {
    await member(req, 'admin');
    return (await db.query(`SELECT ${groupFields} FROM lago_groups ORDER BY name,id`)).rows;
  });

  app.post('/api/admin/groups', async (req, reply) => {
    const created = await change(req, async client => {
      const { rows: [group] } = await client.query(`INSERT INTO lago_groups (id,name) VALUES ($1,$2) RETURNING ${groupFields}`,
        [randomUUID(), groupName(req.body)]);
      return group;
    });
    return reply.code(201).send(created);
  });

  app.patch('/api/admin/groups/:id', async req => change(req, async client => {
    const { name, photo } = req.body ?? {};
    if ((photo !== undefined && !crewEnabled) || (name === undefined && photo === undefined)) {
      throw invalid('Wähle eine gültige Änderung.');
    }
    validatePhoto(photo);
    const { rows: [group] } = await client.query(
      `UPDATE lago_groups SET name=coalesce($2,name),photo=coalesce($3,photo) WHERE id=$1 RETURNING ${groupFields}`,
      [req.params.id, name === undefined ? null : groupName(req.body), photo]);
    if (!group) throw error(404, 'Diese Gruppe ist nicht mehr verfügbar.');
    await client.query("SELECT pg_notify('lago_changes',member_id::text) FROM group_members WHERE group_name=$1", [group.id]);
    return group;
  }));

  app.delete('/api/admin/groups/:id', async req => change(req, async client => {
    await client.query('DELETE FROM lago_groups WHERE id=$1', [req.params.id]);
    return { deleted: true };
  }));
}
