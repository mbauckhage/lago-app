import { setupCrewHomes } from './crew-homes.js';
import Fastify from 'fastify';
import { setupPlusOnes } from './plus-ones.js';
import { setupCarpools } from './carpools.js';
import { setupRaceWeather } from './race-weather.js';
import { setupCrewScoring } from './crew-scoring.js';
import { setupChat } from './chat.js';
import { setupLive } from './live.js';
import { queueReleasePush, setupPush } from './push.js';
import { setupAdmin } from './admin.js';
import { setupOnboarding } from './onboarding.js';
import { setupPasswordReset } from './password-reset.js';
import { setupAccountDeletion } from './account-deletion.js';
import { seedDevelopment } from './development-data.js';
import serveStatic from '@fastify/static';
import pg from 'pg';
import { DateTime } from 'luxon';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

pg.types.setTypeParser(pg.types.builtins.DATE, value => value);

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to your PostgreSQL connection URL.');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const app = Fastify({ bodyLimit: 1_500_000, logger: { serializers: {
  req: request => ({ method: request.method, url: request.url.startsWith('/calendar/') ? '/calendar/[private]' : request.url })
} } });
const derive = promisify(scrypt);
const token = () => randomBytes(32).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');
const statuses = ['Going', 'Maybe', 'Declined'];
const zone = 'Europe/Zurich';
const clean = value => typeof value === 'string' ? value.trim() : '';
const validEmail = address => address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);
const validPassword = password => typeof password === 'string' && password.length >= 12 && password.length <= 128;
const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const invalid = message => error(400, message);
const missing = () => error(404, 'Dieser Termin ist nicht verfügbar.');
const validId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;
const host = process.env.HOST || '127.0.0.1';
const loopbackHosts = ['localhost', '127.0.0.1', '::1', '[::1]'];
const localDevelopment = (!process.env.NODE_ENV || process.env.NODE_ENV === 'development') && loopbackHosts.includes(host);
const enableAllFeatures = localDevelopment && !process.env.RAILWAY_ENVIRONMENT_NAME;
const crewEnabled = enableAllFeatures || process.env.LAGO_CREW_ENABLED === 'true';

app.addHook('onClose', () => db.end());
app.addHook('onRequest', async (req, reply) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/calendar/')) reply.header('Cache-Control', 'no-store');
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.headers['sec-fetch-site'] === 'cross-site') {
    throw error(403, 'Öffne Lago Nostre, um diese Änderung vorzunehmen.');
  }
});
app.setErrorHandler((err, req, reply) => {
  if ((err.statusCode && err.statusCode < 500) || (err.statusCode === 503 && err.expose === true)) {
    let message = err.message;
    if (err.code?.startsWith('FST_ERR_')) {
      message = err.statusCode === 413 ? 'Die Anfrage ist zu gross.' : 'Die Anfrage konnte nicht verarbeitet werden.';
    }
    return reply.code(err.statusCode).send({ message });
  }
  req.log.error(err);
  return reply.code(500).send({ message: 'Etwas ist schiefgelaufen. Versuch es erneut.' });
});

const adminEmail = clean(process.env.LAGO_ADMIN_EMAIL).toLowerCase();
const adminPassword = process.env.LAGO_ADMIN_PASSWORD;
if (Boolean(adminEmail) !== Boolean(adminPassword) || (adminPassword && adminPassword.length < 12)) {
  throw new Error('Set both administrator credentials and use a password of at least 12 characters.');
}
await db.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));

async function passwordRecord(password) {
  const salt = token();
  return salt + ':' + (await derive(password, salt, 64)).toString('hex');
}

if (adminEmail && !(await db.query('SELECT 1 FROM members WHERE owner')).rowCount) {
  const { rows: [configured] } = await db.query('SELECT admin,approved FROM members WHERE email=$1', [adminEmail]);
  if (configured && (!configured.admin || !configured.approved)) {
    throw new Error('The configured administrator email already belongs to a non-administrator account.');
  }
  if (!configured) await db.query(
    'INSERT INTO members (email,password,name,approved,admin,calendar_token) VALUES ($1,$2,$3,true,true,$4) ON CONFLICT (email) DO NOTHING',
    [adminEmail, await passwordRecord(adminPassword), clean(process.env.LAGO_ADMIN_NAME) || 'Lago Nostre Admin', token()]
  );
}
await db.query(`UPDATE members SET owner=true WHERE NOT owner AND id=(
  SELECT id FROM members WHERE approved AND admin AND ($1='' OR email=$1) ORDER BY id LIMIT 1
) AND NOT EXISTS (SELECT 1 FROM members WHERE owner)`, [adminEmail]);

async function localOwner(connection) {
  const { rows: [owner] } = await connection.query('SELECT * FROM members WHERE owner');
  if (owner) return owner;
  await connection.query(
    'INSERT INTO members (email,password,name,approved,admin,owner,calendar_token) VALUES ($1,$2,$3,true,true,true,$4) ON CONFLICT DO NOTHING',
    ['admin', await passwordRecord(token()), clean(process.env.LAGO_ADMIN_NAME) || 'Lago Nostre Admin', token()]
  );
  return (await connection.query('SELECT * FROM members WHERE owner')).rows[0];
}

