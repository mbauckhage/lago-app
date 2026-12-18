import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import pg from 'pg';
import { setupOnboarding } from '../server/onboarding.js';

test('onboarding requires approval and accepts only completion or the legacy tour request', async () => {
  const app = Fastify();
  const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
  const queries = [];
  const db = { query: async (_sql, values) => {
    queries.push(values);
    return { rows: [{ onboarding_stage: 'complete' }] };
  } };
  setupOnboarding(app, db, async req => {
    if (req.headers['x-pending']) throw error(403, 'Not approved');
    return { id: 1 };
  }, message => error(400, message));
  try {
    const update = (stage, headers = {}) => app.inject({ method: 'PUT', url: '/api/me/onboarding', headers, payload: { stage } });
    assert.equal((await update('tour', { 'x-pending': 'yes' })).statusCode, 403);
    assert.equal((await update('invalid')).statusCode, 400);
    assert.equal(queries.length, 0);
    assert.deepEqual((await update('complete')).json(), { onboarding_stage: 'complete' });
    assert.deepEqual((await update('tour')).json(), { onboarding_stage: 'complete' });
    assert.deepEqual(queries, [[1], [1]]);
  } finally {
    await app.close();
  }
});

test('onboarding migrates existing tour accounts and completion is account-scoped and idempotent', { skip: !process.env.DATABASE_URL }, async () => {
  const schema = 'onboarding_test_' + process.pid;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const app = Fastify();
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path=' + schema);
    const schemaSql = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
    await db.query(schemaSql);
    await db.query(`INSERT INTO members (email,password,name,approved,calendar_token)
      VALUES ('one','fixture','One',true,'one'),('two','fixture','Two',true,'two'),('pending','fixture','Pending',false,'pending'),
        ('legacy','fixture','Legacy',true,'legacy')`);
    await db.query("UPDATE members SET onboarding_stage='tour' WHERE email='legacy'");
    await db.query(schemaSql);
    const legacy = await db.query("SELECT onboarding_stage FROM members WHERE email='legacy'");
    assert.equal(legacy.rows[0].onboarding_stage, 'complete');
    const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
    setupOnboarding(app, db, async req => {
      const { rows: [user] } = await db.query('SELECT * FROM members WHERE id=$1', [Number(req.headers['x-member'])]);
      if (!user?.approved) throw error(403, 'Not approved');
      return user;
    }, message => error(400, message));
    const update = (id, stage) => app.inject({ method: 'PUT', url: '/api/me/onboarding', headers: { 'x-member': String(id) }, payload: { stage } });
    assert.equal((await update(3, 'tour')).statusCode, 403);
    assert.equal((await update(1, 'invalid')).statusCode, 400);
    assert.equal((await update(1, 'complete')).json().onboarding_stage, 'complete');
    assert.equal((await update(1, 'complete')).json().onboarding_stage, 'complete');
    assert.equal((await update(1, 'tour')).json().onboarding_stage, 'complete');
    assert.equal((await db.query('SELECT onboarding_stage FROM members WHERE id=2')).rows[0].onboarding_stage, 'profile');
  } finally {
    await app.close();
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
