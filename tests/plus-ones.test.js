import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import pg from 'pg';
import { setupPlusOnes } from '../server/plus-ones.js';

test('stale host decisions cannot invite a replacement companion', { skip: !process.env.DATABASE_URL }, async () => {
  const connectionString = process.env.DATABASE_URL;
  const schema = 'plus_one_test_' + process.pid;
  const db = new pg.Client({ connectionString });
  await db.connect();
  const app = Fastify();
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path=' + schema);
    await db.query(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
    await db.query(`
      INSERT INTO members (email,password,name,approved,calendar_token)
        SELECT person,'fixture',person,true,person FROM unnest(ARRAY['Host','Requester','Anna','Peter','Co-host']) AS person;
      INSERT INTO events (host_id,title,starts_at,place,note,people,groups,plus_one_enabled)
        VALUES (1,'Test',now()+interval '1 day','','',ARRAY[2],'{}',true);
      INSERT INTO event_hosts(event_id,member_id) VALUES (1,5);
    `);
    const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
    setupPlusOnes(app, {
      db: pool, member: req => ({ id: Number(req.headers['x-member']) }),
      validId: id => Number.isInteger(id) && id > 0,
      error, missing: () => error(404, 'Missing'), invalid: message => error(400, message)
    });
    const submit = memberId => app.inject({
      method: 'POST', url: '/api/events/1/plus-one', headers: { 'x-member': '2' }, payload: { memberId }
    });
    const decide = (host, id, status) => app.inject({
      method: 'PATCH', url: '/api/events/1/plus-one/' + id, headers: { 'x-member': String(host) }, payload: { status }
    });
    const requests = async () => (await db.query('SELECT id,companion_id,status FROM event_plus_one_requests')).rows;
    const invited = async () => (await db.query('SELECT people FROM events WHERE id=1')).rows[0].people;
    assert.equal((await submit(3)).statusCode, 200);
    const [anna] = await requests();
    assert.equal((await decide(1, anna.id, 'declined')).statusCode, 200);
    assert.equal((await submit(4)).statusCode, 200);
    const [peter] = await requests();
    for (const status of ['accepted', 'declined']) {
      assert.equal((await decide(5, anna.id, status)).statusCode, 404);
      assert.deepEqual(await requests(), [{ id: peter.id, companion_id: 4, status: 'pending' }]);
      assert.deepEqual(await invited(), [2]);
    }
    assert.notEqual(peter.id, anna.id);
    assert.equal((await decide(5, peter.id, 'accepted')).statusCode, 200);
    assert.deepEqual(await invited(), [2, 4]);
  } finally {
    await app.close();
    await pool.end();
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
