import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Fastify from 'fastify';
import pg from 'pg';
import { setupChat } from '../server/chat.js';
import { setupPush } from '../server/push.js';

const invalid = message => Object.assign(new Error(message), { statusCode: 400 });
const missing = () => Object.assign(new Error('Missing'), { statusCode: 404 });
const member = async req => ({ id: Number(req.headers.member) });
const chat = '/api/crews/Lago%20Plus/chat';

test('crew chat endpoints are unavailable when Crew is disabled', async t => {
  const app = Fastify();
  t.after(() => app.close());
  setupChat(app, {}, member, missing, invalid, false);
  for (const url of ['/api/crew-chats', chat, chat + '/cover']) {
    assert.equal((await app.inject(url)).statusCode, 404);
  }
  assert.equal((await app.inject('/api/events/invalid/chat')).statusCode, 404);
});

test('legacy crew names stay separate from event IDs and chat input is validated', async t => {
  const app = Fastify();
  t.after(() => app.close());
  const calls = [];
  setupChat(app, { query: async (sql, values) => {
    calls.push(values);
    return { rows: [{ messages: [] }] };
  } }, member, missing, invalid, true);
  for (const url of [chat, '/api/crews/42/chat', '/api/events/42/chat']) {
    assert.deepEqual((await app.inject({ url, headers: { member: '2' } })).json(), { messages: [], more: false });
  }
  assert.deepEqual(calls, [['Lago Plus', 2, null, null], ['42', 2, null, null], [42, 2, null, null]]);
  for (const [method, suffix, payload] of [
    ['PUT', '/mute', { muted: 'false' }], ['PUT', '/read', { id: -1 }],
    ['POST', '', { body: ' ', client_id: randomUUID() }], ['PUT', '/1/reaction', { emoji: 'no' }]
  ]) assert.equal((await app.inject({ method, url: chat + suffix, payload })).statusCode, 400);
  assert.equal(calls.length, 3);
});

test('crew membership, history, reactions, read state, push and deletion', { skip: !process.env.DATABASE_URL }, async () => {
  const schema = 'crew_chat_' + randomUUID().replaceAll('-', '');
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + schema });
  const app = Fastify();
  const deliveries = [];
  try {
    await db.query('CREATE SCHEMA ' + schema);
    const sql = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
    await db.query(sql);
    await db.query(sql);
    await db.query(`INSERT INTO members(email,password,name,approved,calendar_token)
      SELECT i::text,'x',i::text,true,i::text FROM generate_series(1,3) i;
      INSERT INTO lago_groups(id,name) VALUES ('Lago Plus','Lago Plus'),('2','Andere');
      INSERT INTO group_members(group_name,member_id) VALUES ('Lago Plus',1),('Lago Plus',2),('2',1);
      INSERT INTO push_subscriptions(endpoint,member_id,subscription) VALUES ('a',1,'{}'),('b',2,'{}')`);
    setupChat(app, db, member, missing, invalid, true);
    const deliver = await setupPush(app, db, member, invalid, async (_, payload) => deliveries.push(JSON.parse(payload)), true);
    const request = (id, url, method = 'GET', payload) => app.inject({ headers: { member: String(id) }, url, method, payload });
    const list = async id => (await request(id, '/api/crew-chats')).json();
    assert.equal((await list(1)).length, 2);
    assert.deepEqual(await list(3), []);
    const message = { body: 'Hallo!', client_id: randomUUID() };
    assert.equal((await request(3, chat, 'POST', message)).statusCode, 404);
    const { id } = (await request(1, chat, 'POST', message)).json();
    assert.ok(id);
    assert.equal((await request(1, chat, 'POST', message)).json().id, id);
    assert.equal((await list(2))[0].unread, 1);
    assert.equal((await list(1))[0].unread, 0);
    await deliver();
    assert.deepEqual(deliveries.map(item => item.url), ['/?view=chat&crew=Lago%20Plus']);
    const reply = { ...message, client_id: randomUUID(), reply_to_id: id };
    assert.equal((await request(1, '/api/crews/2/chat', 'POST', reply)).statusCode, 404);
    assert.equal((await request(2, chat + '/read', 'PUT', { id })).statusCode, 200);
    assert.equal((await list(2))[0].unread, 0);
    assert.equal((await request(2, chat + '/' + id + '/reaction', 'PUT', { emoji: '👍' })).statusCode, 200);
    await deliver();
    assert.match(deliveries.at(-1).body, /reagiert/);
    assert.equal((await list(1)).find(row => row.id === 'Lago Plus').unread_reactions, 1);
    const ids = (await request(1, chat)).json().reactionIds;
    assert.equal(ids.length, 1);
    assert.equal((await request(1, chat + '/reactions/read', 'PUT', { ids })).statusCode, 200);
    assert.equal((await list(1)).find(row => row.id === 'Lago Plus').unread_reactions, 0);
    assert.equal((await request(2, chat + '/mute', 'PUT', { muted: true })).statusCode, 200);
    assert.equal((await request(1, chat, 'POST', reply)).statusCode, 200);
    await deliver();
    assert.equal(deliveries.length, 2);
    assert.equal((await list(2))[0].unread, 1);
    await db.query("DELETE FROM group_members WHERE member_id=2");
    assert.equal((await request(2, chat)).statusCode, 404);
    assert.equal((await request(2, chat + '/mute', 'PUT', { muted: false })).statusCode, 404);
    await db.query("INSERT INTO group_members(group_name,member_id) VALUES ('Lago Plus',2)");
    assert.equal((await list(2))[0].unread, 0);
    assert.equal((await list(2))[0].muted, false);
    assert.equal((await request(2, chat)).json().messages[1].reply_to.id, id);
    await db.query("DELETE FROM lago_groups WHERE id='Lago Plus'");
    assert.equal((await db.query('SELECT * FROM chat_messages')).rowCount, 0);
  } finally {
    await app.close();
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
