<script setup>
import { chatReactions } from '../../shared/chat-reactions.js';
import vHorizontalSwipe from '../horizontal-swipe.js';
import { memberColor } from '../member-color.js';
import { chatLinkParts } from '../chat-links.js';
import { computed, nextTick, shallowRef, onMounted, onUnmounted, ref, watch } from 'vue';
import Icon from '../Icon.vue';
import PageHeader from './ui/PageHeader.vue';
import ChatReactionDetails from './ChatReactionDetails.vue';

const props = defineProps({ event: Object, me: Object, api: Function, detailsOpen: Boolean, backLabel: String });
const emit = defineEmits(['muted', 'back', 'details', 'swipe']);
const path = props.event.crew ? '/crews/' + encodeURIComponent(props.event.id) + '/chat' : '/events/' + props.event.id + '/chat';
const savingMute = ref(false);
async function toggleMute() {
  savingMute.value = true;
  try {
    const result = await props.api(path + '/mute', 'PUT', { muted: !props.event.muted });
    if (mounted) emit('muted', result.muted);
  } catch (err) { error.value = err.message; }
  finally { savingMute.value = false; }
}
const messages = ref([]);
const history = ref(null);
const draft = ref('');
const composer = ref(null);
const replyTo = ref(null);
const actionsFor = ref(null);
const reactionDialog = ref(null);
const reactionDetails = ref(null);
const reactionDetailsFor = ref(null);
const reactionDetailsMessage = computed(() => messages.value.find(message => message.id === reactionDetailsFor.value));
const closePickerButton = ref(null);
const anchor = ref(null);
const fullPicker = ref(false);
const emojiSearch = ref('');
const emojiCatalog = shallowRef([]);
const catalogState = ref('idle');
const selectedMessage = computed(() => messages.value.find(message => message.id === actionsFor.value));
const filteredEmoji = computed(() => {
  const query = emojiSearch.value.trim().toLocaleLowerCase('de-CH');
  return query ? emojiCatalog.value.filter(emoji => emoji.search.includes(query)) : emojiCatalog.value;
});
const pickerPosition = computed(() => {
  if (!anchor.value) return {};
  const { left, right, top, bottom, own } = anchor.value;
  const width = Math.min(336, window.innerWidth - 16);
  const above = top - 16;
  const below = window.innerHeight - bottom - 16;
  const showAbove = above >= (fullPicker.value ? 180 : 58) || above >= below;
  const available = showAbove ? above : below;
  return {
    width: width + 'px',
    maxHeight: Math.max(48, available) + 'px',
    left: Math.max(8, Math.min(own ? right - width : left, window.innerWidth - width - 8)) + 'px',
    top: showAbove ? 'auto' : bottom + 8 + 'px',
    bottom: showAbove ? window.innerHeight - top + 8 + 'px' : 'auto'
  };
});
const reacting = ref(null);
const draggedMessageId = ref(null);
const dragOffset = ref(0);
const error = ref('');
const ready = ref(false);
const more = ref(false);
const sending = ref(false);
const paging = ref(false);
let mounted = true;
let revision = 0;
let scrollOnRefresh = false;
let readThrough = 0;
let pendingRead = 0;
let reactionIds = [];
const pendingReactions = new Set();
let attempt;
let press;
let heldMessageId;
let backdropPressed = false;

function cancelPress() {
  clearTimeout(press?.timer);
  press = null;
}

function startPress(event, message) {
  cancelPress();
  heldMessageId = null;
  if (event.pointerType !== 'touch' || !event.isPrimary || props.detailsOpen ||
      event.target.closest('button, a')) return;
  const { clientX, clientY, currentTarget } = event;
  const timer = setTimeout(() => {
    press = null;
    heldMessageId = message.id;
    openActions(message, currentTarget);
  }, 500);
  press = { timer, clientX, clientY };
}

function movePress(event) {
  if (press && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 10) cancelPress();
}

async function openActions(message, bubble, trigger = bubble) {
  // The browser restores this focus when the modal closes. Use a non-editable target.
  trigger.focus({ preventScroll: true });
  const { left, right, top, bottom } = bubble.getBoundingClientRect();
  anchor.value = { left, right, top, bottom, own: message.sender_id === props.me.id };
  actionsFor.value = message.id;
  await nextTick();
  if (actionsFor.value === message.id && reactionDialog.value && !reactionDialog.value.open) {
    reactionDialog.value.showModal();
  }
}

function closeActions() {
  backdropPressed = false;
  reactionDialog.value?.close();
  actionsFor.value = null;
  fullPicker.value = false;
  emojiSearch.value = '';
}

