import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);

async function matchesPassword(password, record) {
  const [salt, expected] = record.split(':');
  if (!salt || !/^[a-f0-9]{128}$/.test(expected)) return false;
  return timingSafeEqual(await derive(password, salt, 64), Buffer.from(expected, 'hex'));
}

export function setupAccountDeletion(app, db, { member, error, clearSession }) {
  app.delete('/api/me', async (req, reply) => {
    const user = await member(req, 'signed-in');
    const { accountId, password } = req.body ?? {};
    if (accountId !== user.id) throw error(400, 'Dieses Konto stimmt nicht mit deiner Anmeldung überein.');
    if (user.owner) throw error(403, 'Das Inhaberkonto kann nicht gelöscht werden.');
    if (typeof password !== 'string' || !password.length || password.length > 128) {
      throw error(400, 'Gib dein aktuelles Passwort ein.');
    }
    if (!await matchesPassword(password, user.password)) throw error(400, 'Das Passwort ist falsch.');

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Use the same lock as administrative writes. Recheck identity and password
      // after locking the member, in case another session changed either.
      await client.query('SELECT pg_advisory_xact_lock(34801, 1)');
      await client.query('SELECT id FROM members WHERE id=$1 FOR UPDATE', [user.id]);
      const current = await member(req, 'signed-in', client);
      if (current.id !== user.id || current.password !== user.password) throw error(401, 'Melde dich erneut an.');
      if (current.owner) throw error(403, 'Das Inhaberkonto kann nicht gelöscht werden.');

      // Keep shared events; only an event without any remaining host is removed.
      await client.query(`SELECT e.id FROM events e
        WHERE e.host_id=$1 OR EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id=e.id AND h.member_id=$1)
        ORDER BY e.id FOR UPDATE OF e`, [user.id]);
      await client.query(`DELETE FROM events e WHERE e.host_id=$1 AND NOT EXISTS (
        SELECT 1 FROM event_hosts h WHERE h.event_id=e.id AND h.member_id<>$1)`, [user.id]);
      await client.query(`UPDATE events e SET host_id=(SELECT min(h.member_id) FROM event_hosts h
        WHERE h.event_id=e.id AND h.member_id<>$1), updated_at=clock_timestamp()
        WHERE e.host_id=$1`, [user.id]);

      // These arrays and the chat sender FK are not covered by the member cascade.
      await client.query('UPDATE events SET people=array_remove(people,$1),updated_at=clock_timestamp() WHERE $1=ANY(people)', [user.id]);
      await client.query(`UPDATE event_attendance SET host_ids=array_remove(host_ids,$1),
        guest_ids=array_remove(guest_ids,$1),revision=revision+1 WHERE $1=ANY(host_ids) OR $1=ANY(guest_ids)`, [user.id]);
      await client.query('DELETE FROM chat_messages WHERE sender_id=$1', [user.id]);

      // The member cascade removes sessions, calendar/reset identity, homes, points,
      // memberships, RSVPs, rides, reactions, subscriptions and queued pushes.
      await client.query('DELETE FROM members WHERE id=$1', [user.id]);
      await client.query("SELECT pg_notify('lago_changes', 'refresh-all')");
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return reply.header('Set-Cookie', clearSession()).code(204).send();
  });
}