const databaseUrl = new URL(process.env.DATABASE_URL);
if (localDevelopment && !process.env.RAILWAY_ENVIRONMENT_NAME && process.env.LAGO_DEV_SEED !== 'false' &&
    loopbackHosts.includes(databaseUrl.hostname) && !databaseUrl.searchParams.has('host') &&
    !databaseUrl.searchParams.has('hostaddr')) {
  await seedDevelopment(db, localOwner, () => passwordRecord(token()), token);
}

function sessionCookie(value, seconds) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `lago_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}`;
}

function sessionToken(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)lago_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

async function signIn(reply, { id, password }) {
  const session = token();
  const seconds = 60 * 60 * 24 * 30;
  const result = await db.query(`
    INSERT INTO sessions (token,member_id,expires)
    SELECT $1,id,$3 FROM members WHERE id=$2 AND password=$4 FOR UPDATE
  `, [hash(session), id, new Date(Date.now() + seconds * 1000), password]);
  if (!result.rowCount) throw error(401, 'Melde dich erneut an.');
  reply.header('Set-Cookie', sessionCookie(session, seconds));
}

async function member(req, access = 'approved', connection = db) {
  const session = sessionToken(req);
  if (!session) throw error(401, 'Melde dich an, um fortzufahren.');
  const { rows: [user] } = await connection.query(
    'SELECT m.* FROM sessions s JOIN members m ON m.id=s.member_id WHERE s.token=$1 AND s.expires>now()',
    [hash(session)]
  );
  if (!user) throw error(401, 'Melde dich an, um fortzufahren.');
  if (access !== 'signed-in' && !user.approved) throw error(403, 'Dein Konto wartet auf die Freigabe.');
  if (access === 'admin' && !user.admin) throw error(403, 'Diese Aktion ist der Administration vorbehalten.');
  return user;
}

function account(user) {
  const { id, name, approved, admin, owner, photo, birthday, nicknames, email_updates, push_updates, calendar_prompt_seen, calendar_token, onboarding_stage } = user;
  return { id, name, approved, admin, owner, photo, crewEnabled, ...(crewEnabled && approved ? { birthday, nicknames } : {}), email_updates, push_updates, calendar_prompt_seen, onboarding_stage, calendar_token: approved ? calendar_token : null };
}

const deliver = await setupPush(app, db, member, invalid, undefined, crewEnabled);
await setupLive(app, db, member, deliver);
setupChat(app, db, member, () => error(404, 'Dieser Chat ist nicht verfügbar.'), invalid, crewEnabled);
setupCarpools(app, db, member, { error, missing, invalid, validId, clean });
setupAdmin(app, db, member, error, crewEnabled, validatePhoto);
setupOnboarding(app, db, member, invalid);
setupPasswordReset(app, db, { token, hash, passwordRecord, validEmail, validPassword, invalid, clearSession: () => sessionCookie('', 0) });
setupAccountDeletion(app, db, { member, error, clearSession: () => sessionCookie('', 0) });
if (crewEnabled) setupCrewHomes(app, db, member, error);
if (crewEnabled) setupRaceWeather(app, member);
if (crewEnabled) setupCrewScoring(app, db, member, error);

app.get('/api/me/groups', async req => {
  const user = await member(req);
  const { rows } = await db.query(`SELECT g.id,g.name${crewEnabled && req.query.details === '1' && req.query.crew === '1' ? ",coalesce(g.photo, '') AS photo" : ''} FROM group_members gm
    JOIN lago_groups g ON g.id=gm.group_name WHERE gm.member_id=$1 ORDER BY g.name`, [user.id]);
  return req.query.details === '1' ? rows : rows.map(row => row.id);
});

app.post('/api/register', async (req, reply) => {
  const { email, password, name } = req.body ?? {};
  const address = clean(email).toLowerCase();
  const displayName = clean(name);
  if (!validEmail(address)) throw invalid('Gib eine gültige E-Mail-Adresse ein.');
  if (!validPassword(password)) throw invalid('Verwende ein Passwort mit 12 bis 128 Zeichen.');
  if (!displayName || displayName.length > 35) throw invalid('Gib einen Anzeigenamen mit höchstens 35 Zeichen ein.');
  const { rows: [user] } = await db.query(
    'INSERT INTO members (email,password,name,calendar_token) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING *',
    [address, await passwordRecord(password), displayName, token()]
  );
  if (!user) throw error(409, 'Für diese E-Mail-Adresse gibt es bereits ein Konto. Melde dich an.');
  await signIn(reply, user);
  return reply.code(201).send(account(user));
});

app.post('/api/login', async (req, reply) => {
  const { email, password } = req.body ?? {};
  if (typeof password !== 'string' || password.length > 128) throw invalid('Gib deine E-Mail-Adresse und dein Passwort ein.');
  const address = clean(email).toLowerCase();
  if (localDevelopment && loopbackHosts.includes(req.hostname) && address === 'admin' && password === 'admin') {
    const owner = await localOwner(db);
    if (owner) {
      await signIn(reply, owner);
      return account(owner);
    }
  }
  const { rows: [user] } = await db.query('SELECT * FROM members WHERE email=$1', [address]);
  const [salt, expected] = (user?.password ?? `${'0'.repeat(64)}:${'0'.repeat(128)}`).split(':');
  const actual = await derive(password, salt, 64);
  if (!user || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) throw error(401, 'Die E-Mail-Adresse oder das Passwort ist falsch.');
  await signIn(reply, user);
  return account(user);
});