function recordBackdropPress(event) {
  backdropPressed = event.target === reactionDialog.value;
}

function dismissBackdrop() {
  if (backdropPressed) closeActions();
}

async function showFullPicker() {
  if (!fullPicker.value) {
    fullPicker.value = true;
    await nextTick();
    closePickerButton.value?.focus({ preventScroll: true });
  }
  if (catalogState.value === 'loading' || catalogState.value === 'ready') return;
  catalogState.value = 'loading';
  try {
    const { default: entries } = await import('emojibase-data/de/compact.json');
    emojiCatalog.value = entries.flatMap(emoji => [emoji, ...(emoji.skins ?? [])].map(entry => ({
      unicode: entry.unicode,
      label: entry.label,
      search: [entry.unicode, entry.label, ...(emoji.tags ?? [])].join(' ').toLocaleLowerCase('de-CH')
    })));
    catalogState.value = 'ready';
  } catch {
    catalogState.value = 'error';
  }
}

const time = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'long', year: 'numeric' });
const day = msg => date.format(new Date(msg.sent_at));
const atBottom = () => history.value && history.value.scrollHeight - history.value.scrollTop - history.value.clientHeight < 40;
async function markRead() {
  const id = messages.value.at(-1)?.id;
  if (!mounted || !id || document.hidden || props.detailsOpen || !atBottom() || !props.event.unread || id <= Math.max(readThrough, pendingRead)) return;
  pendingRead = id;
  try {
    await props.api(path + '/read', 'PUT', { id });
    readThrough = Math.max(readThrough, id);
  } catch (err) { error.value = err.message; }
  finally { if (pendingRead === id) pendingRead = 0; }
}

async function markReactionsRead() {
  if (!mounted || !ready.value || document.hidden || props.detailsOpen) return;
  const ids = reactionIds.filter(id => !pendingReactions.has(id));
  if (!ids.length) return;
  ids.forEach(id => pendingReactions.add(id));
  try {
    await props.api(path + '/reactions/read', 'PUT', { ids });
    reactionIds = reactionIds.filter(id => !ids.includes(id));
  } catch (err) { if (mounted) error.value = err.message; }
  finally { ids.forEach(id => pendingReactions.delete(id)); }
}

async function refresh(forceBottom = false) {
  scrollOnRefresh ||= forceBottom;
  const request = ++revision;
  try {
    const from = messages.value[0]?.id;
    const result = await props.api(from ? path + '?from=' + from : path);
    if (!mounted || request !== revision) return;
    const scroll = scrollOnRefresh || !ready.value || atBottom();
    scrollOnRefresh = false;
    messages.value = [...messages.value.filter(m => m.id < from), ...result.messages];
    if (!from) more.value = result.more;
    reactionIds = result.reactionIds ?? [];
    ready.value = true;
    await nextTick();
    if (scroll && history.value) history.value.scrollTop = history.value.scrollHeight;
    await Promise.all([markRead(), markReactionsRead()]);
  } catch (err) { if (mounted && request === revision) error.value = err.message; }
}

async function earlier() {
  if (paging.value || !messages.value.length) return;
  paging.value = true;
  const before = messages.value[0].id;
  try {
    const result = await props.api(path + '?before=' + before);
    if (!mounted || messages.value[0]?.id !== before) return;
    const height = history.value.scrollHeight;
    messages.value = [...result.messages, ...messages.value];
    more.value = result.more;
    await nextTick();
    if (history.value) history.value.scrollTop += history.value.scrollHeight - height;
  } catch (err) { error.value = err.message; }
  finally { paging.value = false; }
}

async function send() {
  const body = draft.value.trim();
  if (sending.value || !body) return;
  sending.value = true;
  error.value = '';
  try {
    const reply_to_id = replyTo.value?.id ?? null;
    if (attempt?.body !== body || attempt.reply_to_id !== reply_to_id) {
      attempt = { body, reply_to_id, client_id: crypto.randomUUID() };
    }
    await props.api(path, 'POST', attempt);
    attempt = null;
    draft.value = '';
    replyTo.value = null;
    await refresh(true);
  } catch (err) { error.value = err.message; }
  finally { sending.value = false; }
}
function enter(event) {
  if (event.shiftKey || event.isComposing) return;
  event.preventDefault();
  send();
}
function reply(message) {
  if (sending.value) return;
  replyTo.value = message;
  closeActions();
  // Keep focus in the gesture handler so the browser can open the keyboard and reveal the field.
  composer.value?.focus();
}

