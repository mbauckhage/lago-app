const colors = ['#ff866a', '#ffd66d', '#87e3ad', '#91d7ff', '#e5b4fd'];
export const pointColumns = [
  { key: 'attendance', label: 'Teilnahme', icon: 'check' },
  { key: 'hosting', label: 'Gastgeben', icon: 'home' },
  { key: 'driving', label: 'Fahrdienst', icon: 'car' },
  { key: 'no_show', label: 'Nichterscheinen', icon: 'close' }
];
export function racePreview(hostname = globalThis.location?.hostname, config = globalThis.__LAGO_RACE_PREVIEW__) {
  return config && config.host === hostname ? config : null;
}

export function raceProgress(date, preview = racePreview()) {
  return (preview?.ordinal ?? date.ordinal) / date.daysInYear;
}

export function raceStandings(members, date, dayProgress = raceProgress(date)) {
  const scores = racePreview()?.scores;
  const sorted = members.map(member => ({
    id: member.id, name: member.name,
    points: member.race_year === date.year ? member.race_points ?? 0 : 0,
    breakdown: pointColumns.map(({ key }) =>
      member.race_year === date.year ? member[`race_${key}_points`] ?? 0 : 0),
    color: colors[member.id % colors.length]
  })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'de-CH') || a.id - b.id);
  const leader = sorted[0]?.points ?? 0;
  let rank = 0;
  return sorted.map((racer, index) => {
    const demo = scores?.[racer.points];
    if (demo && racer.breakdown.reduce((sum, value) => sum + value, 0) !== racer.points) {
      racer.breakdown = demo;
    }
    if (index === 0 || racer.points !== sorted[index - 1].points) rank = index + 1;
    return { ...racer, rank, progress: dayProgress * (leader > 0 ? Math.max(0, racer.points / leader) : Number(racer.points === leader)) };
  });
}