app.post('/api/logout', async (req, reply) => {
  const session = sessionToken(req);
  if (session) {
    await db.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND member_id=(SELECT member_id FROM sessions WHERE token=$2)', [req.body?.endpoint, hash(session)]);
    await db.query('DELETE FROM sessions WHERE token=$1', [hash(session)]);
  }
  return reply.header('Set-Cookie', sessionCookie('', 0)).code(204).send();
});

app.get('/api/health', async (req, reply) => {
  try {
    await db.query('SELECT 1');
    return { status: 'ok' };
  } catch (err) {
    req.log.error(err);
    return reply.code(503).send({ status: 'unavailable' });
  }
});

app.get('/api/me', async req => account(await member(req, 'signed-in')));

app.patch('/api/me', async req => {
  const user = await member(req);
  const { name, photo, birthday: submittedBirthday, nicknames: submittedNicknames, email_updates, push_updates, completeOnboardingFor } = req.body ?? {};
  const completingOnboarding = completeOnboardingFor !== undefined;
  if (completingOnboarding && completeOnboardingFor !== user.id) throw invalid('Dieses Profil gehört zu einem anderen Konto.');
  const hasBirthday = Object.hasOwn(req.body ?? {}, 'birthday');
  const hasNicknames = Object.hasOwn(req.body ?? {}, 'nicknames');
  if (!crewEnabled && (hasBirthday || hasNicknames)) throw error(403, 'Crew ist nicht verfügbar.');
  const displayName = name === undefined ? null : clean(name);
  const birthday = clean(submittedBirthday);
  const nicknames = Array.isArray(submittedNicknames) ? submittedNicknames.map(clean).filter(Boolean) : null;
  if ((completingOnboarding || displayName !== null) && (!displayName || displayName.length > 35)) {
    throw invalid('Gib einen Anzeigenamen mit höchstens 35 Zeichen ein.');
  }
  if (hasBirthday && submittedBirthday != null && typeof submittedBirthday !== 'string') throw invalid('Gib ein gültiges Geburtsdatum aus der Vergangenheit ein.');
  if (birthday && (!/^\d{4}-\d{2}-\d{2}$/.test(birthday) || !DateTime.fromISO(birthday, { zone: 'UTC' }).isValid || birthday > DateTime.now().setZone(zone).toISODate())) {
    throw invalid('Gib ein gültiges Geburtsdatum aus der Vergangenheit ein.');
  }
  if (hasNicknames && (!nicknames || nicknames.length > 20 || nicknames.some(nickname => nickname.length > 35) || new Set(nicknames.map(nickname => nickname.toLocaleLowerCase('de-CH'))).size !== nicknames.length)) {
    throw invalid('Gib höchstens 20 verschiedene Spitznamen mit je maximal 35 Zeichen ein.');
  }
  validatePhoto(photo);
  for (const preference of [email_updates, push_updates]) {
    if (preference !== undefined && typeof preference !== 'boolean') throw invalid('Wähle deine Benachrichtigungseinstellungen.');
  }
  const { rows: [updated] } = await db.query(
    `UPDATE members SET name=coalesce($1,name),photo=coalesce($2,photo),
      birthday=CASE WHEN $3 THEN $4::date ELSE birthday END,nicknames=CASE WHEN $5 THEN $6::text[] ELSE nicknames END,
      email_updates=coalesce($7,email_updates),push_updates=coalesce($8,push_updates),
      onboarding_stage=CASE WHEN $9 THEN 'complete' ELSE onboarding_stage END WHERE id=$10 RETURNING *`,
    [displayName, photo, hasBirthday, birthday || null, hasNicknames, nicknames, email_updates, push_updates, completingOnboarding, user.id]
  );
  return account(updated);
});

app.put('/api/me/calendar/prompt', async req => {
  const user = await member(req);
  const { rowCount } = await db.query('UPDATE members SET calendar_prompt_seen=true WHERE id=$1 AND NOT calendar_prompt_seen', [user.id]);
  return { showPrompt: rowCount === 1 };
});

app.post('/api/me/calendar', async req => {
  const user = await member(req);
  const { rows: [updated] } = await db.query('UPDATE members SET calendar_token=$1 WHERE id=$2 RETURNING *', [token(), user.id]);
  return account(updated);
});