async function showReactionDetails(message, emoji, trigger) {
  trigger.focus({ preventScroll: true });
  error.value = '';
  reactionDetailsFor.value = message.id;
  await nextTick();
  if (reactionDetailsFor.value !== message.id) return;
  if (props.detailsOpen) reactionDetailsFor.value = null;
  else reactionDetails.value?.show(emoji);
}

async function react(message, emoji) {
  if (reacting.value !== null) return;
  reacting.value = message.id;
  error.value = '';
  const selected = message.reactions.some(reaction => reaction.emoji === emoji && reaction.mine);
  try {
    await props.api(path + '/' + message.id + '/reaction', 'PUT', { emoji: selected ? null : emoji });
    if (actionsFor.value === message.id) closeActions();
    await refresh();
  } catch (err) { if (mounted) error.value = err.message; }
  finally { reacting.value = null; }
}

function moveSwipe(distance, target) {
  const id = Number(target.closest('[data-chat-message]')?.dataset.chatMessage);
  if (!id || actionsFor.value !== null || reactionDetailsFor.value !== null || heldMessageId === id || props.detailsOpen || distance <= 0) {
    draggedMessageId.value = null;
    dragOffset.value = 0;
    return;
  }
  draggedMessageId.value = id;
  const freeTravel = 42;
  const maxTravel = 64;
  const resistedTravel = freeTravel + (distance - freeTravel) / 4;
  dragOffset.value = Math.min(maxTravel, distance <= freeTravel ? distance : resistedTravel);
}

function swipe(direction, target) {
  if (direction !== 1) return;
  const bubble = target.closest('[data-chat-message]');
  if (bubble) {
    const message = messages.value.find(row => row.id === Number(bubble.dataset.chatMessage));
    if (message && heldMessageId !== message.id && actionsFor.value === null && reactionDetailsFor.value === null) reply(message);
  } else {
    emit('swipe', direction);
  }
}

const chatSwipe = { complete: swipe, move: moveSwipe };
const pickerBack = { complete: closeActions, leftEdge: true };

function resume() { if (!document.hidden) refresh(); }
watch(() => props.event, () => refresh(), { immediate: true });
watch(() => [props.event.unread, props.detailsOpen], markRead);
watch(() => props.detailsOpen, open => {
  if (open) { closeActions(); reactionDetails.value?.close(); }
  else void refresh();
});
onMounted(() => {
  document.addEventListener('visibilitychange', resume);
});
onUnmounted(() => {
  mounted = false;
  cancelPress();
  document.removeEventListener('visibilitychange', resume);
});
</script>

