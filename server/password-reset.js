export function setupPasswordReset(app, db, { token, hash, passwordRecord, validEmail, validPassword, invalid, clearSession }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.LAGO_RESET_FROM?.trim();
  const origin = process.env.LAGO_PUBLIC_ORIGIN?.trim();
  let resetUrl;
  if (apiKey && from && origin) {
    resetUrl = new URL(origin);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(resetUrl.hostname);
    if (resetUrl.username || resetUrl.password ||
        (resetUrl.protocol !== 'https:' && !(local && resetUrl.protocol === 'http:' && process.env.NODE_ENV !== 'production'))) {
      throw new Error('Set LAGO_PUBLIC_ORIGIN to the public HTTPS origin of this deployment.');
    }
    resetUrl = new URL('/', resetUrl);
  }

  app.post('/api/password-reset/request', async (req, reply) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!validEmail(email)) throw invalid('Gib eine gültige E-Mail-Adresse ein.');
    if (!resetUrl) return reply.code(503).send({ message: 'Der E-Mail-Versand ist derzeit nicht verfügbar.' });

    const secret = token();
    const digest = hash(secret);
    const { rowCount } = await db.query(`
      UPDATE members SET password_reset_digest=$2,password_reset_requested_at=clock_timestamp()
      WHERE email=$1 AND (password_reset_requested_at IS NULL OR
        password_reset_requested_at <= clock_timestamp() - interval '5 minutes')
    `, [email, digest]);

    reply.code(204).send();
    if (!rowCount) return reply;

    const link = new URL(resetUrl);
    link.hash = 'passwort=' + secret;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from, to: [email], subject: 'Lago Nostre · Passwort zurücksetzen',
          text: 'Öffne diesen Link innerhalb von 30 Minuten, um dein Passwort zurückzusetzen:\n\n' +
            link.href + '\n\nFalls du kein neues Passwort angefordert hast, kannst du diese E-Mail ignorieren.'
        }),
        signal: AbortSignal.timeout(10000)
      });
      await response.body?.cancel();
      if (!response.ok) req.log.error({ providerStatus: response.status }, 'Password reset email delivery failed');
    } catch {
      req.log.error('Password reset email delivery failed');
    }
    return reply;
  });

  app.post('/api/password-reset/confirm', async (req, reply) => {
    const { token: secret, password } = req.body ?? {};
    const invalidLink = () => invalid('Dieser Link ist ungültig oder abgelaufen. Fordere einen neuen Link an.');
    if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) throw invalidLink();
    if (!validPassword(password)) throw invalid('Verwende ein Passwort mit 12 bis 128 Zeichen.');

    const digest = hash(secret);
    const activeReset = "password_reset_digest=$1 AND password_reset_requested_at > clock_timestamp() - interval '30 minutes'";
    const { rows: [member] } = await db.query('SELECT id FROM members WHERE ' + activeReset, [digest]);
    if (!member) throw invalidLink();

    const record = await passwordRecord(password);
    const connection = await db.connect();
    try {
      await connection.query('BEGIN');
      const result = await connection.query(
        'UPDATE members SET password=$2,password_reset_digest=NULL WHERE ' + activeReset + ' AND id=$3',
        [digest, record, member.id]
      );
      if (!result.rowCount) throw invalidLink();
      await connection.query('DELETE FROM sessions WHERE member_id=$1', [member.id]);
      await connection.query('COMMIT');
    } catch (err) {
      await connection.query('ROLLBACK');
      throw err;
    } finally {
      connection.release();
    }
    return reply.header('Set-Cookie', clearSession()).code(204).send();
  });
}
