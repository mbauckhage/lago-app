import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import pg from 'pg';
import { setupCarpools } from '../server/carpools.js';

test('concurrent joins cannot overbook and an RSVP change releases the whole car', { skip: !process.env.DATABASE_URL }, async () => {
  const connectionString = process.env.DATABASE_URL;
  const schema = 'carpool_test_' + process.pid;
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
        SELECT person,'fixture',person,true,person FROM unnest(ARRAY['Host','Driver','Guest A','Guest B','Co-host']) AS person;
      INSERT INTO events (host_id,title,starts_at,place,note,people,groups)
        VALUES (1,'Carpool fixture',now()+interval '1 day','','',ARRAY[2,3,4],'{}');
      INSERT INTO responses VALUES (1,2,'Going'),(1,3,'Going'),(1,4,'Going');
    `);
    const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
    setupCarpools(app, pool, req => ({ id: Number(req.headers['x-member']) }), {
      error, missing: () => error(404, 'Missing'), invalid: message => error(400, message),
      validId: id => Number.isInteger(id) && id > 0, clean: value => typeof value === 'string' ? value.trim() : ''
    });
    const change = (id, payload) => app.inject({
      method: 'PUT', url: '/api/events/1/carpool', headers: { 'x-member': String(id) }, payload
    });
    const ownOffer = { action: 'offer', meetingPoint: 'Anderer Ort', departure: '09:00', seats: 1 };
    assert.equal((await change(2, ownOffer)).statusCode, 409);
    assert.equal((await change(2, { action: 'offer', seats: 1 })).statusCode, 200);
    assert.equal((await change(2, { action: 'withdraw' })).statusCode, 200);
    assert.equal((await change(2, { action: 'set-departure', meetingPoint: 'Anderer Ort' })).statusCode, 403);
    assert.equal((await change(1, { action: 'set-departure', meetingPoint: 'Bahnhof' })).statusCode, 200);
    assert.equal((await change(2, { ...ownOffer, nickname: 'a'.repeat(36) })).statusCode, 400);
    assert.equal((await change(2, { ...ownOffer, nickname: ' Seeflitzer ' })).statusCode, 200);
    const joins = await Promise.all([3, 4].map(id => change(id, { action: 'join', driverId: 2 })));
    assert.deepEqual(joins.map(result => result.statusCode).sort(), [200, 409]);
    const overview = async () => (await db.query('SELECT event_carpool_overview(1) AS cars')).rows[0].cars;
    const [car] = await overview();
    assert.equal(car.departure, '09:00');
    assert.equal(car.nickname, 'Seeflitzer');
    assert.equal((await change(2, ownOffer)).statusCode, 200);
    assert.deepEqual(await overview(), [car]);
    assert.equal((await change(2, { ...ownOffer, nickname: 'Bergfloh' })).statusCode, 200);
    assert.deepEqual(await overview(), [{ ...car, nickname: 'Bergfloh' }]);
    assert.equal((await change(2, { ...ownOffer, nickname: '' })).statusCode, 200);
    assert.deepEqual(await overview(), [{ ...car, nickname: null }]);
    assert.equal(car.meetingPoint, 'Bahnhof');
    await db.query('INSERT INTO event_hosts VALUES (1,5)');
    assert.equal((await change(5, { action: 'set-departure', meetingPoint: 'Bahnhof Nord' })).statusCode, 200);
    const [updated] = await overview();
    assert.equal(updated.meetingPoint, 'Bahnhof Nord');
    assert.deepEqual(updated.passengers, car.passengers);
    assert.equal(car.passengers.length, 1);
    await db.query("UPDATE responses SET status='Maybe' WHERE event_id=1 AND member_id=2");
    assert.deepEqual(await overview(), []);
    assert.equal((await db.query('SELECT 1 FROM event_carpools')).rowCount, 0);
    assert.equal((await change(1, { action: 'offer', seats: 1 })).statusCode, 200);
    assert.equal((await change(5, { action: 'offer', seats: 1 })).statusCode, 200);
    assert.equal((await change(3, { action: 'request', driverId: 1, pickupPlace: 'Jona' })).statusCode, 200);
    assert.equal((await change(4, { action: 'request', driverId: null, pickupPlace: '' })).statusCode, 200);
    assert.equal((await change(5, { action: 'take', passengerId: 3 })).statusCode, 409);
    const takes = await Promise.all([3, 4].map(passengerId => change(1, {
      action: 'take', passengerId, pickupPlace: 'Bahnhof', pickupTime: '09:15'
    })));
    assert.deepEqual(takes.map(result => result.statusCode).sort(), [200, 409]);
    const planned = (await overview()).find(ride => ride.id === 1);
    assert.equal(planned.meetingPoint, null);
    assert.equal(planned.departure, null);
    const [passenger] = planned.passengers;
    assert.equal(passenger.pickupTime, '09:15');
    assert.equal((await change(1, { action: 'take', passengerId: passenger.id, pickupPlace: 'Jona' })).statusCode, 200);
    assert.equal((await change(1, { action: 'withdraw' })).statusCode, 200);
    const { rows } = await db.query('SELECT driver_id,pickup_place FROM event_carpool_requests WHERE member_id=$1', [passenger.id]);
    assert.deepEqual(rows, [{ driver_id: null, pickup_place: 'Jona' }]);
  } finally {
    await app.close();
    await pool.end();
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
