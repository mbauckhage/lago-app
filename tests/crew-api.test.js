import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import pg from 'pg';
import { memberHomeOverlay } from '../server/race-buildings.js';

const schemaSql = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
const dbTest = { skip: !process.env.DATABASE_URL, timeout: 30000 };

test('a shared registered building uses the neutral survey geometry once for its consenting residents', () => {
  const catalogue = JSON.parse(gunzipSync(readFileSync(new URL('../server/data/rapperswil.json.gz', import.meta.url))));
  const [egid, building] = Object.entries(catalogue.buildings)[0];
  const { targets, revision } = memberHomeOverlay([{ name: 'A', egid }, { name: 'B', egid }]);
  assert.equal(revision, catalogue.revision);
  assert.deepEqual(targets, [{ id: `survey-${egid}`, name: 'A & B', egid: Number(egid), slot: 1,
    source: 'swisstopo', size: building.size, anchor: building.anchor, ranges: building.ranges }]);
});

async function database(t) {
  const schema = 'crew_test_' + randomBytes(8).toString('hex');
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  await db.query(`SET search_path TO ${schema}`);
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  return { db, url };
}

async function start(url, hostEnv = {}) {
  const server = spawn(process.execPath, ['--import', './tests/fixtures/crew-address-service.mjs', 'server/index.js'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', NODE_ENV: 'development', RAILWAY_ENVIRONMENT_NAME: '',
      LAGO_DEV_SEED: '', LAGO_ADMIN_EMAIL: '', LAGO_ADMIN_PASSWORD: '', DATABASE_URL: url.href, ...hostEnv },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  for await (const line of createInterface({ input: server.stdout })) {
    const match = line.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/);
    if (match) return {
      url: match[1] + '/api',
      async close() {
        const stopped = once(server, 'exit');
        server.kill();
        await stopped;
      }
    };
  }
  throw new Error('Test API exited before listening');
}

test('migration adopts only referenced legacy IDs, preserves rows and never resurrects a deleted managed crew', dbTest, async t => {
  const { db } = await database(t);
  await db.query(schemaSql);
  assert.equal((await db.query('SELECT id FROM lago_groups')).rowCount, 0);
  await db.query(`
    ALTER TABLE group_members DROP CONSTRAINT group_members_group_fk;
    INSERT INTO members(email,password,name,calendar_token,approved) VALUES ('member','x','Member','t',true);
    INSERT INTO lago_groups VALUES ('keep','Event only'),('unused','Existing empty crew');
    INSERT INTO group_members VALUES ('Membership only',1),('keep',1);
    INSERT INTO events(host_id,title,starts_at,place,note,people,groups)
      VALUES (1,'Legacy',now(),'','','{}',ARRAY['Event only','keep']);
  `);
  await db.query(schemaSql);
  await db.query(schemaSql);
  assert.deepEqual((await db.query('SELECT id,name FROM lago_groups ORDER BY id')).rows, [
    { id: 'Event only', name: 'Event only (2)' }, { id: 'Membership only', name: 'Membership only' },
    { id: 'keep', name: 'Event only' }, { id: 'unused', name: 'Existing empty crew' }
  ]);
  assert.equal((await db.query('SELECT * FROM group_members')).rowCount, 2);
  assert.deepEqual((await db.query('SELECT groups FROM events')).rows, [{ groups: ['Event only', 'keep'] }]);
  await db.query("DELETE FROM lago_groups WHERE id='Event only'");
  await db.query(schemaSql);
  assert.equal((await db.query("SELECT id FROM lago_groups WHERE id='Event only'")).rowCount, 0);
});

test('development sample crews require the explicit seed flag and survive an ordinary restart', dbTest, async t => {
  const { db, url } = await database(t);
  const seeded = await start(url, { LAGO_DEV_SEED: 'true' });
  await seeded.close();
  const sample = await db.query('SELECT group_name,member_id FROM group_members ORDER BY member_id');
  assert.ok(sample.rowCount > 0);
  const ordinary = await start(url);
  await ordinary.close();
  assert.deepEqual((await db.query('SELECT group_name,member_id FROM group_members ORDER BY member_id')).rows, sample.rows);
});

