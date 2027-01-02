import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import * as webpush from 'web-push';
import Fastify from 'fastify';
import { pushPayload, queueReleasePush, setupPush, validSubscription } from '../server/push.js';
import { setupChat } from '../server/chat.js';

const keys = webpush.generateVAPIDKeys();
const subscription = { endpoint: 'https://web.push.apple.com/test', keys: { p256dh: keys.publicKey, auth: Buffer.alloc(16).toString('base64url') } };
test('subscription validation rejects unsafe destinations and malformed keys', () => {
  assert.ok(validSubscription(subscription));
  for (const endpoint of ['http://web.push.apple.com/test', 'https://localhost/test', 'https://web.push.apple.com.evil.com/test', 'https://user@web.push.apple.com/test', 'https://web.push.apple.com:444/test']) {
    assert.ok(!validSubscription({ ...subscription, endpoint }));
  }
  assert.ok(!validSubscription({ ...subscription, keys: {} }));
});

test('reaction push names the reactor, emoji and event and opens chat', () => {
  const payload = pushPayload({
    id: 8, kind: 'reaction', event_id: 2, title: 'Lunch', deleted_event_id: null,
    reaction_name: 'Guest', reaction_emoji: '👍'
  }, 1);
  assert.deepEqual(payload, {
    title: 'Lago Nostre', body: 'Guest hat mit 👍 auf deine Nachricht in «Lunch» reagiert.',
    tag: 'reaction-8', url: '/?event=2&view=chat', badgeCount: 1
  });
});