<template>
  <section v-horizontal-swipe="detailsOpen ? null : chatSwipe" class="flex h-full min-h-0 [touch-action:pan-y_pinch-zoom] flex-col" aria-label="Unterhaltung">
    <PageHeader :title="event.title" :back-label="backLabel" @back="$emit('back')">
      <template #subtitle><template v-if="event.crew">Crew · {{ event.member_count }} im Chat</template><template v-else>{{ event.guests.length + 1 }} im Chat</template><span v-if="event.cancelled"> · Abgesagt</span></template>
      <button v-if="event.crew" type="button" :disabled="savingMute" class="grid size-11 place-items-center rounded-full bg-panel"
        :aria-label="event.muted ? 'Benachrichtigungen aktivieren' : 'Crew-Chat stummschalten'"
        :title="event.muted ? 'Benachrichtigungen aktivieren' : 'Crew-Chat stummschalten'" @click="toggleMute">
        <Icon :name="event.muted ? 'muted' : 'bell'" />
      </button>
      <button v-else type="button" class="min-h-11 text-sm font-semibold text-on-wash" data-chat-details @click="$emit('details')">Termindetails</button>
    </PageHeader>
    <div ref="history" class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [touch-action:pan-y_pinch-zoom] px-1 py-4 [overflow-anchor:none]" aria-label="Nachrichten" @scroll="markRead" @touchstart="event => { if (event.touches.length > 1) cancelPress(); }">
      <button v-if="more" class="mx-auto mb-4 block min-h-10 text-sm text-on-wash" :disabled="paging" @click="earlier">Frühere Nachrichten laden</button>
      <p v-if="!ready && !error" role="status" class="text-center text-sm text-muted">Nachrichten werden geladen…</p>
      <div v-if="ready && !messages.length" class="grid h-full place-content-center justify-items-center gap-2 text-center text-muted"><Icon name="chat" /><strong>Noch keine Nachrichten</strong><span class="text-sm">{{ event.crew ? 'Schreib deiner Crew die erste Nachricht.' : 'Schreib die erste Nachricht zu diesem Termin.' }}</span></div>
      <template v-for="(message, i) in messages" :key="message.id">
        <div v-if="!i || day(messages[i-1]) !== day(message)" class="my-4 text-center text-xs font-semibold text-muted">{{ day(message) }}</div>
        <div class="mb-2 flex items-start gap-2" :class="{ 'flex-row-reverse': message.sender_id === me.id }">
          <div class="chat-reaction-trigger order-last flex shrink-0 gap-1">
            <button type="button" data-no-horizontal-swipe
              class="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-panel hover:bg-white/10 focus-visible:bg-white/10"
              :aria-label="'Auf Nachricht von ' + message.name + ' reagieren'" :aria-expanded="actionsFor === message.id"
              @click="openActions(message, $event.currentTarget.parentElement.nextElementSibling, $event.currentTarget)">
              <Icon name="smile" />
            </button>
            <button type="button" data-no-horizontal-swipe class="grid size-10 place-items-center rounded-full text-muted hover:bg-white/10 focus-visible:bg-white/10"
              :aria-label="'Auf Nachricht von ' + message.name + ' antworten'" :disabled="sending" @click="reply(message)">
              <Icon name="reply" />
            </button>
          </div>
          <article tabindex="-1" :data-chat-message="message.id" class="chat-bubble w-fit min-w-0 max-w-[85%] rounded-2xl px-3.5 py-2"
            :class="[
              message.sender_id === me.id ? 'rounded-br-sm bg-[#324f60]' : 'rounded-bl-sm bg-panel',
              actionsFor === message.id && 'ring-2 ring-brand',
              draggedMessageId === message.id ? 'transition-none' : 'motion-safe:transition-transform motion-safe:duration-150'
            ]"
            :style="{ transform: draggedMessageId === message.id ? 'translateX(' + dragOffset + 'px)' : 'translateX(0)' }"
            @pointerdown="startPress($event, message)" @pointermove="movePress" @pointerup="cancelPress" @pointercancel="cancelPress"
            @contextmenu="event => { if (!event.target.closest('a') && (press || heldMessageId === message.id || event.pointerType === 'touch')) event.preventDefault(); }">
            <strong :style="{ color: memberColor(message.sender_id) }" class="block text-xs wrap-anywhere">{{ message.name }}</strong>
            <blockquote v-if="message.reply_to" class="my-1 min-w-0 rounded border-l-2 border-brand bg-black/15 px-2 py-1 text-xs">
              <strong class="block truncate">{{ message.reply_to.name }}</strong>
              <p class="m-0 line-clamp-2 whitespace-pre-wrap wrap-anywhere text-muted">{{ message.reply_to.body }}</p>
            </blockquote>
            <p class="m-0 whitespace-pre-wrap wrap-anywhere"><template v-for="(part, index) in chatLinkParts(message.body)" :key="index"><a
              v-if="part.href" :href="part.href" target="_blank" rel="noopener noreferrer" data-no-horizontal-swipe
              class="chat-link text-on-wash underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-brand">{{ part.text }}</a><template v-else>{{ part.text }}</template></template></p>
            <time class="block text-right text-[11px] text-muted" :datetime="message.sent_at">{{ time.format(new Date(message.sent_at)) }}</time>
            <div v-if="message.reactions.length" class="flex flex-wrap gap-1" aria-label="Reaktionen">
              <button v-for="reaction in message.reactions" :key="reaction.emoji" type="button" data-no-horizontal-swipe
                class="inline-flex min-h-8 items-center gap-1 rounded-full border px-2 text-sm"
                :class="reaction.mine ? 'border-brand bg-brand/15' : 'border-line bg-black/15'"
                :aria-label="'Reaktionen anzeigen: ' + (chatReactions[reaction.emoji] ?? reaction.emoji) + ', ' + reaction.count + (reaction.mine ? ', eigene Reaktion' : '')"
                aria-haspopup="dialog" @click="showReactionDetails(message, reaction.emoji, $event.currentTarget)">
                  <span aria-hidden="true" class="text-[11px] leading-none">{{ reaction.emoji }}</span>
                  {{ reaction.count }}
                </button>
            </div>
          </article>
        </div>
      </template>
    </div>
    <div v-if="error" role="alert" class="text-sm text-danger">{{ error }} <button @click="error = ''; refresh()">Erneut laden</button></div>
    <div v-if="replyTo" class="flex items-center gap-2 border-t border-line pt-2">
      <blockquote class="m-0 min-w-0 flex-1 rounded border-l-2 border-brand bg-panel px-3 py-1.5 text-xs">
        <strong class="block truncate">Antwort an {{ replyTo.name }}</strong>
        <p class="m-0 truncate text-muted">{{ replyTo.body }}</p>
      </blockquote>
      <button type="button" class="grid size-11 shrink-0 place-items-center rounded-full text-muted" aria-label="Zitat entfernen"
        :disabled="sending" @click="replyTo = null"><Icon name="close" /></button>
    </div>
    <form class="flex items-end gap-2 border-t border-line pt-3" @submit.prevent="send">
      <textarea ref="composer" v-model="draft" rows="1" maxlength="4000" :readonly="sending" aria-label="Nachricht" placeholder="Nachricht schreiben…" class="min-h-11 min-w-0 flex-1 resize-none rounded-2xl bg-panel px-4 py-2.5 text-base" @keydown.enter="enter" />
      <button type="submit" aria-label="Nachricht senden" :disabled="!draft.trim() || sending" class="grid size-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand disabled:opacity-45"><Icon name="send" /></button>
    </form>
    <Teleport to="body">
      <ChatReactionDetails ref="reactionDetails" :message="reactionDetailsMessage" :me="me" :busy="reacting !== null" :error="error"
        @close="reactionDetailsFor = null" @react="reactionDetailsMessage && react(reactionDetailsMessage, $event)" />
      <dialog ref="reactionDialog" v-horizontal-swipe="pickerBack" aria-label="Auf Nachricht reagieren"
        class="chat-reaction-dialog fixed m-0 max-w-[calc(100%-1rem)] overflow-y-auto rounded-2xl border border-line bg-panel p-0 text-ink shadow-xl"
        :style="pickerPosition" @pointerdown="recordBackdropPress" @click.self="dismissBackdrop" @cancel.prevent="closeActions">
        <div v-if="selectedMessage" tabindex="-1" autofocus class="p-2 outline-none">
          <template v-if="!fullPicker">
            <div class="flex items-center justify-between gap-0.5" role="group" aria-label="Emoji auswählen">
              <button v-for="(label, emoji) in chatReactions" :key="emoji" type="button"
                class="grid size-10 shrink-0 place-items-center rounded-full text-lg hover:bg-white/10 focus-visible:bg-white/10 aria-pressed:bg-white/15 max-[345px]:size-8"
                :aria-label="label" :aria-pressed="selectedMessage.reactions.some(reaction => reaction.emoji === emoji && reaction.mine)"
                :disabled="reacting !== null" @click="react(selectedMessage, emoji)">{{ emoji }}</button>
              <button type="button" class="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 max-[345px]:size-8"
                aria-label="Alle Emojis" @click="showFullPicker"><Icon name="plus" /></button>
            </div>
          </template>
          <template v-else>
            <div class="flex items-center gap-2 pb-2">
              <input v-model="emojiSearch" type="search" aria-label="Emoji suchen" placeholder="Emoji suchen…"
                class="min-w-0 flex-1 rounded-xl bg-black/20 px-3 py-2 text-base" />
              <button ref="closePickerButton" type="button" class="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/10"
                aria-label="Schliessen" @click="closeActions"><Icon name="close" /></button>
            </div>
            <p v-if="catalogState === 'loading'" role="status" class="px-3 py-2 text-sm">Emojis werden geladen…</p>
            <button v-else-if="catalogState === 'error'" type="button" class="px-3 py-2 text-sm" @click="showFullPicker">Emojis erneut laden</button>
            <p v-else-if="!filteredEmoji.length" class="px-3 py-2 text-sm">Keine Emojis gefunden.</p>
            <div v-else class="grid max-h-[min(50dvh,22rem)] grid-cols-7 overflow-y-auto overscroll-contain" aria-label="Alle Emojis">
              <button v-for="emoji in filteredEmoji" :key="emoji.unicode" type="button"
                class="grid h-10 place-items-center rounded-lg text-xl hover:bg-white/10 focus-visible:bg-white/10 aria-pressed:bg-white/15"
                :aria-label="emoji.label" :title="emoji.label"
                :aria-pressed="selectedMessage.reactions.some(reaction => reaction.emoji === emoji.unicode && reaction.mine)"
                :disabled="reacting !== null" @click="react(selectedMessage, emoji.unicode)">{{ emoji.unicode }}</button>
            </div>
          </template>
        </div>
      </dialog>
    </Teleport>
  </section>
</template>

<style scoped>
@media (hover: none) and (pointer: coarse) {
  .chat-reaction-trigger {
    display: none;
  }

  .chat-bubble {
    -webkit-touch-callout: none;
    user-select: none;
  }

  .chat-link {
    -webkit-touch-callout: default;
  }
}

.chat-reaction-dialog::backdrop {
  background: rgb(0 0 0 / 30%);
}
</style>
