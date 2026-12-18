export function setupOnboarding(app, db, member, error, invalid) {
  app.put('/api/me/onboarding', async req => {
    const user = await member(req);
    const { stage } = req.body ?? {};
    if (!['tour', 'complete'].includes(stage)) throw invalid('Dieser Einführungsschritt ist ungültig.');
    const { rows: [updated] } = await db.query(
      `UPDATE members SET onboarding_stage=CASE
        WHEN onboarding_stage='complete' THEN 'complete'
        WHEN $1='tour' THEN 'tour'
        WHEN onboarding_stage='tour' THEN 'complete'
        ELSE onboarding_stage END
      WHERE id=$2 RETURNING onboarding_stage`,
      [stage, user.id]
    );
    if (updated.onboarding_stage !== stage && updated.onboarding_stage !== 'complete') {
      throw error(409, 'Bitte vervollständige zuerst dein Profil.');
    }
    return updated;
  });
}