app.get('/api/members', async req => {
  const user = await member(req);
  const raceYear = DateTime.now().setZone(zone).year;
  const includeRace = crewEnabled && req.query.crew === '1';
  const raceFields = includeRace ? `${raceYear} AS race_year,
    race.attendance AS race_attendance_points, race.hosting AS race_hosting_points,
    race.driving AS race_driving_points, race.no_show AS race_no_show_points,
    (race.manual + race.event_total)::double precision AS race_points,` : '';
  const raceJoin = includeRace ? `LEFT JOIN LATERAL (
    SELECT coalesce(sum(result.points - CASE WHEN result.drove THEN 2 ELSE 0 END)
        FILTER (WHERE result.outcome='attended'),0)::double precision AS attendance,
      coalesce(sum(result.points - CASE WHEN result.drove THEN 2 ELSE 0 END)
        FILTER (WHERE result.outcome IN ('organized','hosted')),0)::double precision AS hosting,
      (2 * count(*) FILTER (WHERE result.drove))::double precision AS driving,
      coalesce(sum(result.points) FILTER (WHERE result.outcome='no_show'),0)::double precision AS no_show,
      coalesce((SELECT points FROM crew_race_points WHERE member_id=m.id AND season=${raceYear}),0)::double precision AS manual,
      coalesce(sum(result.points),0) AS event_total
    FROM crew_effective_event_results result
    JOIN events e ON e.id=result.event_id
    WHERE result.member_id=m.id
      AND extract(year FROM e.starts_at AT TIME ZONE 'Europe/Zurich')=${raceYear}
  ) race ON EXISTS (
    SELECT 1 FROM group_members gm JOIN group_members own ON own.group_name=gm.group_name AND own.member_id=$1
    WHERE gm.member_id=m.id
  )` : '';
  const { rows } = await db.query(`SELECT m.id,m.name,m.photo,${crewEnabled ? 'm.birthday,m.nicknames,' : ''}${raceFields}
    ARRAY(SELECT gm.group_name FROM group_members gm
      JOIN group_members own ON own.group_name=gm.group_name AND own.member_id=$1
      WHERE gm.member_id=m.id ORDER BY gm.group_name) AS groups
    FROM members m ${raceJoin} WHERE m.approved ORDER BY m.name,m.id`, [user.id]);
  return rows;
});

app.get('/api/members/:id/points', async req => {
  await member(req);
  const id = Number(req.params.id);
  if (!validId(id)) throw missing();
  const { rows: [points] } = await db.query(`
    SELECT
      coalesce(sum(p.amount) FILTER (WHERE p.category='attendance'), 0)::int AS attendance,
      coalesce(sum(p.amount) FILTER (WHERE p.category='hosting'), 0)::int AS hosting
    FROM members m
    LEFT JOIN active_member_points p ON p.member_id=m.id
    WHERE m.id=$1 AND m.approved GROUP BY m.id
  `, [id]);
  if (!points) throw missing();
  return points;
});

