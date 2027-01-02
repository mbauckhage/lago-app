export const unreadActivity = event => (event.unread ?? 0) + (event.unread_reactions ?? 0);

function timestamp(value) {
  return value ? Date.parse(value) || 0 : 0;
}

export function latestReaction(event) {
  const reaction = event.latest_reaction;
  return reaction && timestamp(reaction.reacted_at) >= timestamp(event.latest_message?.sent_at) ? reaction : null;
}

function activityTime(event) {
  return Math.max(timestamp(event.latest_message?.sent_at), timestamp(event.latest_reaction?.reacted_at));
}

export function chatInbox(events) {
  return [...events].sort((a, b) => activityTime(b) - activityTime(a)
    || (b.latest_message?.id ?? 0) - (a.latest_message?.id ?? 0) || b.id - a.id);
}
