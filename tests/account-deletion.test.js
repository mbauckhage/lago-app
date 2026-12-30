import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { scryptSync, randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setupAccountDeletion } from '../server/account-deletion.js';

const password = 'correct-password';
const record = 'test-salt:' + scryptSync(password, 'test-salt', 64).toString('hex');
const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const clearSession = () => 'lago_session=; Path=/; Max-Age=0';

test('deletion requires the authenticated account and password, protects the owner and rolls back failures', async () => {
  const app = Fastify();
  const queries = [];
  const user = { id: 2, password: record, owner: false, approved: false };
  let fail = false;
  let changedPassword = false;
  const client = { query: async (sql, args) => {
    queries.push([sql, args]);
    if (fail && sql.startsWith('DELETE FROM members')) throw Error('fixture failure');
    return {};
  }, release() {} };
  setupAccountDeletion(app, { connect: async () => client }, {
    member: async (request, access, connection) => {
      assert.equal(access, 'signed-in');
      if (!request.headers.cookie) throw error(401, 'Sign in');
      return { ...user, ...(connection && changedPassword && { password: 'changed' }) };
    }, error, clearSession
  });
  const remove = (body, cookie = 'session') => app.inject({ method: 'DELETE', url: '/api/me', headers: cookie ? { cookie } : {}, payload: body });
  try {
    assert.equal((await remove({ accountId: 2, password }, '')).statusCode, 401);
    assert.equal((await remove({ accountId: 1, password })).statusCode, 400);
    assert.equal((await remove({ accountId: 2, password: 'incorrect' })).statusCode, 400);
    user.owner = true;
    assert.equal((await remove({ accountId: 2, password })).statusCode, 403);
    user.owner = false;
    assert.equal(queries.length, 0);
    changedPassword = true;
    assert.equal((await remove({ accountId: 2, password })).statusCode, 401);
    assert.equal(queries.at(-1)[0], 'ROLLBACK');
    assert.ok(!queries.some(([sql]) => sql.startsWith('DELETE')));
    changedPassword = false;
    fail = true;
    assert.equal((await remove({ accountId: 2, password })).statusCode, 500);
    assert.equal(queries.at(-1)[0], 'ROLLBACK');
    fail = false;
    const result = await remove({ accountId: 2, password });
    assert.equal(result.statusCode, 204);
    assert.match(result.headers['set-cookie'], /Max-Age=0/);
    assert.equal(queries.at(-1)[0], 'COMMIT');
    assert.deepEqual(queries.find(([sql]) => sql.startsWith('DELETE FROM members'))[1], [2]);
  } finally { await app.close(); }
});