app.get('/api/events', async req => {
  const user = await member(req);
  const { rows } = await db.query(`
    SELECT e.*, coalesce(e.ends_at,e.starts_at)<=now() AS finished,
      e.starts_at>now() AS "carpoolsOpen",
      e.plus_one_enabled AND e.starts_at>now() AND NOT e.cancelled AS "plusOneOpen",
      (SELECT coalesce(json_agg(json_build_object('id', p.id, 'name', p.guest_name) ORDER BY p.id), '[]'::json)
        FROM event_plus_one_requests p WHERE p.event_id=e.id AND p.status='accepted' AND p.companion_id IS NULL) AS "externalGuests",
      CASE WHEN e.plus_one_enabled AND NOT e.cancelled THEN (
        SELECT coalesce(json_agg(json_build_object('id', p.id, 'requester', m.name,
          'companionType', CASE WHEN p.companion_id IS NULL THEN 'external' ELSE 'member' END,
          'name', coalesce(c.name, p.guest_name), 'status', p.status) ORDER BY p.id), '[]'::json)
        FROM event_plus_one_requests p JOIN members m ON m.id=p.requester_id LEFT JOIN members c ON c.id=p.companion_id
        WHERE p.event_id=e.id AND (p.requester_id=$1 OR (
          p.status='pending'
          AND EXISTS(SELECT 1 FROM event_hosts h WHERE h.event_id=e.id AND h.member_id=$1)
          AND EXISTS(SELECT 1 FROM event_guests g WHERE g.event_id=e.id AND g.member_id=p.requester_id)))
      ) ELSE '[]'::json END AS "plusOneRequests",
      (SELECT meeting_point FROM event_carpool_departures WHERE event_id=e.id) AS "carpoolDeparture",
      CASE WHEN NOT e.cancelled THEN event_carpool_overview(e.id) ELSE '[]'::json END AS carpools,
      CASE WHEN NOT e.cancelled AND e.starts_at>now() THEN (
        SELECT coalesce(json_agg(json_build_object('id', r.member_id, 'name', m.name,
          'driverId', r.driver_id, 'pickupPlace', r.pickup_place) ORDER BY m.name,m.member_id), '[]'::json)
        FROM event_carpool_requests r JOIN event_carpool_members m USING (event_id, member_id)
        WHERE r.event_id=e.id
      ) ELSE '[]'::json END AS "carpoolRequests",
      ${crewEnabled ? '(SELECT points FROM crew_effective_event_results WHERE event_id=e.id AND member_id=$1) AS race_award,' : ''}
      ARRAY(SELECT id FROM lago_groups WHERE id=ANY(e.groups)) AS active_groups, h.name AS host, h.photo AS host_photo, s.status,
      EXISTS(SELECT 1 FROM event_hosts eh WHERE eh.event_id=e.id AND eh.member_id=$1) AS mine,
      (v.member_id IS NULL AND s.status IS NULL AND cr.member_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM event_hosts eh WHERE eh.event_id=e.id AND eh.member_id=$1)) AS unseen,
      (SELECT json_build_object('revision', a.revision, 'confirmed', a.confirmed, 'guestIds', a.guest_ids, 'hostIds', a.host_ids,
        'savedGuests', (SELECT coalesce(json_agg(json_build_object('id', m.id, 'name', m.name) ORDER BY m.name,m.id), '[]'::json)
          FROM members m WHERE m.id=ANY(a.guest_ids)))
        FROM event_attendance a WHERE a.event_id=e.id) AS attendance,
      ARRAY(SELECT eh.member_id FROM event_hosts eh WHERE eh.event_id=e.id ORDER BY (eh.member_id=e.host_id) DESC,eh.member_id) AS host_ids,
      COALESCE((SELECT json_agg(json_build_object('id',hm.id,'name',hm.name,'photo',hm.photo)
        ORDER BY CASE WHEN hm.id=e.host_id THEN 0 ELSE 1 END,hm.name,hm.id)
        FROM event_hosts eh JOIN members hm ON hm.id=eh.member_id WHERE eh.event_id=e.id), '[]'::json) AS hosts,
      (SELECT count(*)::int FROM chat_messages m WHERE m.event_id=e.id AND m.sender_id<>$1
        AND m.id>coalesce(cr.last_id,0)) AS unread,
      (SELECT count(*)::int FROM chat_reactions r JOIN chat_messages m ON m.id=r.message_id
        WHERE m.event_id=e.id AND m.sender_id=$1 AND r.member_id<>$1 AND r.unseen) AS unread_reactions,
      (SELECT json_build_object('emoji',r.emoji,'sender',a.name,'sender_id',a.id,'reacted_at',r.reacted_at)
        FROM chat_reactions r JOIN chat_messages m ON m.id=r.message_id JOIN members a ON a.id=r.member_id
        WHERE m.event_id=e.id AND m.sender_id=$1 AND r.member_id<>$1 AND r.reacted_at IS NOT NULL
        ORDER BY r.reacted_at DESC, r.activity_id DESC LIMIT 1) AS latest_reaction,
      (SELECT json_build_object('id',m.id,'body',left(m.body,120),'sent_at',m.sent_at,'sender',a.name,'sender_id',m.sender_id)
        FROM chat_messages m JOIN members a ON a.id=m.sender_id WHERE m.event_id=e.id
        ORDER BY m.id DESC LIMIT 1) AS latest_message,
      (SELECT coalesce(json_agg(json_build_object('id', m.id, 'name', m.name, 'status', r.status)
        ORDER BY m.name,m.id), '[]'::json)
        FROM event_guests g JOIN members m ON m.id=g.member_id
        LEFT JOIN responses r ON r.event_id=g.event_id AND r.member_id=g.member_id
        WHERE g.event_id=e.id) AS guests
    FROM events e JOIN members h ON h.id=e.host_id
    LEFT JOIN responses s ON s.event_id=e.id AND s.member_id=$1
    LEFT JOIN chat_reads cr ON cr.event_id=e.id AND cr.member_id=$1
    LEFT JOIN event_views v ON v.event_id=e.id AND v.member_id=$1
    WHERE EXISTS (SELECT 1 FROM event_hosts eh WHERE eh.event_id=e.id AND eh.member_id=$1)
      OR EXISTS (SELECT 1 FROM event_guests WHERE event_id=e.id AND member_id=$1)
    ORDER BY e.id DESC`, [user.id]);
  return rows.map(({ host_id, people, groups, active_groups, starts_at, ends_at, rsvp_deadline, race_score_revision, attendance, ...event }) => {
    const start = DateTime.fromJSDate(starts_at, { zone });
    const end = ends_at && DateTime.fromJSDate(ends_at, { zone });
    const rsvp = rsvp_deadline && DateTime.fromJSDate(rsvp_deadline, { zone });
    return {
      ...event, host_id, startsAt: start.toMillis(), finishesAt: (end ?? start).toMillis(), date: start.toISODate(), time: start.toFormat('HH:mm'),
      endDate: end?.toISODate(), endTime: end?.toFormat('HH:mm'), rsvpDeadline: rsvp?.toFormat("yyyy-MM-dd'T'HH:mm") ?? null,
      ...(event.mine ? { people, groups: active_groups, attendance, attendanceEnd: end?.toISO() } : {})
    };
  });
});

app.put('/api/events/:id/seen', async req => {
  const user = await member(req);
  const id = Number(req.params.id);
  if (!validId(id)) throw missing();
  const { rows: [result] } = await db.query(`
    WITH accessible AS (
      SELECT e.id FROM events e WHERE e.id=$1 AND (
        EXISTS (SELECT 1 FROM event_guests g WHERE g.event_id=e.id AND g.member_id=$2)
        OR EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id=e.id AND h.member_id=$2))
    ), recorded AS (
      INSERT INTO event_views (event_id,member_id)
        SELECT id,$2 FROM accessible ON CONFLICT DO NOTHING RETURNING member_id
    )
    SELECT EXISTS(SELECT 1 FROM accessible) AS allowed,
      (SELECT pg_notify('lago_changes',member_id::text) FROM recorded) AS signal
  `, [id, user.id]);
  if (!result.allowed) throw missing();
  return { saved: true };
});

function validatePhoto(photo) {
  if (photo !== undefined && (typeof photo !== 'string' || photo.length > 1_400_000 ||
    (photo && !/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(photo)))) {
    throw invalid('Wähle ein JPEG-, PNG- oder WebP-Bild unter 1 MB.');
  }
}

