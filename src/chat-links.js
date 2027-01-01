// Keep the original message intact: only its presentation is split into text and links.
const urlPattern = /(?<![\p{L}\p{N}_@./:+-])(?:https?:\/\/|www\.)[^\s<>"'«»“”‘’`\\]+/giu;
const brackets = { ')': '(', ']': '[', '}': '{' };

function trimPunctuation(candidate) {
  let end = candidate.length;
  const counts = {};
  for (const character of candidate) {
    if ('()[]{}'.includes(character)) counts[character] = (counts[character] || 0) + 1;
  }
  while (end > 0) {
    const last = candidate[end - 1];
    if (/[.,!?;:]/.test(last)) {
      end--;
    } else if (brackets[last] && counts[last] > (counts[brackets[last]] || 0)) {
      counts[last]--;
      end--;
    } else {
      break;
    }
  }
  return candidate.slice(0, end);
}

export function chatLinkParts(body) {
  const parts = [];
  let cursor = 0;
  for (const match of body.matchAll(urlPattern)) {
    const text = trimPunctuation(match[0]);
    const href = /^www\./i.test(text) ? 'https://' + text : text;
    try {
      const url = new URL(href);
      if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) continue;
    } catch {
      continue;
    }
    if (match.index > cursor) parts.push({ text: body.slice(cursor, match.index) });
    parts.push({ text, href });
    cursor = match.index + text.length;
  }
  if (cursor < body.length) parts.push({ text: body.slice(cursor) });
  return parts;
}