test('crew races, private addresses and map consent follow current membership, not group names or admin status', dbTest, async t => {
  const { db, url } = await database(t);
  let server = await start(url);
  const api = async (cookie, path, method = 'GET', body, status = 200) => {
    const res = await fetch(server.url + path, { method, headers: {
      ...(cookie && { cookie }), ...(body && { 'Content-Type': 'application/json' })
    }, body: JSON.stringify(body) });
    const json = await res.json();
    assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(json)}`);
    return json;
  };
  try {
    assert.deepEqual((await db.query('SELECT id FROM lago_groups')).rows, []);
    assert.deepEqual((await db.query('SELECT * FROM group_members')).rows, []);
    await db.query("ALTER TABLE members ALTER COLUMN id RESTART WITH 50001");
    const users = [];
    for (const [name, approved, admin] of [
      ['Owner', true, true], ['Overlap', true, false], ['Peer', true, false], ['Other', true, false], ['Pending', false, false]
    ]) {
      const { rows: [{ id }] } = await db.query(`INSERT INTO members(email,password,name,calendar_token,approved,admin)
        VALUES ($1,'x',$1,$1,$2,$3) RETURNING id`, [name, approved, admin]);
      const token = randomBytes(32).toString('hex');
      await db.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '1 hour')", [createHash('sha256').update(token).digest('hex'), id]);
      users.push({ id, cookie: 'lago_session=' + token });
    }
    const [owner, overlap, peer, other, pending] = users;
    const make = async name => (await api(owner.cookie, '/admin/groups', 'POST', { name }, 201)).id;
    const a = await make('Weekends'), b = await make('Cyclists'), empty = await make('No members');
    const route = (group, name) => `/crews/${group}/${name}`;
    const assign = (user, id, selected) => api(owner.cookie, '/admin/members/' + user.id, 'PATCH', { group: { id, selected } });
    assert.deepEqual(await api(owner.cookie, '/me/groups?details=1'), []);
    for (const [user, group] of [[overlap, a], [overlap, b], [peer, a], [other, b], [pending, a]]) await assign(user, group, true);
    assert.deepEqual(await api(overlap.cookie, '/me/groups?details=1'), [{ id: b, name: 'Cyclists' }, { id: a, name: 'Weekends' }]);
    for (const path of ['race', 'buildings', 'home']) {
      await api(null, route(a, path), 'GET', undefined, 401);
      await api(pending.cookie, route(a, path), 'GET', undefined, 403);
      await api(owner.cookie, route(a, path), 'GET', undefined, 404);
      await api(other.cookie, route(a, path), 'GET', undefined, 404);
      await api(peer.cookie, route(empty, path), 'GET', undefined, 404);
    }
    await assign(owner, a, true);
    await db.query("UPDATE members SET nicknames='{Ovi}',birthday='2000-01-03',category='core' WHERE id=$1", [overlap.id]);
    const { rows: [{ season }] } = await db.query("SELECT date_trunc('year', now() AT TIME ZONE 'Europe/Zurich') AT TIME ZONE 'Europe/Zurich' AS season");
    for (const [title, groups, status, cancelled, starts, ends, host] of [
      ['a', [a], 'Going'], ['both', [a, b], 'Going'], ['b', [b], 'Going'], ['b again', [b], 'Going'],
      ['private', [], 'Going'], ['maybe', [a], 'Maybe'], ['cancelled', [a], 'Going', true],
      ['old', [a], 'Going', false, new Date(+season - 1000)], ['not finished', [a], 'Going', false, season, new Date(Date.now() + 86400000)],
      ['organizer, not guest', [a], 'Going', false, season, null, overlap.id]
    ]) {
      const { rows: [{ id }] } = await db.query(`INSERT INTO events(host_id,title,starts_at,ends_at,people,groups,place,note,cancelled)
        VALUES ($1,$2,$3,$4,$5,$6,'','',$7) RETURNING id`, [host ?? owner.id, title, starts ?? season, ends ?? null, [overlap.id], groups, cancelled ?? false]);
      await db.query('INSERT INTO responses VALUES ($1,$2,$3)', [id, overlap.id, status]);
    }
    const race = (user, group) => api(user.cookie, route(group, 'race'));
    const teams = await race(owner, a);
    assert.deepEqual(teams.map(r => [r.name, r.race_points]), [['Overlap', 10], ['Owner', 0], ['Peer', 0]]);
    assert.deepEqual(teams[0], { id: overlap.id, name: 'Overlap', photo: '', birthday: '2000-01-03', nicknames: ['Ovi'], category: 'core',
      race_year: Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Zurich', year: 'numeric' }).format(season)),
      race_attendance_points: 10, race_hosting_points: 0, race_driving_points: 0, race_no_show_points: 0, race_points: 10 });
    assert.equal((await race(other, b)).find(row => row.id === overlap.id).race_points, 15);
    await api(owner.cookie, '/admin/groups/' + a, 'PATCH', { name: 'Renamed' });
    assert.deepEqual(await race(peer, a), teams);

    const home = (user, group, body, status = 200) => api(user.cookie, route(group, 'home'), body ? 'PUT' : 'GET', body, status);
    const buildings = (user, group) => api(user.cookie, route(group, 'buildings'));
    const blank = { address: '', shared: false }, saved = { address: 'Testweg 1', shared: false };
    const first = await buildings(peer, a);
    assert.equal(typeof first.revision, 'string');
    assert.deepEqual(first.targets, []);
    assert.deepEqual(await home(overlap, a), blank);
    await home(other, a, { addressId: 101 }, 404);
    await home(overlap, a, { shared: true }, 400);
    await api(null, '/me/home-addresses', 'POST', { query: 'Testweg' }, 401);
    const { results } = await api(overlap.cookie, '/me/home-addresses', 'POST', { query: 'Testweg' });
    assert.equal(results[0].label, saved.address);
    await home(overlap, a, { addressId: 999 }, 400);
    await home(overlap, a, { addressId: results[0].addressId, shared: true }, 400);
    assert.deepEqual(await home(overlap, a, { addressId: results[0].addressId }), saved);
    assert.deepEqual(await home(overlap, b), blank);
    assert.deepEqual(await home(peer, a), blank);
    assert.deepEqual(await buildings(peer, a), first);
    const notices = [];
    db.on('notification', ({ payload }) => notices.push(payload));
    await db.query('LISTEN lago_changes');
    const expectPeerNotice = async action => {
      notices.length = 0;
      await action();
      await db.query('SELECT 1');
      assert.ok(notices.includes(String(peer.id)));
    };
    await expectPeerNotice(() => home(overlap, a, { shared: true }));
    const map = await buildings(peer, a);
    assert.equal(map.targets[0].name, 'Overlap');
    assert.equal(map.targets[0].source, 'approximate');
    assert.doesNotMatch(JSON.stringify(map), /Testweg|address/i);
    assert.deepEqual(await buildings(other, b), first);
    await expectPeerNotice(() => home(overlap, a, { addressId: 101 }));
    assert.deepEqual(await buildings(peer, a), first);
    await home(overlap, a, { shared: true });
    await home(overlap, a, { shared: false });
    assert.deepEqual(await home(overlap, a), saved);
    await home(overlap, a, { shared: true });
    await home(overlap, b, { addressId: 101 });
    assert.deepEqual(await home(overlap, b, { addressId: null }), blank);
    assert.deepEqual(await buildings(peer, a), map);
    await expectPeerNotice(() => assign(overlap, a, false));
    assert.deepEqual(await buildings(peer, a), first);
    await home(overlap, a, undefined, 404);
    await api(overlap.cookie, route(a, 'race'), 'GET', undefined, 404);
    await assign(overlap, a, true);
    assert.deepEqual(await home(overlap, a), blank);
    assert.deepEqual(await buildings(peer, a), first);
    // Neither the peer nor the member needs a crew event to trigger map refreshes.
    await assign(peer, empty, true);
    await assign(overlap, empty, true);
    await home(overlap, empty, { addressId: 101 });
    await expectPeerNotice(() => home(overlap, empty, { shared: true }));
    await expectPeerNotice(() => home(overlap, empty, { shared: false }));
    await expectPeerNotice(() => assign(overlap, empty, false));
    await assign(owner, a, false);
    await api(owner.cookie, route(a, 'race'), 'GET', undefined, 404);

    await server.close();
    server = null;
    server = await start(url, { NODE_ENV: 'production', LAGO_CREW_ENABLED: 'false' });
    for (const path of ['race', 'buildings', 'home']) await api(peer.cookie, route(a, path), 'GET', undefined, 404);
    await api(peer.cookie, '/me/home-addresses', 'POST', { query: 'Testweg' }, 404);
    await api(peer.cookie, '/race/weather/forecast', 'GET', undefined, 404);
    assert.ok((await api(peer.cookie, '/me/groups?details=1')).some(group => group.id === a && group.name === 'Renamed'));
  } finally {
    if (server) await server.close();
  }
});
