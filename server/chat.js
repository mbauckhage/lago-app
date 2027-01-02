import emojiData from 'emojibase-data/en/compact.json' with { type: 'json' };

const supportedReactions = new Set(emojiData.flatMap(emoji => [
  emoji.unicode, ...(emoji.skins ?? []).map(skin => skin.unicode)
]));

export function setupChat(app, db, member, missing, invalid, crewEnabled = false) {
  const deps = { app, db, member, missing, invalid };
  registerConversation(deps, false);
  if (!crewEnabled) return;
  registerConversation(deps, true);

  app.get('/api/crew-chats', async req => {
    const user = await member(req);
    const { rows } = await db.query(`
      SELECT g.id, g.name AS title, gm.chat_muted AS muted, true AS crew,
        CASE WHEN coalesce(g.photo,'')<>'' THEN g.xmin::text END AS cover_version,
        (SELECT count(*)::int FROM group_members peers JOIN members a ON a.id=peers.member_id
          WHERE peers.group_name=g.id AND a.approved) AS member_count,
        (SELECT count(*)::int FROM chat_messages m WHERE m.crew_id=g.id AND m.sender_id<>$1
          AND m.id>gm.chat_last_id AND m.sent_at>=gm.chat_joined_at) AS unread,
        (SELECT count(*)::int FROM chat_reactions r JOIN chat_messages m ON m.id=r.message_id
          WHERE m.crew_id=g.id AND m.sender_id=$1 AND r.member_id<>$1 AND r.unseen
            AND r.reacted_at>=gm.chat_joined_at) AS unread_reactions,
        (SELECT json_build_object('emoji',r.emoji,'sender',a.name,'sender_id',a.id,'reacted_at',r.reacted_at)
          FROM chat_reactions r JOIN chat_messages m ON m.id=r.message_id JOIN members a ON a.id=r.member_id
          WHERE m.crew_id=g.id AND m.sender_id=$1 AND r.member_id<>$1 AND r.reacted_at>=gm.chat_joined_at
          ORDER BY r.reacted_at DESC,r.activity_id DESC LIMIT 1) AS latest_reaction,
        (SELECT json_build_object('id',m.id,'sent_at',m.sent_at,'sender_id',a.id,'sender',a.name,'body',left(m.body,160))
          FROM chat_messages m JOIN members a ON a.id=m.sender_id WHERE m.crew_id=g.id
          ORDER BY m.id DESC LIMIT 1) AS latest_message
      FROM group_members gm JOIN lago_groups g ON g.id=gm.group_name
      WHERE gm.member_id=$1 ORDER BY g.name,g.id`, [user.id]);
    return rows;
  });

  app.get('/api/crews/:id/chat/cover', async (req, reply) => {
    const user = await member(req);
    const { rows: [group] } = await db.query(`SELECT g.photo FROM lago_groups g
      JOIN group_members gm ON gm.group_name=g.id WHERE g.id=$1 AND gm.member_id=$2`, [req.params.id, user.id]);
    const photo = group?.photo?.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
    if (!photo) throw missing();
    return reply.header('Cache-Control', 'private, max-age=300').type(photo[1]).send(Buffer.from(photo[2], 'base64'));
  });
}

