import test from 'node:test';
import assert from 'node:assert/strict';
import { chatInbox, latestReaction, unreadActivity } from '../src/chat-activity.js';

test('one count covers unread messages and received reactions without NaN for older feeds', () => {
  assert.equal(unreadActivity({ unread: 2, unread_reactions: 3 }), 5);
  assert.equal(unreadActivity({ unread_reactions: 1 }), 1);
  assert.equal(unreadActivity({}), 0);
});

test('a reaction on an old message bumps its chat to the top and changes the preview', () => {
  const old = { id: 1, latest_message: { id: 1, sent_at: '2027-01-01T09:00:00Z' },
    latest_reaction: { sender: 'Nina', emoji: '❤️', reacted_at: '2027-01-02T10:00:00Z' }, unread_reactions: 1 };
  const newChat = { id: 2, latest_message: { id: 2, sent_at: '2027-01-02T09:00:00Z' } };
  const empty = { id: 3 };
  const chats = [newChat, empty, old];
  assert.deepEqual(chatInbox(chats).map(chat => chat.id), [1, 2, 3]);
  assert.deepEqual(chats.map(chat => chat.id), [2, 3, 1]);
  assert.equal(latestReaction(old).emoji, '❤️');
  old.unread_reactions = 0;
  assert.equal(latestReaction(old).emoji, '❤️');
  old.latest_message = { id: 3, sent_at: '2027-01-02T11:00:00Z' };
  assert.equal(latestReaction(old), null);
  assert.equal(latestReaction(empty), null);
});
