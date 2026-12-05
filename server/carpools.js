export function setupCarpools(app, db, member, { error, missing, invalid, validId, clean }) {
  const maxSeats = 4;
  const validTime = value => typeof value === 'string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);

  app.put('/api/events/:id/carpool', async req => {
    const user = await member(req);
    const id = Number(req.params.id);
    if (!validId(id)) throw missing();
    const { action, driverId, departure, seats, meetingPoint, nickname, passengerId, pickupPlace, pickupTime } = req.body ?? {};
    const meeting = clean(meetingPoint);
    const carNickname = clean(nickname);
    const pickup = clean(pickupPlace);
    if (!['set-departure', 'offer', 'join', 'leave', 'withdraw', 'request', 'take'].includes(action)) throw invalid('Wähle eine gültige Aktion.');
    if (action === 'set-departure' && (!meeting || meeting.length > 80)) throw invalid('Gib einen Abfahrtsort mit höchstens 80 Zeichen an.');
    if (action === 'offer' && (
      (departure !== undefined && !validTime(departure)) ||
      !Number.isInteger(seats) || seats < 1 || seats > maxSeats)) {
      throw invalid('Prüfe die Abfahrtszeit und wähle ein bis vier Plätze.');
    }
    if (action === 'offer' && nickname !== undefined && (typeof nickname !== 'string' || carNickname.length > 35)) {
      throw invalid('Der Auto-Spitzname darf höchstens 35 Zeichen lang sein.');
    }
    if (action === 'join' && (!validId(driverId) || driverId === user.id)) throw invalid('Wähle ein anderes Auto.');

    if (['request', 'take'].includes(action) && (pickup.length > 100 ||
      (pickupPlace != null && typeof pickupPlace !== 'string'))) throw invalid('Gib einen Abholort mit höchstens 100 Zeichen an.');
    if (action === 'request' && driverId != null && (!validId(driverId) || driverId === user.id)) throw invalid('Wähle ein anderes Auto.');
    if (action === 'take' && (!validId(passengerId) || passengerId === user.id ||
      (pickupTime != null && !validTime(pickupTime)))) throw invalid('Prüfe Person und Abholzeit.');

    // RSVP, event edits and seat changes serialize on the same event row.
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { rows: [event] } = await client.query('SELECT id FROM events WHERE id=$1 FOR UPDATE', [id]);
      if (!event) throw missing();
      const { rows: [access] } = await client.query(`
        SELECT NOT cancelled AND starts_at>clock_timestamp() AS open,
          EXISTS (SELECT 1 FROM event_carpool_members WHERE event_id=$1 AND member_id=$2) AS eligible,
          EXISTS (SELECT 1 FROM event_hosts WHERE event_id=$1 AND member_id=$2) AS mine,
          (SELECT meeting_point FROM event_carpool_departures WHERE event_id=$1) AS meeting_point
        FROM events WHERE id=$1 AND (
          EXISTS (SELECT 1 FROM event_hosts WHERE event_id=$1 AND member_id=$2)
          OR EXISTS (SELECT 1 FROM event_guests WHERE event_id=$1 AND member_id=$2)
        )
      `, [id, user.id]);
      if (!access) throw missing();
      if (!access.open) throw error(409, 'Die Fahrgemeinschaften können nur vor dem Termin geändert werden.');
      if (action === 'set-departure') {
        if (!access.mine) throw error(403, 'Nur Gastgeber können den Abfahrtsort festlegen.');
        await client.query(`
          INSERT INTO event_carpool_departures (event_id, meeting_point) VALUES ($1,$2)
          ON CONFLICT (event_id) DO UPDATE SET meeting_point=excluded.meeting_point
        `, [id, meeting]);
      } else {
        if (!access.eligible) throw error(403, 'Wähle zuerst «Dabei», um zu fahren oder mitzufahren.');

        await client.query('SELECT prune_event_carpools($1)', [id]);
        const { rows: [own] } = await client.query(
          'SELECT driver_id FROM event_carpools WHERE event_id=$1 AND member_id=$2', [id, user.id]);
        const driving = own?.driver_id === user.id;
        if (action === 'offer') {
          if (departure !== undefined && !access.meeting_point) throw error(409, 'Ein Gastgeber muss zuerst den Abfahrtsort festlegen.');
          const { rows: [car] } = await client.query(`
            INSERT INTO event_carpools (event_id, member_id, driver_id, meeting_point, departure, seats, car_nickname)
            VALUES ($1,$2,$2,$3,$4,$5,$6)
            ON CONFLICT (event_id, member_id) DO UPDATE
            SET driver_id=$2,meeting_point=coalesce(excluded.meeting_point,event_carpools.meeting_point),
              departure=coalesce(excluded.departure,event_carpools.departure),seats=$5,pickup_place=NULL,pickup_time=NULL,
              car_nickname=CASE WHEN $7 THEN excluded.car_nickname ELSE event_carpools.car_nickname END
            WHERE (SELECT count(*) FROM event_carpools WHERE event_id=$1 AND driver_id=$2 AND member_id<>$2)<=$5
            RETURNING member_id
          `, [id, user.id, departure === undefined ? null : access.meeting_point, departure ?? null, seats, carNickname || null, nickname !== undefined]);
          if (!car) throw error(409, 'Für dieses Auto sind bereits mehr Plätze belegt.');
          await client.query('DELETE FROM event_carpool_requests WHERE event_id=$1 AND member_id=$2', [id, user.id]);
        } else if (action === 'request') {
          if (own) throw error(409, 'Du hast bereits einen Platz oder ein eigenes Auto.');
          if (driverId != null && !(await client.query(
            'SELECT 1 FROM event_carpools WHERE event_id=$1 AND member_id=$2 AND driver_id=$2', [id, driverId]
          )).rowCount) throw error(409, 'Dieses Auto ist nicht mehr verfügbar.');
          await client.query(`
            INSERT INTO event_carpool_requests (event_id,member_id,driver_id,pickup_place) VALUES ($1,$2,$3,$4)
            ON CONFLICT (event_id,member_id) DO UPDATE SET driver_id=excluded.driver_id,pickup_place=excluded.pickup_place
          `, [id, user.id, driverId ?? null, pickup || null]);
        } else if (action === 'take') {
          if (!driving) throw error(409, 'Biete zuerst ein Auto an.');
          const { rows: [passenger] } = await client.query(`
            SELECT c.driver_id, r.driver_id AS wanted_driver FROM event_carpool_members m
            LEFT JOIN event_carpools c USING (event_id,member_id)
            LEFT JOIN event_carpool_requests r USING (event_id,member_id)
            WHERE m.event_id=$1 AND m.member_id=$2
          `, [id, passengerId]);
          if (!passenger || (passenger.driver_id && passenger.driver_id !== user.id) ||
            (passenger.wanted_driver && passenger.wanted_driver !== user.id)) {
            throw error(409, 'Diese Person ist für dein Auto nicht verfügbar.');
          }
          if (!passenger.driver_id && !(await client.query(`
            SELECT 1 FROM event_carpools c WHERE c.event_id=$1 AND c.member_id=$2 AND c.seats>(
              SELECT count(*) FROM event_carpools s WHERE s.event_id=$1 AND s.driver_id=$2 AND s.member_id<>$2
            )
          `, [id, user.id])).rowCount) throw error(409, 'Dein Auto ist voll.');
          await client.query(`
            INSERT INTO event_carpools (event_id,member_id,driver_id,pickup_place,pickup_time)
            VALUES ($1,$2,$3,$4,$5)
            ON CONFLICT (event_id,member_id) DO UPDATE
            SET pickup_place=excluded.pickup_place,pickup_time=excluded.pickup_time
          `, [id, passengerId, user.id, pickup || null, pickupTime ?? null]);
          await client.query('DELETE FROM event_carpool_requests WHERE event_id=$1 AND member_id=$2', [id, passengerId]);
        } else if (action === 'join') {
          if (driving) throw error(409, 'Ziehe zuerst dein eigenes Auto zurück.');
          const { rows: [car] } = await client.query(`
            SELECT seats, (SELECT count(*)::integer FROM event_carpools
                WHERE event_id=$1 AND driver_id=$2 AND member_id<>$2) AS booked
            FROM event_carpools WHERE event_id=$1 AND member_id=$2 AND driver_id=$2
          `, [id, driverId]);
          if (!car) throw error(409, 'Dieses Auto ist nicht mehr verfügbar.');
          if (own?.driver_id !== driverId) {
            if (car.booked >= car.seats) throw error(409, 'Dieses Auto ist inzwischen voll.');
            await client.query(`
              INSERT INTO event_carpools (event_id, member_id, driver_id) VALUES ($1,$2,$3)
              ON CONFLICT (event_id, member_id) DO UPDATE SET driver_id=excluded.driver_id,pickup_place=NULL,pickup_time=NULL
            `, [id, user.id, driverId]);
          }
          await client.query('DELETE FROM event_carpool_requests WHERE event_id=$1 AND member_id=$2', [id, user.id]);
        } else if (action === 'withdraw' && driving) {
          await client.query(`
            INSERT INTO event_carpool_requests (event_id,member_id,pickup_place)
            SELECT event_id,member_id,pickup_place FROM event_carpools
            WHERE event_id=$1 AND driver_id=$2 AND member_id<>$2
            ON CONFLICT (event_id,member_id) DO NOTHING
          `, [id, user.id]);
          await client.query('DELETE FROM event_carpools WHERE event_id=$1 AND member_id=$2', [id, user.id]);
          await client.query('UPDATE event_carpool_requests SET driver_id=NULL WHERE event_id=$1 AND driver_id=$2', [id, user.id]);
        } else if (action === 'leave' && !driving) {
          await client.query('DELETE FROM event_carpools WHERE event_id=$1 AND member_id=$2', [id, user.id]);
          await client.query('DELETE FROM event_carpool_requests WHERE event_id=$1 AND member_id=$2', [id, user.id]);
        }
      }

      await client.query(`SELECT pg_notify('lago_changes', member_id::text) FROM (
        SELECT member_id FROM event_hosts WHERE event_id=$1
        UNION SELECT member_id FROM event_guests WHERE event_id=$1
      ) AS participants`, [id]);
      await client.query('COMMIT');
      return { saved: true };
    } catch (problem) {
      await client.query('ROLLBACK');
      throw problem;
    } finally {
      client.release();
    }
  });
}