test('PostgreSQL deletion removes member data, retains shared events, and frees the email', { skip: !process.env.DATABASE_URL }, async () => {
  const schema = 'account_delete_test_' + randomBytes(8).toString('hex');
  const control = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await control.connect();
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + schema });
  const app = Fastify();
  try {
    await control.query('CREATE SCHEMA ' + schema);
    await db.query(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
    await db.query(`INSERT INTO members (email,name,password,calendar_token,approved,admin,owner)
      VALUES ('owner@example.test','Owner',$1,'owner',true,true,true),
        ('delete@example.test','Delete',$1,'delete',true,false,false),
        ('other@example.test','Other',$1,'other',true,false,false),
        ('pending@example.test','Pending',$1,'pending',false,false,false)`, [record]);
    await db.query(`INSERT INTO sessions (token,member_id,expires) VALUES
      ('owner',1,now()+interval '1 hour'),('delete',2,now()+interval '1 hour'),
      ('another-device',2,now()+interval '1 hour'),('other',3,now()+interval '1 hour'),('pending',4,now()+interval '1 hour')`);
    await db.query("INSERT INTO lago_groups (id,name) VALUES ('crew','Crew')");
    await db.query("INSERT INTO group_members (group_name,member_id) VALUES ('crew',2),('crew',3)");
    await db.query("INSERT INTO member_homes (member_id,revision,label,egid,lat,lon) VALUES (2,$1,'Private address',1,47,8)", [randomUUID()]);
    await db.query(`INSERT INTO events (host_id,title,starts_at,ends_at,place,note,people,groups) VALUES
      (2,'Sole event',now()-interval '2 days',now()-interval '1 day','','',ARRAY[3],'{}'),
      (2,'Shared event',now()-interval '2 days',now()-interval '1 day','','',ARRAY[1],'{}'),
      (3,'Other event',now()-interval '2 days',now()-interval '1 day','','',ARRAY[1,2],'{}')`);
    await db.query("INSERT INTO event_hosts (event_id,member_id) VALUES (2,3)");
    await db.query("INSERT INTO responses VALUES (3,2,'Going'),(3,1,'Going')");
    await db.query("INSERT INTO event_attendance (event_id,host_ids,guest_ids) VALUES (2,ARRAY[2,3],ARRAY[1]), (3,ARRAY[3],ARRAY[1,2])");
    await db.query("INSERT INTO crew_race_points VALUES (2,2026,5),(3,2026,6)");
    await db.query("INSERT INTO crew_event_results (event_id,member_id,outcome,drove) VALUES (3,2,'attended',false),(3,1,'attended',false)");
    await db.query("INSERT INTO event_carpools (event_id,member_id,driver_id,seats) VALUES (3,2,2,2)");
    await db.query("INSERT INTO event_carpools (event_id,member_id,driver_id) VALUES (3,1,2)");
    await db.query("INSERT INTO event_carpool_requests (event_id,member_id,driver_id) VALUES (3,1,2)");
    await db.query("INSERT INTO push_subscriptions VALUES ('endpoint',2,'{}')");
    await db.query("INSERT INTO event_plus_one_requests (event_id,requester_id,companion_id) VALUES (3,1,2)");
    const message = await db.query("INSERT INTO chat_messages (event_id,sender_id,client_id,body) VALUES (3,2,$1,'Private text') RETURNING id", [randomUUID()]);
    await db.query("INSERT INTO chat_messages (event_id,sender_id,client_id,body,reply_to_id) VALUES (3,3,$1,'Retain this',$2)", [randomUUID(), message.rows[0].id]);
    setupAccountDeletion(app, db, {
      member: async (request, _, connection = db) => {
        const { rows: [user] } = await connection.query('SELECT m.* FROM members m JOIN sessions s ON s.member_id=m.id WHERE s.token=$1 AND s.expires>now()', [request.headers.cookie]);
        if (!user) throw error(401, 'Sign in');
        return user;
      }, error, clearSession
    });
    const remove = (cookie, accountId, secret = password) => app.inject({ method: 'DELETE', url: '/api/me', headers: { cookie }, payload: { accountId, password: secret } });
    assert.equal((await remove('owner', 1)).statusCode, 403);
    assert.equal((await remove('delete', 2, 'incorrect')).statusCode, 400);
    assert.equal((await remove('delete', 2)).statusCode, 204);
    const remaining = (await db.query('SELECT id,host_id,people FROM events ORDER BY id')).rows;
    assert.deepEqual(remaining, [{ id: 2, host_id: 3, people: [1] }, { id: 3, host_id: 3, people: [1] }]);
    assert.deepEqual((await db.query('SELECT event_id,member_id FROM event_hosts ORDER BY event_id')).rows, [{ event_id: 2, member_id: 3 }, { event_id: 3, member_id: 3 }]);
    assert.deepEqual((await db.query('SELECT host_ids,guest_ids,revision FROM event_attendance ORDER BY event_id')).rows,
      [{ host_ids: [3], guest_ids: [1], revision: 2 }, { host_ids: [3], guest_ids: [1], revision: 2 }]);
    for (const table of ['sessions','group_members','member_homes','responses','race_rsvp_history','crew_event_results','crew_race_points','member_points','push_subscriptions','push_jobs','event_carpools','chat_reactions','chat_reads']) {
      assert.equal((await db.query('SELECT 1 FROM ' + table + ' WHERE member_id=2')).rowCount, 0, table);
    }
    assert.equal((await db.query('SELECT 1 FROM members WHERE id=2')).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM event_plus_one_requests WHERE requester_id=2 OR companion_id=2')).rowCount, 0);
    assert.deepEqual((await db.query('SELECT sender_id,body,reply_to_id FROM chat_messages')).rows, [{ sender_id: 3, body: 'Retain this', reply_to_id: null }]);
    assert.equal((await db.query('SELECT 1 FROM event_carpools')).rowCount, 0);
    assert.equal((await db.query('SELECT driver_id FROM event_carpool_requests')).rows[0].driver_id, null);
    assert.equal((await remove('another-device', 2)).statusCode, 401);
    assert.equal((await remove('pending', 4)).statusCode, 204);
    const recreated = await db.query("INSERT INTO members (email,name,password,calendar_token) VALUES ('delete@example.test','New',$1,'new') RETURNING id,approved", [record]);
    assert.notEqual(recreated.rows[0].id, 2);
    assert.equal(recreated.rows[0].approved, false);
  } finally {
    await app.close();
    await db.end();
    await control.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await control.end();
  }
});
