import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import Fastify from 'fastify';
import pg from 'pg';
import { setupCrewHomes } from '../server/crew-homes.js';

test('home sharing follows the address revision and current crew membership', {
  skip: !process.env.DATABASE_URL
}, async t => {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  });
  await db.query('BEGIN');
  const schema = 'homes_test_' + process.pid;
  await db.query('CREATE SCHEMA ' + schema);
  await db.query('SET LOCAL search_path TO ' + schema);
  await db.query(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query('SELECT * FROM lago_groups')).rowCount, 0);
  await db.query(`INSERT INTO members (name,email,password,calendar_token,approved)
    SELECT n,n,n,n,true FROM unnest(ARRAY['Ada','Ben','Cara']) n;
    INSERT INTO lago_groups(id,name) VALUES ('a','First'),('b','Second');
    INSERT INTO group_members(group_name,member_id) VALUES ('a',1),('a',2),('b',1),('b',3)`);
  const catalogue = JSON.parse(gunzipSync(readFileSync(new URL('../server/data/rapperswil.json.gz', import.meta.url))));
  const egid = Number(Object.keys(catalogue.buildings)[0]);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({
    feature: { attributes: { adr_egaid: 123, bdg_egid: egid, stn_label: 'Private street' }, geometry: { x: 8.8, y: 47.2 } }
  }) }));
  setupCrewHomes(app, db, async req => ({ id: Number(req.headers.viewer) }),
    (statusCode, message) => Object.assign(new Error(message), { statusCode }));
  const call = (viewer, url, method = 'GET', payload) => app.inject({ headers: { viewer }, url, method, payload });
  const map = (viewer, id) => call(viewer, '/api/race/buildings?group=' + id);
  const save = () => call(1, '/api/me/home', 'PUT', { addressId: 123 });
  const { revision } = (await save()).json();
  assert.ok(revision);
  const share = () => call(1, '/api/me/home', 'PATCH', { groupId: 'a', revision, shared: true });
  assert.deepEqual((await map(2, 'a')).json().targets, []);
  assert.equal((await share()).statusCode, 200);
  await db.query("UPDATE lago_groups SET name='Renamed' WHERE id='a'");
  const visible = await map(2, 'a');
  assert.equal(visible.json().targets[0].name, 'Ada');
  assert.doesNotMatch(visible.body, /Private street/);
  assert.deepEqual((await map(3, 'b')).json().targets, []);
  assert.equal((await map(3, 'a')).statusCode, 403);
  await db.query("DELETE FROM group_members WHERE group_name='a' AND member_id=1");
  assert.equal((await map(1, 'a')).statusCode, 403);
  await db.query("INSERT INTO group_members(group_name,member_id) VALUES ('a',1)");
  assert.deepEqual((await map(2, 'a')).json().targets, []);
  assert.equal((await share()).statusCode, 200);
  await save();
  assert.deepEqual((await map(2, 'a')).json().targets, []);
  assert.equal((await share()).statusCode, 409);
});