// Only the route registration selects the SQL identifiers. IDs always remain bound parameters.
function registerConversation({ app, db, member, missing, invalid }, crew) {
  const path = crew ? '/api/crews/:id/chat' : '/api/events/:id/chat';
  const column = crew ? 'crew_id' : 'event_id';
  const accessible = crew ? `SELECT g.id,gm.chat_joined_at FROM lago_groups g JOIN group_members gm ON gm.group_name=g.id
    WHERE g.id=$1 AND gm.member_id=$2` : `SELECT e.id FROM events e WHERE e.id=$1 AND
    (EXISTS (SELECT 1 FROM event_hosts WHERE event_id=e.id AND member_id=$2) OR EXISTS (SELECT 1 FROM event_guests WHERE event_id=e.id AND member_id=$2))`;
  const validId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;
  async function keys(req) {
    const user = await member(req);
    if (crew) return [req.params.id, user.id];
    const id = Number(req.params.id);
    if (!validId(id)) throw missing();
    return [id, user.id];
  }

  app.get(path, async req => {
    const params = await keys(req);
    const before = req.query.before === undefined ? null : Number(req.query.before);
    const from = req.query.from === undefined ? null : Number(req.query.from);
    if ((before !== null && !validId(before)) || (from !== null && !validId(from)) ||
        (before !== null && from !== null)) throw invalid('Ungültige Nachricht.');
    const { rows } = await db.query(`
      SELECT ARRAY(SELECT row_to_json(history) FROM (
        SELECT m.id, m.body, m.sent_at, m.sender_id, a.name,
          CASE WHEN original.id IS NOT NULL THEN json_build_object(
            'id', original.id, 'name', author.name, 'body', left(original.body, 160)
          ) END AS reply_to,
          ARRAY(SELECT json_build_object('emoji', r.emoji, 'count', count(*)::int,
            'mine', bool_or(r.member_id=$2),
            'members', json_agg(json_build_object('id', reactor.id, 'name', reactor.name)
              ORDER BY lower(reactor.name), reactor.id))
            FROM chat_reactions r JOIN members reactor ON reactor.id=r.member_id
            WHERE r.message_id=m.id GROUP BY r.emoji ORDER BY r.emoji) AS reactions
        FROM chat_messages m JOIN members a ON a.id=m.sender_id
        LEFT JOIN chat_messages original ON original.id=m.reply_to_id AND original.${column}=m.${column}
        LEFT JOIN members author ON author.id=original.sender_id
        WHERE m.${column}=allowed.id AND ($3::int IS NULL OR m.id<$3) AND ($4::int IS NULL OR m.id>=$4)
        ORDER BY m.id DESC LIMIT (CASE WHEN $4::int IS NULL THEN 51 END)
      ) history) AS messages,
      ARRAY(SELECT r.activity_id FROM chat_reactions r JOIN chat_messages m ON m.id=r.message_id
        WHERE m.${column}=allowed.id AND m.sender_id=$2 AND r.member_id<>$2 AND r.unseen
          ${crew ? 'AND r.reacted_at>=allowed.chat_joined_at' : ''}
        ORDER BY r.reacted_at, r.activity_id LIMIT 500) AS "reactionIds"
      FROM (${accessible}) allowed`, [...params, before, from]);
    if (!rows.length) throw missing();
    const { messages, reactionIds } = rows[0];
    return from === null
      ? { messages: messages.slice(0, 50).reverse(), more: messages.length > 50, reactionIds }
      : { messages: messages.reverse(), reactionIds };
  });

  app.post(path, async req => {
    const params = await keys(req);
    const body = typeof req.body?.body === 'string' && req.body.body.trim();
    const key = req.body?.client_id;
    const replyTo = req.body?.reply_to_id ?? null;
    if ((replyTo !== null && !validId(replyTo)) || !body || body.length > 4000 || typeof key !== 'string' ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)) throw invalid('Ungültige Nachricht.');
    // Serialize sends per conversation so read cursors follow commit order.
    const result = await db.query(`WITH allowed AS (${accessible} FOR UPDATE)
      INSERT INTO chat_messages(${column},sender_id,body,client_id,reply_to_id)
      SELECT id,$2,$3,$4,$5 FROM allowed
      WHERE $5::int IS NULL OR EXISTS(SELECT FROM chat_messages WHERE ${column}=allowed.id AND id=$5)
      ON CONFLICT(${column},sender_id,client_id)
      DO UPDATE SET client_id=excluded.client_id RETURNING id`, [...params, body, key, replyTo]);
    if (!result.rowCount) throw missing();
    return result.rows[0];
  });

  app.put(path + '/:messageId/reaction', async req => {
    const params = await keys(req);
    const id = Number(req.params.messageId);
    const emoji = req.body?.emoji;
    if (!validId(id) || (emoji !== null && (typeof emoji !== 'string' || !supportedReactions.has(emoji)))) {
      throw invalid('Ungültige Reaktion.');
    }
    const { rows: [result] } = await db.query(`WITH allowed AS (${accessible}), target AS (
      SELECT m.id, m.sender_id FROM allowed JOIN chat_messages m ON m.${column}=allowed.id AND m.id=$3
    ), saved AS (
      INSERT INTO chat_reactions(message_id,member_id,emoji,activity_id,reacted_at,unseen)
      SELECT id,$2,$4,gen_random_uuid(),clock_timestamp(),sender_id<>$2 FROM target WHERE $4::text IS NOT NULL
      ON CONFLICT(message_id,member_id) DO UPDATE SET emoji=excluded.emoji,
        activity_id=excluded.activity_id,reacted_at=excluded.reacted_at,unseen=excluded.unseen
      WHERE chat_reactions.emoji<>excluded.emoji RETURNING message_id
    ), removed AS (
      DELETE FROM chat_reactions WHERE message_id IN (SELECT id FROM target)
      AND member_id=$2 AND $4 IS NULL RETURNING message_id
    ), participants AS (
      ${crew ? 'SELECT member_id,chat_muted FROM group_members WHERE group_name=$1' : `
        SELECT member_id,false AS chat_muted FROM event_guests WHERE event_id=$1
        UNION SELECT member_id,false FROM event_hosts WHERE event_id=$1`}
    ), queued AS (
      INSERT INTO push_jobs(${column},member_id,kind,reaction_member_id,reaction_emoji)
      SELECT $1,target.sender_id,'reaction',$2,$4 FROM saved JOIN target ON target.id=saved.message_id
      JOIN participants p ON p.member_id=target.sender_id
      WHERE target.sender_id<>$2 AND NOT p.chat_muted RETURNING id
    )
    SELECT EXISTS(SELECT FROM target) AS allowed,
      (SELECT count(pg_notify('lago_changes', member_id::text)) FROM participants
        WHERE EXISTS(SELECT FROM saved) OR EXISTS(SELECT FROM removed)) AS signals,
      (SELECT pg_notify('lago_changes', 'push') WHERE EXISTS(SELECT FROM queued)) AS push_signal`, [...params, id, emoji]);
    if (!result.allowed) throw missing();
    return { ok: true };
  });

  app.put(path + '/reactions/read', async req => {
    const params = await keys(req);
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(id =>
      typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
      throw invalid('Ungültige Reaktionen.');
    }
    // Match the exact activity revisions received by this device. A newer change
    // to the same reaction must remain unread even if it races with this request.
    const { rows: [result] } = await db.query(`WITH allowed AS (${accessible}), cleared AS (
      UPDATE chat_reactions r SET unseen=false FROM chat_messages m, allowed
      WHERE r.message_id=m.id AND m.${column}=allowed.id AND m.sender_id=$2 AND r.member_id<>$2
        AND r.unseen AND r.activity_id=ANY($3::uuid[]) RETURNING r.activity_id
    )
    SELECT EXISTS(SELECT FROM allowed) AS allowed,
      (SELECT pg_notify('lago_changes',$2::text) WHERE EXISTS(SELECT FROM cleared)) AS signal`, [...params, ids]);
    if (!result.allowed) throw missing();
    return { ok: true };
  });

  if (crew) {
    app.put(path + '/mute', async req => {
      const params = await keys(req);
      if (typeof req.body?.muted !== 'boolean') throw invalid('Ungültige Einstellung.');
      const result = await db.query(`UPDATE group_members SET chat_muted=$3
        WHERE group_name=$1 AND member_id=$2 RETURNING pg_notify('lago_changes',member_id::text)`,
        [...params, req.body.muted]);
      if (!result.rowCount) throw missing();
      return { muted: req.body.muted };
    });
  }

  app.put(path + '/read', async req => {
    const params = await keys(req);
    if (!validId(req.body?.id)) throw invalid('Ungültige Nachricht.');
    const result = await db.query(`WITH allowed AS (${accessible}), advanced AS (
      ${crew ? `UPDATE group_members gm SET chat_last_id=m.id
        FROM allowed JOIN chat_messages m ON m.crew_id=allowed.id AND m.id=$3
        WHERE gm.group_name=allowed.id AND gm.member_id=$2 AND gm.chat_last_id<m.id
        RETURNING gm.member_id` : `
        INSERT INTO chat_reads(event_id,member_id,last_id)
        SELECT allowed.id,$2,m.id FROM allowed JOIN chat_messages m ON m.event_id=allowed.id AND m.id=$3
        ON CONFLICT(event_id,member_id) DO UPDATE SET last_id=excluded.last_id
        WHERE chat_reads.last_id<excluded.last_id RETURNING member_id`})
      SELECT EXISTS(SELECT FROM allowed) AS allowed,
        (SELECT pg_notify('lago_changes',member_id::text) FROM advanced) AS signal`, [...params, req.body.id]);
    if (!result.rows[0].allowed) throw missing();
    return { ok: true };
  });
}
