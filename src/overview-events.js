export function overviewEvents(events, now) {
  return events.filter(event => !event.finished).sort((a, b) => {
    const aUnseen = a.unseen === true && !a.status && !a.mine;
    const bUnseen = b.unseen === true && !b.status && !b.mine;
    if (aUnseen !== bUnseen) return aUnseen ? -1 : 1;
    const aRunning = a.startsAt <= now;
    const bRunning = b.startsAt <= now;
    if (aRunning !== bRunning) return aRunning ? -1 : 1;
    return (aRunning ? b.startsAt - a.startsAt : a.startsAt - b.startsAt) || a.id - b.id;
  });
}

export function calendarMonth(events, birthdays, month) {
  const prefix = month.toFormat('yyyy-MM');
  const entries = [...events.filter(event => event.date.startsWith(prefix)), ...birthdays]
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const agenda = date => date ? entries.filter(event => event.date === date) : entries;
  const days = Array.from({ length: month.daysInMonth }, (_, i) => {
    const date = month.set({ day: i + 1 }).toISODate();
    return { date, number: i + 1, events: agenda(date) };
  });
  return { days, agenda };
}