function eventDateTime(date, time) {
  const dateTime = typeof date === 'string' && typeof time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date + 'T' + time)
    ? DateTime.fromISO(date + 'T' + time, { zone }) : null;
  if (!dateTime?.isValid || dateTime.toISODate() !== date || dateTime.toFormat('HH:mm') !== time) {
    throw invalid('Gib ein gültiges Datum und eine gültige Uhrzeit ein.');
  }
  return dateTime;
}

async function eventFields(body, host, editing = false, eventId = null) {
  const { title, date, time, endDate, endTime, place, note, photo, people, groups: selected } = body ?? {};
  let submittedHosts = body?.hosts;
  if (submittedHosts === undefined) {
    if (editing && validId(eventId)) {
      const { rows } = await db.query('SELECT eh.member_id FROM event_hosts eh JOIN events e ON e.id=eh.event_id WHERE eh.event_id=$1 ORDER BY (eh.member_id=e.host_id) DESC,eh.member_id', [eventId]);
      submittedHosts = rows.map(row => row.member_id);
    } else submittedHosts = [host];
  }
  const plusOneEnabled = body?.plusOneEnabled;
  if (plusOneEnabled !== undefined && typeof plusOneEnabled !== 'boolean') throw invalid('Wähle eine gültige Plus-eins-Einstellung.');
  const hasRsvpDeadline = Object.hasOwn(body ?? {}, 'rsvpDeadline');
  let rsvpDeadline = null;
  const dateTime = eventDateTime(date, time);
  const end = endDate === undefined && endTime === undefined ? null : eventDateTime(endDate, endTime);
  if (end && end <= dateTime) throw invalid('Das Ende muss nach dem Start liegen.');
  if (hasRsvpDeadline && body.rsvpDeadline != null && body.rsvpDeadline !== '') {
    const value = body.rsvpDeadline;
    const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? DateTime.fromISO(value, { zone }) : null;
    if (!parsed?.isValid || parsed.toFormat("yyyy-MM-dd'T'HH:mm") !== value || parsed >= dateTime) {
      throw invalid('Die Antwortfrist muss gültig sein und vor dem Terminstart liegen.');
    }
    rsvpDeadline = parsed.toJSDate();
  }
  if (!clean(title) || clean(title).length > 75 || clean(place).length > 80 || clean(note).length > 350) {
    throw invalid('Gib einen Titel ein und beachte die Zeichenlimiten der Felder.');
  }
  if (!Array.isArray(submittedHosts) || !submittedHosts.length || submittedHosts.length > 20 || !submittedHosts.every(id => validId(id)) || new Set(submittedHosts).size !== submittedHosts.length ||
      (!editing && !submittedHosts.includes(host)) || !Array.isArray(people) || people.length > 500 || !people.every(id => validId(id) && !submittedHosts.includes(id)) ||
      !Array.isArray(selected) || !selected.every(group => typeof group === 'string' && group.length <= 64)) throw invalid('Wähle gültige Personen oder Gruppen aus.');
  validatePhoto(photo);
  const invitees = [...new Set(people)];
  if (!editing && !invitees.length && !selected.length) throw invalid('Wähle mindestens eine Person oder Gruppe aus.');
  const result = await db.query('SELECT id FROM members WHERE approved AND id=ANY($1::int[])', [invitees]);
  if (result.rowCount !== invitees.length) throw invalid('Eine eingeladene Person ist nicht verfügbar. Lade die Seite neu und versuch es erneut.');
  const hostResult = await db.query('SELECT id FROM members WHERE approved AND id=ANY($1::int[])', [submittedHosts]);
  if (hostResult.rowCount !== submittedHosts.length) throw invalid('Ein Gastgeber ist nicht verfügbar. Lade die Seite neu und versuch es erneut.');
  return { title: clean(title), startsAt: dateTime.toJSDate(), place: clean(place), note: clean(note), people: invitees,
    groups: [...new Set(selected)], hostIds: [...new Set(submittedHosts)], photo: photo ?? null, endsAt: end?.toJSDate() ?? null, rsvpDeadline, hasRsvpDeadline, plusOneEnabled };
}

const hostGroups = 'ARRAY(SELECT group_name FROM group_members WHERE member_id=$7)';