test('push routes, persistent keys and event queue', { skip: !process.env.DATABASE_URL }, async () => {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const schema = `push_test_${Date.now()}`;
  let app;
  let pool;
  try {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path TO ${schema}`);
    await db.query(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
    await db.query(`INSERT INTO members (email,password,name,approved,calendar_token) VALUES
      ('host@test','x','Host',true,'host'),('guest@test','x','Guest',true,'guest'),('other@test','x','Other',true,'other')`);
    app = Fastify();
    const member = async req => {
      if (!req.headers['x-member']) throw Object.assign(new Error('Sign in'), { statusCode: 401 });
      return { id: Number(req.headers['x-member']) };
    };
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + schema });
    setupChat(app, pool, member,
      () => Object.assign(new Error('Not found'), { statusCode: 404 }),
      message => Object.assign(new Error(message), { statusCode: 400 }));
    const deliveries = [];
    const links = [];
    const deliver = await setupPush(app, pool, member, message => Object.assign(new Error(message), { statusCode: 400 }),
      async (device, payload) => {
        const { url, body, badgeCount } = JSON.parse(payload);
        links.push(url);
        deliveries.push([device.endpoint, body, badgeCount]);
      });
    assert.equal((await app.inject('/api/push')).statusCode, 401);
    const headers = { 'x-member': '2' };
    const config = (await app.inject({ url: '/api/push', headers })).json();
    assert.ok(config.publicKey);
    assert.equal((await app.inject({ method: 'POST', url: '/api/push', headers, payload: { endpoint: 'https://localhost' } })).statusCode, 400);
    assert.equal((await app.inject({ method: 'POST', url: '/api/push', headers, payload: subscription })).statusCode, 200);
    assert.deepEqual((await app.inject({ url: '/api/push', headers })).json().endpoints, [subscription.endpoint]);
    await app.inject({ method: 'DELETE', url: '/api/push', headers: { 'x-member': '3' }, payload: { endpoint: subscription.endpoint } });
    assert.equal((await db.query('SELECT * FROM push_subscriptions')).rowCount, 1);
    await app.inject({ method: 'DELETE', url: '/api/push', headers, payload: { endpoint: subscription.endpoint } });
    assert.equal((await db.query('SELECT * FROM push_subscriptions')).rowCount, 0);
    await db.query("INSERT INTO lago_groups (id,name) VALUES ('Lago Nostre','Lago Nostre'),('Lago Plus','Lago Plus') ON CONFLICT DO NOTHING");
    await db.query("INSERT INTO group_members VALUES ('Lago Nostre',2)");
    await db.query(`INSERT INTO events (host_id,title,starts_at,place,note,people,groups)
      VALUES (1,'Test',now(),'','',ARRAY[2],ARRAY['Lago Nostre'])`);
    await db.query("UPDATE events SET title='Updated'");
    await db.query('UPDATE events SET cancelled=true');
    const jobs = (await db.query('SELECT member_id,kind FROM push_jobs ORDER BY member_id,id')).rows;
    assert.deepEqual(jobs, [{ member_id: 1, kind: 'created' }, ...['invitation', 'updated', 'cancelled'].map(kind => ({ member_id: 2, kind }))]);
    for (const id of [1, 2, 3]) {
      const device = { ...subscription, endpoint: subscription.endpoint + id };
      await app.inject({ method: 'POST', url: '/api/push', headers: { 'x-member': String(id) }, payload: device });
    }
    await deliver();
    assert.deepEqual(deliveries.sort(), [
      [subscription.endpoint + 1, 'Termin veröffentlicht: Updated', 0],
      [subscription.endpoint + 2, 'Abgesagt: Updated', 0],
      [subscription.endpoint + 2, 'Neue Einladung: Updated', 0],
      [subscription.endpoint + 2, 'Termin aktualisiert: Updated', 0]
    ]);
    await db.query(`INSERT INTO events (host_id,title,starts_at,place,note,people,groups)
      VALUES (1,'Dinner',now()+interval '1 hour','','',ARRAY[2],ARRAY['Lago Nostre'])`);
    deliveries.length = 0;
    await deliver();
    assert.deepEqual(deliveries.sort(), [
      [subscription.endpoint + 1, 'Termin veröffentlicht: Dinner', 0],
      [subscription.endpoint + 2, 'Neue Einladung: Dinner', 1]
    ]);
    await db.query("INSERT INTO responses SELECT id,2,'Maybe' FROM events WHERE title='Dinner'");
    await db.query("UPDATE events SET title='Lunch' WHERE title='Dinner'");
    deliveries.length = 0;
    await deliver();
    assert.deepEqual(deliveries, [[subscription.endpoint + 2, 'Termin aktualisiert: Lunch', 0]]);
    async function sendChat(sender) {
      const { rows: [message] } = await db.query("INSERT INTO chat_messages(event_id,sender_id,client_id,body) VALUES (2,$1,gen_random_uuid(),'Hallo!') RETURNING id", [sender]);
      return message.id;
    }
    deliveries.length = 0;
    const guestMessage = await sendChat(2);
    const hostMessage = await sendChat(1);
    await deliver();
    assert.deepEqual(deliveries, [1, 2].map(id => [subscription.endpoint + id, 'Neue Chatnachricht: Lunch', 1]));
    assert.deepEqual(links.slice(-2), ['/?event=2&view=chat', '/?event=2&view=chat']);
    deliveries.length = 0;

    const react = (memberId, messageId, emoji) => app.inject({
      method: 'PUT', url: '/api/events/2/chat/' + messageId + '/reaction',
      headers: { 'x-member': String(memberId) }, payload: { emoji }
    });
    assert.equal((await react(3, hostMessage, '👍')).statusCode, 404);
    assert.equal((await react(1, hostMessage, '👍')).statusCode, 200); // own message
    assert.equal((await react(2, hostMessage, '👍')).statusCode, 200);
    assert.equal((await react(2, hostMessage, '👍')).statusCode, 200); // retry
    assert.equal((await react(1, guestMessage, '❤️')).statusCode, 200);
    const reactionJobs = async () => (await db.query(
      "SELECT member_id, reaction_member_id, reaction_emoji FROM push_jobs WHERE kind='reaction' ORDER BY id"
    )).rows;
    assert.deepEqual(await reactionJobs(), [
      { member_id: 1, reaction_member_id: 2, reaction_emoji: '👍' },
      { member_id: 2, reaction_member_id: 1, reaction_emoji: '❤️' }
    ]);
    await deliver();
    assert.deepEqual(deliveries, [
      [subscription.endpoint + 1, 'Guest hat mit 👍 auf deine Nachricht in «Lunch» reagiert.', 2],
      [subscription.endpoint + 2, 'Host hat mit ❤️ auf deine Nachricht in «Lunch» reagiert.', 2]
    ]);
    assert.deepEqual(links.slice(-2), ['/?event=2&view=chat', '/?event=2&view=chat']);
    deliveries.length = 0;
    assert.equal((await react(2, hostMessage, '😂')).statusCode, 200); // change
    assert.equal((await react(1, guestMessage, null)).statusCode, 200); // remove
    assert.deepEqual(await reactionJobs(), [
      { member_id: 1, reaction_member_id: 2, reaction_emoji: '😂' }
    ]);
    await deliver();
    assert.deepEqual(deliveries, [[subscription.endpoint + 1, 'Guest hat mit 😂 auf deine Nachricht in «Lunch» reagiert.', 2]]);
    deliveries.length = 0;
    assert.equal((await react(2, hostMessage, '😮')).statusCode, 200);
    assert.equal((await react(1, guestMessage, '🙏')).statusCode, 200); // re-add

    await sendChat(2);
    await sendChat(1);
    await db.query('UPDATE members SET push_updates=false WHERE id=1');
    await db.query("UPDATE events SET people='{}', groups='{}' WHERE id=2");
    await deliver();
    assert.deepEqual(deliveries, []);
    await db.query('UPDATE members SET admin=true,push_updates=true WHERE id IN (1,2)');
    await db.query("INSERT INTO members(email,password,name,calendar_token) VALUES ('new@test','x','New','new')");
    await deliver();
    assert.deepEqual(deliveries.sort(), [1, 2].map(id => [
      subscription.endpoint + id, 'Ein neues Mitglied hat sich registriert.', undefined
    ]));
    assert.deepEqual(links.slice(-2), ['/?view=members', '/?view=members']);
    deliveries.length = 0;
    await db.query("INSERT INTO members(email,password,name,calendar_token) VALUES ('second@test','x','Second','second')");
    await db.query('UPDATE members SET admin=false WHERE id=1');
    await db.query('UPDATE members SET push_updates=false WHERE id=2');
    await deliver();
    assert.deepEqual(deliveries, []);
    await db.query('UPDATE members SET approved=false WHERE id=3');
    await queueReleasePush(pool, 1);
    assert.equal((await db.query("SELECT 1 FROM push_jobs WHERE kind='release'")).rowCount, 0);
    await Promise.all([queueReleasePush(pool, 2), queueReleasePush(pool, 2)]);
    assert.deepEqual((await db.query("SELECT member_id,release_version FROM push_jobs WHERE kind='release'")).rows,
      [{ member_id: 1, release_version: 2 }]);
    await deliver();
    assert.deepEqual(deliveries, [[subscription.endpoint + 1, 'Eine neue Version ist da. Schau, was neu ist.', undefined]]);
    assert.equal(links.at(-1), '/');
    await queueReleasePush(pool, 1);
    await queueReleasePush(pool, 2);
    assert.equal((await db.query("SELECT 1 FROM push_jobs WHERE kind='release'")).rowCount, 0);
    const stored = (await db.query('SELECT public_key FROM push_config')).rows[0].public_key;
    assert.equal(stored, config.publicKey);
  } finally {
    if (app) await app.close();
    if (pool) await pool.end();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  }
});
