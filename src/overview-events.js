export function overviewEvents(events, now) {
  return events.filter(event => !event.finished).sort((a, b) => {
    const aRunning = a.startsAt <= now;
    const bRunning = b.startsAt <= now;
    if (aRunning !== bRunning) return aRunning ? -1 : 1;
    return (aRunning ? b.startsAt - a.startsAt : a.startsAt - b.startsAt) || a.id - b.id;
  });
}