app.post('/api/events', async (req, reply) => {
  const user = await member(req);
  const values = await eventFields(req.body, user.id);
  const client = await db.connect();
  let event;
  try {
    await client.query('BEGIN');
    const result = await client.query(`INSERT INTO events (title,starts_at,place,note,people,groups,host_id,photo,ends_at,rsvp_deadline,plus_one_enabled)
      SELECT $1,$2,$3,$4,$5,$6,$8,coalesce($9,''),$10,$11,$12 WHERE $6::text[] <@ ${hostGroups} RETURNING id`,
      [values.title, values.startsAt, values.place, values.note, values.people, values.groups, user.id, values.hostIds[0], values.photo, values.endsAt, values.rsvpDeadline, values.plusOneEnabled ?? false]);
    event = result.rows[0];
    if (!event) throw invalid('Wähle nur Gruppen, denen du angehörst.');
    await client.query('INSERT INTO event_hosts (event_id,member_id) SELECT $1,unnest($2::int[]) ON CONFLICT DO NOTHING', [event.id, values.hostIds]);
    await client.query("DELETE FROM push_jobs WHERE event_id=$1 AND member_id=ANY($2::int[]) AND kind='invitation'", [event.id, values.hostIds]);
    await client.query("INSERT INTO push_jobs (event_id,member_id,kind) SELECT $1,unnest($2::int[]),'created'", [event.id, values.hostIds.slice(1)]);
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
  return reply.code(201).send(event);
});

app.patch('/api/events/:id', async req => {
  const user = await member(req);
  const id = Number(req.params.id);
  if (!validId(id)) throw missing();
  const values = await eventFields(req.body, user.id, true, id);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(`UPDATE events SET title=$1,starts_at=$2,place=$3,note=$4,people=$5,
      groups=ARRAY(SELECT unnest($6::text[]) UNION SELECT g FROM unnest(events.groups) g WHERE NOT g=ANY(${hostGroups})),host_id=$8,photo=coalesce($9,photo),
      ends_at=coalesce($10,ends_at), rsvp_deadline=CASE WHEN $13 THEN $12::timestamptz ELSE rsvp_deadline END, plus_one_enabled=coalesce($14,plus_one_enabled), updated_at=clock_timestamp() WHERE id=$11 AND NOT cancelled
      AND EXISTS(SELECT 1 FROM event_hosts eh WHERE eh.event_id=events.id AND eh.member_id=$7) AND $6::text[] <@ ${hostGroups}
      AND (cardinality($5::int[]) + cardinality($6::text[]) > 0 OR NOT events.groups <@ ${hostGroups})`,
      [values.title, values.startsAt, values.place, values.note, values.people, values.groups, user.id, values.hostIds[0], values.photo, values.endsAt, id, values.rsvpDeadline, values.hasRsvpDeadline, values.plusOneEnabled ?? null]);
    if (!rowCount) {
      if (!values.people.length && !values.groups.length) {
        const { rowCount: wouldRemoveLastInvite } = await client.query(`
          SELECT 1 FROM events e WHERE e.id=$1 AND NOT e.cancelled
            AND EXISTS (SELECT 1 FROM event_hosts eh WHERE eh.event_id=e.id AND eh.member_id=$2)
            AND e.groups <@ ARRAY(SELECT group_name FROM group_members WHERE member_id=$2)
        `, [id, user.id]);
        if (wouldRemoveLastInvite) throw invalid('Wähle mindestens eine Person oder Gruppe aus.');
      }
      throw missing();
    }
    await client.query(`
      UPDATE event_attendance a
      SET confirmed=false, host_ids='{}', guest_ids='{}', revision=a.revision+1
      FROM events e
      WHERE a.event_id=e.id AND a.event_id=$1 AND a.confirmed AND e.ends_at>now()
    `, [id]);
    await client.query('DELETE FROM event_hosts WHERE event_id=$1', [id]);
    await client.query('INSERT INTO event_hosts (event_id,member_id) SELECT $1,unnest($2::int[])', [id, values.hostIds]);
    await client.query('SELECT prune_event_carpools($1)', [id]);
    await client.query("DELETE FROM push_jobs WHERE event_id=$1 AND member_id=ANY($2::int[]) AND kind='invitation'", [id, values.hostIds]);
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
  return { saved: true };
});

setupPlusOnes(app, { db, member, validId, missing, invalid, error });

app.post('/api/events/:id/cancel', async req => {
  const user = await member(req);
  const id = Number(req.params.id);
  if (!validId(id)) throw missing();
  const { rowCount } = await db.query(
    'UPDATE events SET cancelled=true,updated_at=clock_timestamp() WHERE id=$1 AND NOT cancelled AND EXISTS(SELECT 1 FROM event_hosts eh WHERE eh.event_id=events.id AND eh.member_id=$2)', [id, user.id]
  );
  if (!rowCount) throw missing();
  return { saved: true };
});

app.put('/api/events/:id/attendance', async req => {
  const user = await member(req);
  const id = Number(req.params.id);
  if (!validId(id)) throw missing();
  const { guestIds, revision } = req.body ?? {};
  if (!Array.isArray(guestIds) || !guestIds.every(validId) || new Set(guestIds).size !== guestIds.length ||
      !(revision === 0 || validId(revision))) throw invalid('Wähle gültige Gäste aus.');

  const client = await db.connect();
  let attendance;
  try {
    await client.query('BEGIN');
    const { rows: [event] } = await client.query(`
      SELECT id, cancelled, ends_at <= now() AS ended FROM events WHERE id=$1 FOR UPDATE
    `, [id]);
    if (!event) throw missing();
    const { rows: hosts } = await client.query('SELECT member_id FROM event_hosts WHERE event_id=$1', [id]);
    if (!hosts.some(host => host.member_id === user.id)) throw missing();
    if (event.cancelled || !event.ended) throw invalid('Die Anwesenheit kann erst nach dem Ende eines nicht abgesagten Termins bestätigt werden.');

    const { rows: [saved] } = await client.query('SELECT * FROM event_attendance WHERE event_id=$1', [id]);
    if ((saved?.revision ?? 0) !== revision) throw error(409, 'Die Anwesenheitsliste wurde inzwischen geändert. Öffne sie erneut.');
    const hostIds = saved?.confirmed ? saved.host_ids : hosts.map(host => host.member_id);
    const { rows: guests } = await client.query('SELECT member_id FROM event_guests WHERE event_id=$1', [id]);
    const allowed = new Set([...guests.map(guest => guest.member_id), ...(saved?.guest_ids ?? [])]);
    if (!guestIds.every(guestId => allowed.has(guestId) && !hostIds.includes(guestId))) {
      throw invalid('Die Gästeliste hat sich geändert. Öffne die Anwesenheitsliste erneut.');
    }
    const { rows: [row] } = await client.query(`
      INSERT INTO event_attendance (event_id, host_ids, guest_ids) VALUES ($1,$2,$3)
      ON CONFLICT (event_id) DO UPDATE SET confirmed=true, host_ids=excluded.host_ids, guest_ids=excluded.guest_ids,
        revision=event_attendance.revision+1
      RETURNING revision, confirmed, guest_ids AS "guestIds", host_ids AS "hostIds"
    `, [id, hostIds, guestIds]);
    attendance = row;
    const recipients = [...new Set([...hosts.map(host => host.member_id), ...hostIds, ...guestIds, ...(saved?.guest_ids ?? [])])];
    await client.query("SELECT pg_notify('lago_changes', member_id::text) FROM unnest($1::int[]) AS member_id", [recipients]);
    await client.query('COMMIT');
  } catch (problem) {
    await client.query('ROLLBACK');
    throw problem;
  } finally {
    client.release();
  }
  return attendance;
});

app.delete('/api/events/:id', async (req, reply) => {
  const user = await member(req);
  const id = Number(req.params.id);
  if (!validId(id)) throw missing();
  const { rowCount } = await db.query(`
    DELETE FROM events e WHERE e.id=$1 AND e.cancelled
      AND EXISTS (SELECT 1 FROM event_hosts eh WHERE eh.event_id=e.id AND eh.member_id=$2)
  `, [id, user.id]);
  if (!rowCount) throw missing();
  return reply.code(204).send();
});

app.put('/api/events/:id/rsvp', async req => {
  const user = await member(req);
  const id = Number(req.params.id);
  const status = req.body?.status;
  if (!validId(id)) throw missing();
  if (!statuses.includes(status)) throw invalid('Wähle «Dabei», «Vielleicht» oder «Abgesagt».');
  const { rowCount } = await db.query(`
    INSERT INTO responses (event_id,member_id,status)
    SELECT e.id,$2,$3 FROM events e JOIN event_guests g ON g.event_id=e.id AND g.member_id=$2
    WHERE e.id=$1 AND NOT e.cancelled AND coalesce(e.ends_at,e.starts_at)>clock_timestamp() FOR UPDATE OF e
    ON CONFLICT (event_id,member_id) DO UPDATE SET status=excluded.status`, [id, user.id, status]);
  if (!rowCount) throw missing();
  return { saved: true };
});

const calendarDate = date => DateTime.fromJSDate(date, { zone: 'utc' }).toFormat("yyyyMMdd'T'HHmmss'Z'");
const calendarText = value => value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[;,]/g, '\\$&');
function fold(line) {
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

app.get('/calendar/:file', async (req, reply) => {
  const match = /^([a-f0-9]{64})\.ics$/.exec(req.params.file);
  if (!match) throw error(404, 'Dieser Kalender ist nicht verfügbar.');
  const { rows: [user] } = await db.query('SELECT id FROM members WHERE approved AND calendar_token=$1', [match[1]]);
  if (!user) throw error(404, 'Dieser Kalender ist nicht verfügbar.');
  const { rows } = await db.query(`
    SELECT e.* FROM events e
    WHERE NOT e.cancelled AND (EXISTS (SELECT 1 FROM event_hosts eh WHERE eh.event_id=e.id AND eh.member_id=$1) OR EXISTS (
      SELECT 1 FROM event_guests g JOIN responses r USING (event_id,member_id)
      WHERE g.event_id=e.id AND g.member_id=$1 AND r.status IN ('Going','Maybe')
    )) ORDER BY e.starts_at`, [user.id]);
  const entries = rows.flatMap(e => [
    'BEGIN:VEVENT', `UID:${e.id}@lago`, 'DTSTAMP:' + calendarDate(e.updated_at),
    'DTSTART:' + calendarDate(e.starts_at),
    ...(e.ends_at ? ['DTEND:' + calendarDate(e.ends_at)] : []), 'SUMMARY:' + calendarText(e.title),
    'LOCATION:' + calendarText(e.place), 'DESCRIPTION:' + calendarText(e.note), 'END:VEVENT'
  ]);
  return reply.type('text/calendar; charset=utf-8').send([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lago//Personal Calendar//EN', 'X-WR-CALNAME:Lago Nostre',
    ...entries, 'END:VCALENDAR', ''
  ].map(fold).join('\r\n'));
});

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
if (existsSync(dist)) await app.register(serveStatic, { root: dist });
app.addHook('onReady', async () => {
  const { version, highlights } = JSON.parse(readFileSync(new URL('../src/release-notes.json', import.meta.url), 'utf8'));
  if (highlights.length) await queueReleasePush(db, version);
});
await app.listen({ port: Number(process.env.PORT || 3000), host });
