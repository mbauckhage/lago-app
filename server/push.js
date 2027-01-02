import * as webpush from 'web-push';

export function validSubscription(value) {
  try {
    const url = new URL(value.endpoint);
    const hosts = ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'notify.windows.com'];
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host)) &&
      value.endpoint.length < 4096 && /^[\w-]{87}$/.test(value.keys?.p256dh) && /^[\w-]{22}$/.test(value.keys?.auth);
  } catch { return false; }
}

export async function queueReleasePush(db, version) {
  await db.query(`WITH release AS (
    UPDATE push_release_state SET version=$1 WHERE version<$1 RETURNING version
  )
  INSERT INTO push_jobs (member_id,kind,release_version)
    SELECT m.id,'release',r.version FROM release r CROSS JOIN members m
    WHERE m.approved AND m.push_updates AND EXISTS (
      SELECT 1 FROM push_subscriptions s WHERE s.member_id=m.id
    )`, [version]);
}

export function pushPayload(job, badgeCount) {
  const title = 'Lago Nostre';
  if (job.kind === 'release') return {
    title, body: 'Eine neue Version ist da. Schau, was neu ist.',
    tag: `release-${job.release_version}`, url: '/'
  };
  if (job.kind === 'registration') return {
    title, body: 'Ein neues Mitglied hat sich registriert.',
    tag: `registration-${job.registration_id}`, url: '/?view=members'
  };
  const eventDeleted = job.deleted_event_id !== null;
  const eventId = job.deleted_event_id ?? job.event_id;
  const labels = { created: 'Termin veröffentlicht', cancelled: 'Abgesagt', updated: 'Termin aktualisiert', invitation: 'Neue Einladung', chat: 'Neue Chatnachricht' };
  const isReaction = job.kind === 'reaction';
  const isChat = job.kind === 'chat' || isReaction;
  const eventTitle = job.deleted_event_title ?? job.title;
  return {
    title,
    body: isReaction ? `${job.reaction_name} hat mit ${job.reaction_emoji} auf deine Nachricht in «${eventTitle}» reagiert.`
      : `${labels[job.kind]}: ${eventTitle}`,
    badgeCount, tag: isChat ? `${job.kind}-${job.id}` : `event-${eventId}`,
    url: job.crew_id ? '/?view=chat&crew=' + encodeURIComponent(job.crew_id) : eventDeleted ? '/' : `/?event=${eventId}${isChat ? '&view=chat' : ''}`
  };
}

