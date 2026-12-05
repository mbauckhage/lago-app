import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';

export async function seedDevelopment(db, localOwner, mockPassword, token) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('lago development data'))");
    await client.query('CREATE TABLE IF NOT EXISTS lago_development_seed (version integer PRIMARY KEY)');
    const marker = await client.query('INSERT INTO lago_development_seed VALUES (1) ON CONFLICT DO NOTHING');
    if (marker.rowCount) {
      const owner = await localOwner(client);
      if (!owner) throw new Error('The development dataset requires a local owner account.');

      async function addMember(email, name, approved = true) {
        const { rows: [member] } = await client.query(
          `INSERT INTO members (email,password,name,approved,calendar_token,email_updates,push_updates)
           VALUES ($1,$2,$3,$4,$5,false,false) RETURNING id`,
          [email, await mockPassword(), name, approved, token()]
        );
        return member.id;
      }

      const me = owner.id;
      const lea = await addMember('lea@demo.lago.invalid', 'Lea Keller');
      const noah = await addMember('noah@demo.lago.invalid', 'Noah Frei');
      const mila = await addMember('mila@demo.lago.invalid', 'Mila Graf');
      const jonas = await addMember('jonas@demo.lago.invalid', 'Jonas Meier');
      const pending = await addMember('sam@demo.lago.invalid', 'Sam Weber', false);
      const group = 'lago-development-sample';
      await client.query('INSERT INTO lago_groups (id,name) VALUES ($1,$2)', [group, 'Seegruppe (Demo)']);
      await client.query(
        'INSERT INTO group_members (group_name,member_id) SELECT $1, unnest($2::int[])',
        [group, [me, lea, noah, mila]]
      );

      const today = DateTime.now().setZone('Europe/Zurich').startOf('day');
      const scenarios = [
        {
          title: 'Brunch am See', host: mila, day: 3, hour: 10, place: 'Seebadi',
          note: 'Wir treffen uns am Eingang und suchen gemeinsam einen Tisch.',
          people: [me, lea], deadline: true,
          replies: [[lea, 'Going']],
          chat: [[mila, 'Ich reserviere einen Tisch am Fenster.'], [lea, 'Kannst du auch für draussen fragen?']]
        },
        {
          title: 'Pizzaabend', host: me, day: 3, hour: 19, place: 'Bei mir',
          note: 'Den Teig mache ich. Bringt gern etwas zum Belegen mit.',
          people: [lea, noah, mila, jonas],
          replies: [[lea, 'Going'], [noah, 'Maybe'], [mila, 'Declined']],
          chat: [[lea, 'Ich bringe Mozzarella mit.'], [me, 'Super, der Ofen ist ab sieben heiss.'], [noah, 'Ich weiss morgen, ob es klappt.']],
          readThrough: 2
        },
        {
          title: 'Spaziergang am Ufer', host: lea, day: 3, hour: 16, place: 'Schiffsteg',
          cohost: me, people: [mila, jonas]
        },
        {
          title: 'Ausflug auf den Uetliberg', host: lea, day: 6, hour: 9, place: 'Zürich HB',
          groups: [group], replies: [[me, 'Going'], [noah, 'Maybe']],
          chat: [[lea, 'Treffpunkt unter der grossen Uhr.'], [me, 'Ich bin zehn Minuten früher da.']],
          readThrough: 2
        },
        {
          title: 'Kinoabend', host: noah, day: 9, hour: 20, place: 'Kino',
          people: [me, mila], replies: [[me, 'Maybe']]
        },
        {
          title: 'Tennismorgen', host: jonas, day: 12, hour: 8, place: 'Tennisclub',
          people: [me, lea], replies: [[me, 'Declined'], [lea, 'Going']]
        },
        {
          title: 'Grillieren im Park', host: mila, day: 5, hour: 18, place: 'Seepark', cancelled: true,
          people: [me, lea], chat: [[mila, 'Wegen Regen sagen wir ab.']]
        },
        {
          title: 'Kaffee am Markt', host: me, day: -3, hour: 11, place: 'Marktplatz',
          people: [lea, noah], replies: [[lea, 'Going'], [noah, 'Going']]
        }
      ];

      const eventIds = [];
      for (const scenario of scenarios) {
        const starts = today.plus({ days: scenario.day }).set({ hour: scenario.hour });
        const { rows: [{ id }] } = await client.query(
          `INSERT INTO events (host_id,title,starts_at,ends_at,place,note,people,groups,cancelled,rsvp_deadline)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [scenario.host, scenario.title, starts.toISO(), starts.plus({ hours: 2 }).toISO(), scenario.place,
            scenario.note ?? '', scenario.people ?? [], scenario.groups ?? [], scenario.cancelled ?? false,
            scenario.deadline ? starts.minus({ days: 1 }).toISO() : null]
        );
        eventIds.push(id);
        if (scenario.cohost) {
          await client.query('INSERT INTO event_hosts VALUES ($1,$2)', [id, scenario.cohost]);
        }
        for (const [member, status] of scenario.replies ?? []) {
          await client.query('INSERT INTO responses VALUES ($1,$2,$3)', [id, member, status]);
        }
        const messages = [];
        for (const [sender, body] of scenario.chat ?? []) {
          const result = await client.query(
            'INSERT INTO chat_messages (event_id,sender_id,client_id,body) VALUES ($1,$2,$3,$4) RETURNING id',
            [id, sender, randomUUID(), body]
          );
          messages.push(result.rows[0].id);
        }
        if (scenario.readThrough) {
          await client.query('INSERT INTO chat_reads VALUES ($1,$2,$3)', [id, me, messages[scenario.readThrough - 1]]);
        }
      }

      // Sample events and the pending account should never deliver push notifications.
      await client.query('DELETE FROM push_jobs WHERE event_id=ANY($1::int[]) OR registration_id=$2', [eventIds, pending]);
    }
    const raceSeed = await client.query('INSERT INTO lago_development_seed VALUES (2) ON CONFLICT DO NOTHING');
    if (raceSeed.rowCount) {
      const season = DateTime.now().setZone('Europe/Zurich').year;
      await client.query(`INSERT INTO crew_race_points (member_id,season,points)
        SELECT m.id,$1,sample.points FROM members m
        JOIN group_members gm ON gm.member_id=m.id AND gm.group_name='lago-development-sample'
        JOIN (VALUES ('lea@demo.lago.invalid',86),('mila@demo.lago.invalid',79),
          ('noah@demo.lago.invalid',33),('admin',58)) AS sample(email,points) ON m.email=sample.email
        WHERE m.approved
        ON CONFLICT (member_id,season) DO NOTHING`, [season]);
    }
    const carpoolSeed = await client.query('INSERT INTO lago_development_seed VALUES (3) ON CONFLICT DO NOTHING');
    if (carpoolSeed.rowCount) {
      const owner = await localOwner(client);
      const { rows: members } = await client.query(
        'SELECT id, email FROM members WHERE email=ANY($1::text[])',
        [['lea@demo.lago.invalid', 'mila@demo.lago.invalid', 'noah@demo.lago.invalid']]
      );
      const ids = new Map(members.map(({ email, id }) => [email, id]));
      const lea = ids.get('lea@demo.lago.invalid');
      const mila = ids.get('mila@demo.lago.invalid');
      const noah = ids.get('noah@demo.lago.invalid');
      const me = owner?.id;
      const carpools = [
        { title: 'Brunch am See', host: mila, driver: mila, seats: 2,
          requests: [[lea, mila, 'Bahnhof Seebach']] },
        { title: 'Pizzaabend', host: me, driver: me, seats: 3, nickname: 'Blauer Kombi',
          passengers: [[lea, 'Bahnhof Oerlikon', '18:35']] },
        { title: 'Ausflug auf den Uetliberg', host: lea, driver: lea, seats: 3,
          requests: [[me, null, null]] },
        { title: 'Kaffee am Markt', host: me, driver: me, seats: 2, nickname: 'Blauer Kombi',
          passengers: [[lea, 'Schiffsteg', '10:30'], [noah, 'Bahnhof', '10:45']] }
      ];

      for (const scenario of carpools) {
        if (!scenario.host) continue;
        const { rows: [event] } = await client.query(
          `SELECT e.id, ARRAY(SELECT member_id FROM event_carpool_members WHERE event_id=e.id) AS eligible
           FROM events e WHERE e.title=$1 AND e.host_id=$2 AND NOT e.cancelled
             AND NOT EXISTS (SELECT 1 FROM event_carpools WHERE event_id=e.id)
             AND NOT EXISTS (SELECT 1 FROM event_carpool_requests WHERE event_id=e.id)
           ORDER BY e.id LIMIT 1`,
          [scenario.title, scenario.host]
        );
        if (!event?.eligible.includes(scenario.driver)) continue;
        await client.query(
          'INSERT INTO event_carpools (event_id,member_id,driver_id,seats,car_nickname) VALUES ($1,$2,$2,$3,$4)',
          [event.id, scenario.driver, scenario.seats, scenario.nickname ?? null]
        );
        for (const [member, place, time] of scenario.passengers ?? []) {
          if (!event.eligible.includes(member)) continue;
          await client.query(
            'INSERT INTO event_carpools (event_id,member_id,driver_id,pickup_place,pickup_time) VALUES ($1,$2,$3,$4,$5)',
            [event.id, member, scenario.driver, place, time]
          );
        }
        for (const [member, driver, place] of scenario.requests ?? []) {
          if (!event.eligible.includes(member)) continue;
          await client.query(
            'INSERT INTO event_carpool_requests (event_id,member_id,driver_id,pickup_place) VALUES ($1,$2,$3,$4)',
            [event.id, member, driver, place]
          );
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
