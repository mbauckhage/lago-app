const eligibleCompanion = `m.approved
  AND NOT EXISTS (SELECT 1 FROM event_guests g WHERE g.event_id=$1 AND g.member_id=m.id)
  AND NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id=$1 AND h.member_id=m.id)`;

export function setupPlusOnes(app, { db, member, validId, missing, invalid, error }) {
  async function activeEvent(connection, id, lock = false) {
    const { rowCount } = await connection.query(`
      SELECT id FROM events WHERE id=$1 AND plus_one_enabled AND NOT cancelled
        AND starts_at>clock_timestamp() ${lock ? 'FOR UPDATE' : ''}
    `, [id]);
    if (!rowCount) throw missing();
  }

  async function requireGuest(connection, eventId, memberId) {
    const { rowCount } = await connection.query(
      'SELECT 1 FROM event_guests WHERE event_id=$1 AND member_id=$2', [eventId, memberId]);
    if (!rowCount) throw missing();
  }

  async function change(req, apply) {
    const user = await member(req);
    const id = Number(req.params.id);
    if (!validId(id)) throw missing();
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await activeEvent(client, id, true);
      await apply(client, id, user.id);
      await client.query('COMMIT');
      return { saved: true };
    } catch (problem) {
      await client.query('ROLLBACK');
      throw problem;
    } finally {
      client.release();
    }
  }

  async function notify(client, eventId, requesterId, allGuests = false) {
    await client.query(`
      SELECT pg_notify('lago_changes', recipient::text) FROM (
        SELECT $2::int AS recipient
        UNION SELECT member_id FROM event_hosts WHERE event_id=$1
        UNION SELECT member_id FROM event_guests WHERE event_id=$1 AND $3
      ) recipients
    `, [eventId, requesterId, allGuests]);
  }

  app.get('/api/events/:id/plus-one/members', async req => {
    const user = await member(req);
    const id = Number(req.params.id);
    if (!validId(id)) throw missing();
    await activeEvent(db, id);
    await requireGuest(db, id, user.id);
    const { rows } = await db.query(
      `SELECT m.id,m.name FROM members m WHERE ${eligibleCompanion} ORDER BY m.name,m.id`, [id]);
    return rows;
  });

  app.post('/api/events/:id/plus-one', req => change(req, async (client, eventId, requesterId) => {
    await requireGuest(client, eventId, requesterId);
    const { memberId, name } = req.body ?? {};
    const guestName = typeof name === 'string' ? name.trim() : '';
    if (memberId !== undefined ? !validId(memberId) || name !== undefined : !guestName || guestName.length > 100) {
      throw invalid('Wähle ein Lago-Mitglied oder gib den Namen deiner Begleitung ein.');
    }
    if (memberId !== undefined) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM members m WHERE m.id=$2 AND ${eligibleCompanion}`, [eventId, memberId]);
      if (!rowCount) throw error(409, 'Dieses Mitglied ist bereits eingeladen oder nicht verfügbar.');
    }
    const { rowCount } = await client.query(`
      INSERT INTO event_plus_one_requests(event_id,requester_id,companion_id,guest_name)
      VALUES ($1,$2,$3,$4)
      ON CONFLICT (event_id,requester_id) DO UPDATE SET
        id=DEFAULT, companion_id=excluded.companion_id,
        guest_name=excluded.guest_name,status='pending' WHERE event_plus_one_requests.status='declined'
    `, [eventId, requesterId, memberId ?? null, memberId === undefined ? guestName : null]);
    if (!rowCount) throw error(409, 'Du hast bereits eine offene oder angenommene Anfrage.');
    await notify(client, eventId, requesterId);
  }));

  app.patch('/api/events/:id/plus-one/:requestId', req => change(req, async (client, eventId, hostId) => {
    const requestId = Number(req.params.requestId);
    const { status } = req.body ?? {};
    if (!validId(requestId)) throw missing();
    if (!['accepted', 'declined'].includes(status)) throw invalid('Wähle «Annehmen» oder «Ablehnen».');
    const { rows: [request] } = await client.query(`
      SELECT p.* FROM event_plus_one_requests p WHERE p.event_id=$1 AND p.id=$2 AND p.status='pending'
        AND EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id=p.event_id AND h.member_id=$3)
    `, [eventId, requestId, hostId]);
    if (!request) throw missing();
    if (status === 'accepted') {
      await requireGuest(client, eventId, request.requester_id);
      if (request.companion_id !== null) {
        const { rowCount } = await client.query(`
          UPDATE events e SET people=array_append(e.people,$2), updated_at=clock_timestamp()
          WHERE e.id=$1 AND EXISTS (SELECT 1 FROM members m WHERE m.id=$2 AND ${eligibleCompanion})
        `, [eventId, request.companion_id]);
        if (!rowCount) throw error(409, 'Dieses Mitglied ist bereits eingeladen oder nicht verfügbar.');
      }
    }
    await client.query('UPDATE event_plus_one_requests SET status=$2 WHERE id=$1', [requestId, status]);
    await notify(client, eventId, request.requester_id, status === 'accepted');
  }));
}