export async function setupPush(app, db, member, invalid, sendNotification = webpush.sendNotification, crewEnabled = false) {
  const keys = webpush.generateVAPIDKeys();
  await db.query('INSERT INTO push_config (public_key,private_key) VALUES ($1,$2) ON CONFLICT DO NOTHING', [keys.publicKey, keys.privateKey]);
  const { rows: [config] } = await db.query('SELECT * FROM push_config');
  webpush.setVapidDetails(process.env.WEB_PUSH_SUBJECT || 'mailto:admin@lagonostre.ch', config.public_key, config.private_key);
  app.get('/api/push', async req => {
    const user = await member(req);
    const { rows } = await db.query('SELECT endpoint FROM push_subscriptions WHERE member_id=$1', [user.id]);
    return { publicKey: config.public_key, endpoints: rows.map(row => row.endpoint) };
  });
  app.post('/api/push', async req => {
    const user = await member(req);
    if (!validSubscription(req.body)) throw invalid('Dieses Gerät konnte nicht für Push registriert werden.');
    const { endpoint, keys } = req.body;
    await db.query(`INSERT INTO push_subscriptions VALUES ($1,$2,$3)
      ON CONFLICT (endpoint) DO UPDATE SET member_id=excluded.member_id,subscription=excluded.subscription`,
    [endpoint, user.id, JSON.stringify({ endpoint, keys })]);
    return { saved: true };
  });
  app.delete('/api/push', async req => {
    const user = await member(req, 'signed-in');
    await db.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND member_id=$2', [req.body?.endpoint, user.id]);
    return { saved: true };
  });
  let running = false;
  let pending = false;
  let closed = false;
  const deliver = async () => {
    if (closed) return;
    if (running) { pending = true; return; }
    pending = false;
    running = true;
    const client = await db.connect().catch(err => { app.log.error(err); running = false; });
    if (!client) return;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(`SELECT j.*,coalesce(c.name,e.title) AS title,reactor.name AS reaction_name
        FROM push_jobs j LEFT JOIN events e ON e.id=j.event_id
        LEFT JOIN lago_groups c ON c.id=j.crew_id
        LEFT JOIN members reactor ON reactor.id=j.reaction_member_id
        WHERE available_at<=now() ORDER BY j.id LIMIT 20 FOR UPDATE OF j SKIP LOCKED`);
      for (const job of rows) {
        const eventDeleted = job.deleted_event_id !== null;
        const { rows: subscriptions } = await client.query(`SELECT s.*, (
          WITH accessible AS (
            SELECT event_id FROM event_guests WHERE member_id=$1
            UNION SELECT event_id FROM event_hosts WHERE member_id=$1
          )
          SELECT (
            (SELECT count(*) FROM event_guests g JOIN events e ON e.id=g.event_id
              WHERE g.member_id=$1 AND NOT e.cancelled AND coalesce(e.ends_at,e.starts_at)>now() AND NOT EXISTS
                (SELECT 1 FROM responses r WHERE r.event_id=g.event_id AND r.member_id=g.member_id))
            + (SELECT count(*) FROM chat_messages cm JOIN accessible a ON a.event_id=cm.event_id
              LEFT JOIN chat_reads cr ON cr.event_id=cm.event_id AND cr.member_id=$1
              WHERE cm.sender_id<>$1 AND cm.id>coalesce(cr.last_id,0))
            + (SELECT count(*) FROM chat_reactions r JOIN chat_messages cm ON cm.id=r.message_id
              JOIN accessible a ON a.event_id=cm.event_id
              WHERE cm.sender_id=$1 AND r.member_id<>$1 AND r.unseen)
            + (SELECT count(*) FROM chat_messages cm JOIN group_members gm ON gm.group_name=cm.crew_id
              WHERE $5::boolean AND gm.member_id=$1 AND cm.sender_id<>$1 AND cm.id>gm.chat_last_id
                AND cm.sent_at>=gm.chat_joined_at)
            + (SELECT count(*) FROM chat_reactions r JOIN chat_messages cm ON cm.id=r.message_id
              JOIN group_members gm ON gm.group_name=cm.crew_id
              WHERE $5::boolean AND gm.member_id=$1 AND cm.sender_id=$1 AND r.member_id<>$1
                AND r.unseen AND r.reacted_at>=gm.chat_joined_at)
          )::integer
        ) AS badge_count FROM push_subscriptions s JOIN members m ON m.id=s.member_id
          WHERE m.id=$1 AND m.approved AND m.push_updates AND (
            ($5::boolean AND EXISTS (SELECT 1 FROM group_members gm
              WHERE gm.group_name=$6 AND gm.member_id=m.id AND NOT gm.chat_muted)) OR
            $3='release' OR ($3='registration' AND m.admin) OR $4::boolean OR
            ($3 IN ('created','chat','reaction') AND EXISTS (SELECT 1 FROM event_hosts WHERE event_id=$2 AND member_id=m.id)) OR
            EXISTS (SELECT 1 FROM event_guests WHERE event_id=$2 AND member_id=m.id)
          )`, [job.member_id, job.event_id, job.kind, eventDeleted, crewEnabled, job.crew_id]);
        let retry = false;
        for (const item of subscriptions) {
          try {
            await sendNotification(item.subscription, JSON.stringify(pushPayload(job, item.badge_count)), { TTL: 86400, timeout: 10000 });
          } catch (err) {
            if ([404, 410].includes(err.statusCode)) await client.query('DELETE FROM push_subscriptions WHERE endpoint=$1', [item.endpoint]);
            else { retry = true; app.log.warn({ statusCode: err.statusCode }, 'Push delivery failed'); }
          }
        }
        if (retry && job.attempts < 4) await client.query("UPDATE push_jobs SET attempts=attempts+1,available_at=now()+interval '1 minute' * power(2,attempts) WHERE id=$1", [job.id]);
        else await client.query('DELETE FROM push_jobs WHERE id=$1', [job.id]);
      }
      await client.query('COMMIT');
      if (rows.length === 20) pending = true;
    } catch (err) { await client.query('ROLLBACK'); app.log.error(err); }
    finally {
      client.release();
      running = false;
      if (pending) setImmediate(deliver);
    }
  };
  const timer = setInterval(deliver, 5000);
  timer.unref();
  app.addHook('onClose', async () => { closed = true; clearInterval(timer); });
  return deliver;
}
