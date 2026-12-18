export function setupOnboarding(app, db, member, invalid) {
  app.put('/api/me/onboarding', async req => {
    const user = await member(req);
    const { stage } = req.body ?? {};
    // Older clients request 'tour' after saving the required profile.
    if (stage !== 'complete' && stage !== 'tour') throw invalid('Dieser Profilstatus ist ungültig.');
    const { rows: [updated] } = await db.query(
      "UPDATE members SET onboarding_stage='complete' WHERE id=$1 RETURNING onboarding_stage",
      [user.id]
    );
    return updated;
  });
}
