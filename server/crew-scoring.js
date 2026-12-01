const scoredOutcomes = ['attended', 'organized', 'hosted', 'no_show'];

export function setupCrewScoring(app, db, member, error) {
  const path = '/api/events/:id/crew-scoring';

  async function eventForScoring(req, connection, lock = false) {
    const user = await member(req, 'approved', connection);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw error(404, 'Termin nicht verfügbar.');
    if (lock) await connection.query('SELECT id FROM events WHERE id=$1 FOR UPDATE', [id]);
    const { rows: [event] } = await connection.query(`SELECT e.id,e.cancelled,e.race_score_revision,
      coalesce(e.ends_at,e.starts_at) <= clock_timestamp() AS finished,
      EXISTS(SELECT 1 FROM event_hosts h WHERE h.event_id=e.id AND h.member_id=$2) AS manages
      FROM events e WHERE e.id=$1`, [id, user.id]);
    if (!event || (!event.manages && !user.admin)) throw error(404, 'Termin nicht verfügbar.');
    if (!event.finished || event.cancelled) throw error(409, 'Punkte können nach dem Termin erfasst werden.');
    return event;
  }

  async function participants(connection, id) {
    const { rows } = await connection.query(`SELECT m.id,m.name,coalesce(result.outcome,'') AS outcome,
      coalesce(result.drove,false) AS drove,
      coalesce((SELECT status='Going' FROM race_rsvp_history r
        WHERE r.event_id=e.id AND r.member_id=m.id
          AND r.recorded_at<=coalesce(e.rsvp_deadline,e.starts_at)
        ORDER BY r.recorded_at DESC,r.id DESC LIMIT 1),false) OR coalesce(result.outcome='no_show',false) AS committed
      FROM events e
      JOIN members m ON m.id IN (
        SELECT member_id FROM event_hosts WHERE event_id=e.id
        UNION SELECT member_id FROM event_guests WHERE event_id=e.id
        UNION SELECT member_id FROM crew_event_results WHERE event_id=e.id
      )
      LEFT JOIN crew_event_results result ON result.event_id=e.id AND result.member_id=m.id
      WHERE e.id=$1 ORDER BY m.name,m.id`, [id]);
    return rows;
  }

  app.get(path, async req => {
    const event = await eventForScoring(req, db);
    return { revision: event.race_score_revision, people: await participants(db, event.id) };
  });

  app.put(path, async req => {
    const { revision, results } = req.body ?? {};
    if (!Number.isInteger(revision) || !Array.isArray(results) || results.some(row =>
      !row || !Number.isInteger(row.id) || !scoredOutcomes.includes(row.outcome) ||
      typeof row.drove !== 'boolean' || (row.drove && row.outcome === 'no_show'))) {
      throw error(400, 'Prüfe die Teilnahme und den Fahrdienst.');
    }

    const connection = await db.connect();
    try {
      await connection.query('BEGIN');
      const event = await eventForScoring(req, connection, true);
      if (revision !== event.race_score_revision) throw error(409, 'Die Punkte wurden inzwischen geändert. Lade die Teilnahme neu.');
      const people = new Map((await participants(connection, event.id)).map(person => [person.id, person]));
      if (new Set(results.map(row => row.id)).size !== results.length || results.some(row =>
        !people.has(row.id) || (row.outcome === 'no_show' && !people.get(row.id).committed))) {
        throw error(400, 'Ein Nichterscheinen zählt nur bei einer verbindlichen Zusage.');
      }
      await connection.query('DELETE FROM crew_event_results WHERE event_id=$1', [event.id]);
      if (results.length) {
        await connection.query(`INSERT INTO crew_event_results (event_id, member_id, outcome, drove)
          SELECT $1, id, outcome, drove FROM jsonb_to_recordset($2::jsonb)
          AS row(id integer,outcome text,drove boolean)`, [event.id, JSON.stringify(results)]);
      }
      await connection.query('UPDATE events SET race_score_revision=race_score_revision+1 WHERE id=$1', [event.id]);
      await connection.query(`SELECT pg_notify('lago_changes', recipient::text) FROM (
        SELECT unnest($1::int[]) AS recipient
        UNION SELECT peer.member_id FROM group_members own JOIN group_members peer USING (group_name)
        WHERE own.member_id=ANY($1::int[])
      ) recipients`, [[...people.keys()]]);
      await connection.query('COMMIT');
      return { revision: revision + 1 };
    } catch (err) {
      await connection.query('ROLLBACK');
      throw err;
    } finally {
      connection.release();
    }
  });
}
