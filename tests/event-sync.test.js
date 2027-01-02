import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import pg from 'pg';

test('live invitations, group permissions and access removal across sessions', {
  skip: !process.env.DATABASE_URL, timeout: 15000
}, async () => {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const schema = 'sync_test_' + randomBytes(8).toString('hex');
  const streams = new AbortController();
  let server;
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema);
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.set('options', '-c search_path=' + schema);
    server = spawn(process.execPath, ['server/index.js'], { env: {
      ...process.env, DATABASE_URL: url.href, HOST: '127.0.0.1', PORT: '0',
      LAGO_ADMIN_EMAIL: '', LAGO_ADMIN_PASSWORD: '', LAGO_DEV_SEED: 'false', LAGO_CREW_ENABLED: 'true'
    }, stdio: ['ignore', 'pipe', 'inherit'] });
    let origin;
    for await (const line of createInterface({ input: server.stdout })) {
      const match = line.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { origin = match[1]; break; }
    }
    assert.ok(origin);
    const cookies = [];
    for (const name of ['host', 'group', 'both', 'outside']) {
      const { rows: [user] } = await db.query('INSERT INTO members(email,name,password,calendar_token,approved) VALUES ($1,$1,$1,$1,true) RETURNING id', [name]);
      const token = randomBytes(32).toString('hex');
      await db.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '1 hour')", [createHash('sha256').update(token).digest('hex'), user.id]);
      cookies.push('lago_session=' + token);
    }
    await db.query("INSERT INTO lago_groups (id,name) VALUES ('Lago Nostre','Lago Nostre'),('Lago Plus','Lago Plus') ON CONFLICT DO NOTHING");
    await db.query("INSERT INTO group_members VALUES ('Lago Nostre',1),('Lago Nostre',2),('Lago Nostre',3),('Lago Plus',4)");
    const api = (index, path, method = 'GET', body) => fetch(origin + '/api' + path, {
      method, headers: { cookie: cookies[index], ...(body && { 'Content-Type': 'application/json' }) }, body: JSON.stringify(body)
    });
    const visitCalendar = async index => (await api(index, '/me/calendar/prompt', 'PUT')).json();
    const visits = await Promise.all([visitCalendar(0), visitCalendar(0)]);
    assert.equal(visits.filter(visit => visit.showPrompt).length, 1);
    assert.deepEqual(await visitCalendar(0), { showPrompt: false });
    assert.deepEqual(await visitCalendar(1), { showPrompt: true });
    const follow = async index => {
      const response = await fetch(origin + '/api/events/live', { headers: { cookie: cookies[index] }, signal: streams.signal });
      const reader = response.body.getReader();
      await reader.read(); // initial snapshot signal
      return async () => assert.match(new TextDecoder().decode((await reader.read()).value), /data: refresh/);
    };
    const [host, guest, both] = await Promise.all([0, 1, 2].map(follow));
    assert.deepEqual(await (await api(0, '/me/groups')).json(), ['Lago Nostre']);
    const event = { title: 'Dinner', date: '2027-01-01', time: '18:00', endDate: '2027-01-02', endTime: '00:30', people: [3], groups: ['Lago Nostre'] };
    assert.equal((await api(0, '/events', 'POST', { ...event, groups: ['Lago Plus'] })).status, 400);
    assert.equal((await api(0, '/events', 'POST', { ...event, endDate: event.date })).status, 400);
    assert.equal((await api(0, '/events', 'POST', event)).status, 201);
    await Promise.all([host(), guest(), both()]);
    for (const index of [0, 1, 2, 3]) {
      const rows = await (await api(index, '/events')).json();
      if (rows.length) {
        assert.equal(rows[0].endDate, event.endDate);
        assert.equal(rows[0].endTime, event.endTime);
      }
      assert.deepEqual(rows.map(row => row.title), index === 3 ? [] : ['Dinner']);
    }
    const eventSeen = async index => (await (await api(index, '/events')).json())[0].unseen;
    assert.equal(await eventSeen(0), false);
    assert.equal(await eventSeen(1), true);
    assert.equal(await eventSeen(2), true);
    assert.equal((await api(3, '/events/1/seen', 'PUT')).status, 404);
    assert.equal((await api(1, '/events/1/seen', 'PUT')).status, 200);
    await guest();
    assert.equal(await eventSeen(1), false);
    assert.equal(await eventSeen(2), true);
    assert.equal((await api(1, '/events/1/seen', 'PUT')).status, 200);
    const chat = '/events/1/chat';
    const message = { client_id: '77346d2b-32fd-4927-9ff1-83cf5239658c', body: 'Bis später! https://example.com/plan?a=1&b=2#treffpunkt\nwww.example.org.' };
    const feed = async index => (await (await api(index, '/events')).json())[0];
    assert.deepEqual(await (await api(1, chat)).json(), { messages: [], more: false, reactionIds: [] });
    assert.equal((await api(3, chat, 'POST', message)).status, 404);
    const sent = await (await api(0, chat, 'POST', message)).json();
    await Promise.all([host(), guest(), both()]);
    assert.deepEqual(await (await api(0, chat, 'POST', message)).json(), sent);
    assert.equal((await feed(0)).unread, 0);
    assert.equal((await feed(1)).unread, 1);
    assert.equal((await (await api(1, chat)).json()).messages[0].body, message.body);
    assert.equal((await api(1, chat + '/read', 'PUT', sent)).status, 200);
    await guest();
    assert.equal((await feed(1)).unread, 0);
    assert.equal((await feed(2)).unread, 1);
    const reaction = chat + '/' + sent.id + '/reaction';
    assert.equal((await api(3, reaction, 'PUT', { emoji: '👍' })).status, 404);
    assert.equal((await api(1, reaction, 'PUT', { emoji: 'invalid' })).status, 400);
    assert.equal((await api(1, reaction, 'PUT', { emoji: '👍' })).status, 200);
    await Promise.all([host(), guest(), both()]);
    const reactions = async (index, query = '') => (await (await api(index, chat + query)).json()).messages[0].reactions;
    const groupMember = { id: 2, name: 'group' };
    const bothMember = { id: 3, name: 'both' };
    const thumbs = { emoji: '👍', count: 1, mine: false, members: [groupMember] };
    assert.deepEqual(await reactions(0), [thumbs]);
    assert.equal((await feed(0)).unread_reactions, 1);
    assert.equal((await feed(1)).unread_reactions, 0);
    assert.equal((await feed(0)).latest_reaction.sender, 'group');
    assert.equal((await feed(0)).latest_reaction.emoji, '👍');
    const firstActivity = (await (await api(0, chat)).json()).reactionIds;
    assert.equal(firstActivity.length, 1);
    assert.deepEqual((await (await api(1, chat)).json()).reactionIds, []);
    const readReactions = (index, ids) => api(index, chat + '/reactions/read', 'PUT', { ids });
    assert.equal((await readReactions(3, firstActivity)).status, 404);
    assert.equal((await readReactions(1, firstActivity)).status, 200);
    assert.equal((await feed(0)).unread_reactions, 1);
    assert.equal((await readReactions(0, firstActivity)).status, 200);
    await host();
    assert.equal((await feed(0)).unread_reactions, 0);
    assert.equal((await feed(0)).latest_reaction.emoji, '👍');
    assert.deepEqual(await reactions(1, '?from=' + sent.id), [{ ...thumbs, mine: true }]);
    assert.equal((await api(2, reaction, 'PUT', { emoji: '👍' })).status, 200);
    await Promise.all([host(), guest(), both()]);
    assert.deepEqual(await reactions(0), [{ ...thumbs, count: 2, members: [bothMember, groupMember] }]);
    assert.equal((await api(1, reaction, 'PUT', { emoji: '👋🏽' })).status, 200);
    await Promise.all([host(), guest(), both()]);
    assert.equal((await feed(0)).unread_reactions, 2);
    assert.equal((await feed(0)).latest_reaction.emoji, '👋🏽');
    const currentIds = (await (await api(0, chat)).json()).reactionIds;
    assert.equal(currentIds.length, 2);
    assert.ok(!currentIds.includes(firstActivity[0]));
    assert.equal((await readReactions(0, firstActivity)).status, 200);
    assert.equal((await feed(0)).unread_reactions, 2);
    const groups = await reactions(0);
    assert.deepEqual(groups.find(group => group.emoji === '👋🏽'), {
      emoji: '👋🏽', count: 1, mine: false, members: [groupMember]
    });
    assert.deepEqual(groups.find(group => group.emoji === '👍'), { ...thumbs, members: [bothMember] });
    assert.equal((await api(3, chat)).status, 404);
    assert.equal((await api(1, reaction, 'PUT', { emoji: null })).status, 200);
    await Promise.all([host(), guest(), both()]);
    assert.deepEqual(await reactions(1), [{ ...thumbs, members: [bothMember] }]);
    assert.equal((await api(2, reaction, 'PUT', { emoji: null })).status, 200);
    await Promise.all([host(), guest(), both()]);
    assert.deepEqual(await reactions(1), []);
    assert.equal((await feed(0)).unread_reactions, 0);
    assert.equal((await feed(0)).latest_reaction, null);
    assert.equal((await feed(0)).unread, 0);
    assert.equal((await feed(1)).unread, 0);
    const reply = { client_id: 'fed17095-223d-4500-a518-14feca1fdfef', body: 'https://example.com/antwort?next=%2Fchat#start', reply_to_id: sent.id };
    assert.equal((await api(1, chat, 'POST', { ...reply, reply_to_id: 999 })).status, 404);
    const replied = await (await api(1, chat, 'POST', reply)).json();
    await Promise.all([host(), guest(), both()]);
    assert.deepEqual(await (await api(1, chat, 'POST', reply)).json(), replied);
    const history = (await (await api(0, chat)).json()).messages;
    assert.equal(history[1].body, reply.body);
    assert.deepEqual(history[1].reply_to, { id: sent.id, name: 'host', body: message.body });

    assert.equal((await api(1, '/events/1/rsvp', 'PUT', { status: 'Going' })).status, 200);
    await Promise.all([host(), guest(), both()]);
    await db.query("DELETE FROM group_members WHERE member_id=1");
    await Promise.all([host(), guest(), both()]);
    assert.equal((await api(0, '/events/1', 'PATCH', { ...event, endTime: '01:00', groups: [], people: [] })).status, 200);
    await Promise.all([host(), guest(), both()]);
    const [edited] = await (await api(0, '/events')).json();
    assert.deepEqual(edited.groups, ['Lago Nostre']);
    assert.equal(edited.endTime, '01:00');
    await db.query("DELETE FROM group_members WHERE member_id=2");
    await Promise.all([host(), guest(), both()]);
    assert.deepEqual(await (await api(1, '/events')).json(), []);
    assert.equal((await api(1, chat)).status, 404);
    assert.equal((await api(1, chat, 'POST', message)).status, 404);
    assert.equal((await api(1, chat + '/read', 'PUT', sent)).status, 404);

    await db.query('UPDATE members SET owner=true,admin=true WHERE id=1');
    assert.equal((await api(1, '/admin/groups')).status, 403);
    assert.equal((await api(0, '/admin/members/2', 'PATCH', { admin: true })).status, 200);
    assert.equal((await api(1, '/admin/members/1', 'PATCH', { admin: false })).status, 403);
    const created = await api(1, '/admin/groups', 'POST', { name: 'Weekend' });
    assert.equal(created.status, 201);
    const group = await created.json();
    const groupPath = '/admin/groups/' + group.id;
    for (const [index, id] of [[0, 1], [1, 2]]) {
      assert.equal((await api(index, '/admin/members/' + id, 'PATCH', { group: { id: group.id, selected: true } })).status, 200);
    }
    assert.equal((await api(0, '/events', 'POST', { ...event, people: [], groups: [group.id] })).status, 201);
    assert.equal((await api(1, groupPath, 'PATCH', { name: 'Weekend Crew' })).status, 200);
    assert.deepEqual(await (await api(1, '/me/groups?details=1')).json(), [{ id: group.id, name: 'Weekend Crew' }]);
    assert.equal((await feed(1)).title, 'Dinner');
    assert.equal((await api(1, groupPath, 'DELETE')).status, 200);
    assert.equal(await feed(1), undefined);
    assert.deepEqual((await feed(0)).groups, []);
    assert.equal((await api(0, '/events/2', 'PATCH', { ...event, people: [], groups: [] })).status, 200);
    assert.equal((await api(0, '/admin/members/2', 'PATCH', { admin: false })).status, 200);
    assert.equal((await api(1, '/admin/members')).status, 403);
    await Promise.all([
      api(0, '/me', 'PATCH', { name: 'Updated Name' }),
      api(0, '/me', 'PATCH', { email_updates: false }),
      api(0, '/me', 'PATCH', { push_updates: false })
    ].map(async request => assert.equal((await request).status, 200)));
    const profile = await (await api(0, '/me')).json();
    assert.equal(profile.name, 'Updated Name');
    assert.equal(profile.email_updates, false);
    assert.equal(profile.push_updates, false);

    await db.query("INSERT INTO group_members VALUES ('Lago Nostre',1),('Lago Nostre',2) ON CONFLICT DO NOTHING");
    await db.query('UPDATE members SET admin=true WHERE id=2');
    assert.equal((await api(0, '/events', 'POST', { ...event, people: [2, 3], groups: [] })).status, 201);
    const review = '/events/3/crew-scoring';
    assert.equal((await api(1, '/events/3/rsvp', 'PUT', { status: 'Going' })).status, 200);
    assert.equal((await api(2, '/events/3/rsvp', 'PUT', { status: 'Maybe' })).status, 200);
    assert.equal((await api(0, review)).status, 409);
    assert.equal((await feed(1)).race_award, null);

    await db.query("UPDATE events SET starts_at=now()-interval '2 minutes',ends_at=now()-interval '1 second' WHERE id=3");
    assert.equal((await feed(1)).finished, true);
    assert.equal((await feed(1)).race_award, 5);
    assert.equal((await feed(2)).race_award, null);
    assert.equal((await api(1, '/events/3/rsvp', 'PUT', { status: 'Declined' })).status, 404);
    assert.equal((await api(1, review)).status, 404);
    const { revision, people } = await (await api(0, review)).json();
    assert.deepEqual(people.filter(person => person.outcome).map(person => [person.id, person.outcome]), [[2, 'attended']]);
    assert.equal((await api(1, review, 'PUT', { revision, results: [] })).status, 404);
    const confirmed = await api(0, review, 'PUT', { revision, results: [{ id: 2, outcome: 'attended', drove: false }] });
    assert.equal(confirmed.status, 200);
    const { revision: confirmedRevision } = await confirmed.json();
    assert.deepEqual((await feed(0)).attendance.guestIds, [2]);
    const profilePoints = async id => (await api(0, '/members/' + id + '/points')).json();
    assert.equal((await profilePoints(2)).attendance, 1);
    assert.equal((await profilePoints(1)).hosting, 1);

    assert.equal((await api(0, review, 'PUT', { revision: confirmedRevision, results: [] })).status, 200);
    assert.equal((await feed(1)).race_award, null);
    assert.equal((await profilePoints(2)).attendance, 0);
    assert.ok((await (await api(0, review)).json()).people.every(person => !person.outcome));

  } finally {
    streams.abort();
    if (server && server.exitCode === null && !server.signalCode) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
    await db.query('DROP SCHEMA ' + schema + ' CASCADE');
    await db.end();
  }
});
