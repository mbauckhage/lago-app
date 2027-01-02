<script setup>
import vHorizontalSwipe from './horizontal-swipe.js';
import { memberColor } from './member-color.js';
import { calendarMonth, overviewEvents } from './overview-events.js';
import { chatInbox, latestReaction, unreadActivity } from './chat-activity.js';
import { computed, nextTick, onMounted, onUnmounted, ref, shallowReactive, watch } from 'vue';
import { DateTime } from 'luxon';
import { readPhoto } from './photos.js';
import openingGif from './assets/lago-opening.gif';
import headerGif from './assets/lago-header.gif';
import Icon from './Icon.vue';
import MemberProfile from './components/MemberProfile.vue';
import ImageSelector from './components/ImageSelector.vue';
import ProfilePhoto from './components/ProfilePhoto.vue';
import AdminSettings from './components/AdminSettings.vue';
import InstallApp from './components/InstallApp.vue';
import WhatsNew from './components/WhatsNew.vue';
import Onboarding from './components/Onboarding.vue';
import InstallSettings from './components/InstallSettings.vue';
import SettingsRow from './components/SettingsRow.vue';
import PushSettings from './components/PushSettings.vue';
import CalendarSubscription from './components/CalendarSubscription.vue';
import AppButton from './components/ui/AppButton.vue';
import AppSheet from './components/ui/AppSheet.vue';
import AppTab from './components/ui/AppTab.vue';
import AppAvatar from './components/ui/AppAvatar.vue';
import CrewHome from './components/CrewHome.vue';
import FormField from './components/ui/FormField.vue';
import TimeField from './components/ui/TimeField.vue';
import EventChat from './components/EventChat.vue';
import UnreadBadge from './components/UnreadBadge.vue';
import EventCard from './components/events/EventCard.vue';
import EventPlusOne from './components/events/EventPlusOne.vue';
import EventDetails from './components/events/EventDetails.vue';
import EventScoring from './components/events/EventScoring.vue';
import EventHeaderActions from './components/events/EventHeaderActions.vue';
import Crew from './components/Crew.vue';

const installApp = ref(null);
const pushOccupied = ref(true);
const pushInstallBlocked = ref(false);
const pushSettings = ref(null);
const pushSetupMessage = ref('');
const inviteGroups = ref([]);
const responseLabels = { Going: 'Dabei', Maybe: 'Vielleicht', Declined: 'Abgesagt' };
const responseLabel = status => responseLabels[status] ?? 'Antwort ausstehend';
const locale = 'de-CH';
const weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const tabs = { Feed: 'Übersicht', Chat: 'Chat', Calendar: 'Kalender', Crew: 'Crew', Profile: 'Profil' };
const zone = 'Europe/Zurich';
const today = () => DateTime.now().setZone(zone);
const me = ref(null);
const crewEnabled = computed(() => me.value?.crewEnabled === true);
const availableTabs = computed(() => crewEnabled.value ? tabs : {
  Feed: tabs.Feed, Chat: tabs.Chat, Calendar: tabs.Calendar, Profile: tabs.Profile
});
const profilePhoto = ref(null);
const ready = ref(false);
const localSignIn = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const linkParams = new URLSearchParams(location.search);
const resetToken = ref(new URLSearchParams(location.hash.slice(1)).get('passwort'));
if (resetToken.value !== null) history.replaceState(history.state, '', location.pathname + location.search);
const resetScreen = ref(resetToken.value === null ? '' : 'confirm');
const requestedEvent = Number(linkParams.get('event'));
const requestedMembers = ref(linkParams.get('view') === 'members');
let requestedRace = linkParams.get('view') === 'race';
let firstOpening = true;
try {
  firstOpening = !sessionStorage.getItem('lago.opened');
  sessionStorage.setItem('lago.opened', '1');
} catch { /* Storage can be unavailable in private browsing. */ }

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const playingIntro = ref(firstOpening && !resetScreen.value && !requestedEvent && !requestedMembers.value && !requestedRace && !reducedMotion.matches);
const slowStartup = ref(false);
const openingImageLoaded = ref(false);
const openingDuration = 16500;
const showOpening = computed(() => playingIntro.value || (!ready.value && slowStartup.value));
let playbackTimer;
let loadingTimer;

function finishIntro() {
  clearTimeout(playbackTimer);
  playingIntro.value = false;
}

function startPlaybackTimer() {
  openingImageLoaded.value = true;
  if (playingIntro.value) playbackTimer = setTimeout(finishIntro, openingDuration);
}

function motionChanged() {
  if (reducedMotion.matches) finishIntro();
}
onUnmounted(() => {
  clearTimeout(playbackTimer);
  clearTimeout(loadingTimer);
  reducedMotion.removeEventListener('change', motionChanged);
});
const signingUp = ref(false);
const resetEmail = ref('');
const resetNotice = ref('');
const tab = ref('Feed');
const headerTitle = computed(() => me.value?.approved && ['Calendar', 'Crew', 'Profile'].includes(tab.value) ? tabs[tab.value] : 'Lago Nostre');
const confirmedEvents = ref([]);
const pendingEventChanges = shallowReactive(new Map());
const eventWrites = new Map();
let eventSession = 0;

function applyEventChange(event, change) {
  if (change.cancelled) return { ...event, cancelled: true };
  if (event.cancelled || event.mine) return event;
  return {
    ...event,
    status: change.status,
    guests: event.guests.map(guest => guest.id === change.account ? { ...guest, status: change.status } : guest)
  };
}

const events = computed(() => confirmedEvents.value.map(event => {
  const change = pendingEventChanges.get(event.id);
  return change ? applyEventChange(event, change) : event;
}));
const upcomingEvents = computed(() => overviewEvents(events.value, Date.now()));
const detailEventId = ref(null);
const detailEvent = computed(() => events.value.find(event => event.id === detailEventId.value));
const detailHeading = ref(null);
let detailReturnScroll = 0;
const unreadChatCount = computed(() => events.value.reduce((total, event) => total + unreadActivity(event), 0));
const chatId = ref(null);
const chatOpenedFromOverview = ref(false);
const chatEvent = computed(() => events.value.find(event => event.id === chatId.value));
// Opening either the details or chat marks the invitation seen across browsers.
watch(() => {
  const active = detailEvent.value ?? (tab.value === 'Chat' ? chatEvent.value : null);
  return active?.unseen ? active.id : null;
}, async id => {
  if (!id || !me.value?.approved) return;
  const session = eventSession;
  try {
    await api('/events/' + id + '/seen', 'PUT');
    if (session !== eventSession) return;
    appliedFeed = requestedFeed + 1;
    confirmedEvents.value = confirmedEvents.value.map(row => row.id === id ? { ...row, unseen: false } : row);
    void updateFeed().catch(() => {});
  } catch { /* Leave unseen on failure so opening again retries. */ }
});
const inbox = computed(() => chatInbox(events.value));
const modalOpen = ref(false);
function openChat(event, fromOverview = false) {
  memberProfile.value = null;
  profileOrigins.length = 0;
  detailEventId.value = null;
  chatOpenedFromOverview.value = fromOverview;
  chatId.value = event.id;
  tab.value = 'Chat';
}

function openChatFromDetails(event) {
  if (tab.value === 'Chat' && chatId.value === event.id) return closeEventDetails();
  openChat(event, true);
}

function showChatInbox() {
  chatId.value = null;
  chatOpenedFromOverview.value = false;
}

function swipeToChatInbox(direction) {
  if (direction > 0) showChatInbox();
}

async function closeChat() {
  const returnEventId = chatOpenedFromOverview.value ? chatId.value : null;
  showChatInbox();
  if (returnEventId === null) return;
  detailEventId.value = returnEventId;
  tab.value = 'Feed';
  await nextTick();
  detailHeading.value?.focus({ preventScroll: true });
}

async function openEventDetails(event) {
  detailReturnScroll = content.value.scrollTop;
  detailEventId.value = event.id;
  await nextTick();
  content.value.scrollTop = 0;
  detailHeading.value?.focus();
}

async function closeEventDetails() {
  const id = detailEventId.value;
  detailEventId.value = null;
  memberProfile.value = null;
  profileOrigins.length = 0;
  await nextTick();
  content.value.scrollTop = detailReturnScroll;
  const trigger = tab.value === 'Chat'
    ? content.value.querySelector('[data-chat-details]')
    : content.value.querySelector(`#overview-event-${id} h2 button`);
  trigger?.focus({ preventScroll: true });
}
const memberProfile = ref(null);
const profileTab = ref('all');
const settingsPage = ref(null);
const settingsOpen = computed(() => settingsPage.value !== null);
const displayedProfile = computed(() => memberProfile.value ?? (tab.value === 'Profile' && !settingsOpen.value ? me.value : null));
const memberPoints = ref(null);
watch([() => displayedProfile.value?.id, () => me.value?.id, confirmedEvents], async ([id, account], previous, cleanup) => {
  if (id !== previous?.[0] || account !== previous?.[1]) memberPoints.value = null;
  if (!id || !me.value?.approved) return;
  let currentRequest = true;
  cleanup(() => { currentRequest = false; });
  try {
    const points = await api('/members/' + id + '/points');
    if (currentRequest) memberPoints.value = points;
  } catch {
    if (currentRequest) memberPoints.value = null;
  }
});
const profileOrigins = [];
const settingsButton = ref(null);
const settingsHeading = ref(null);
const personalSettings = [
  { id: 'notifications', label: 'Benachrichtigungen', description: 'Push und E-Mail', icon: 'bell' },
  { id: 'calendar', label: 'Persönlicher Kalender', description: 'Lago-Termine abonnieren', icon: 'calendar' },
  { id: 'install', label: 'Lago als App', description: 'Zum Startbildschirm hinzufügen', icon: 'phone' }
];
const adminSettings = [
  { id: 'admin', label: 'Mitglieder verwalten', description: 'Freigaben und Rollen', icon: 'members' },
  { id: 'groups', label: 'Gruppen verwalten', description: 'Gruppen und Mitglieder', icon: 'groups' }
];
const settingsTitles = {
  overview: 'Einstellungen',
  profile: 'Profil bearbeiten',
  ...Object.fromEntries([...personalSettings, ...adminSettings].map(({ id, label }) => [id, label]))
};

async function showSettings(page) {
  settingsPage.value = page;
  await nextTick();
  if (page) {
    if (content.value) content.value.scrollTop = 0;
    settingsHeading.value?.focus();
  } else {
    settingsButton.value?.$el.focus();
  }
}

function backFromSettings() {
  return showSettings(settingsPage.value === 'overview' ? null : 'overview');
}

function swipeBackFromSettings(direction) {
  if (direction > 0) backFromSettings();
}

function swipeBackFromEvent(direction) {
  if (direction > 0) closeEventDetails();
}

const mainSwipe = computed(() => {
  if (!me.value?.approved || modalOpen.value || memberProfile.value) return null;
  if (detailEventId.value !== null) return swipeBackFromEvent;
  if (tab.value === 'Profile' && settingsOpen.value) return swipeBackFromSettings;
  if (tab.value === 'Calendar' && !fullPage.value) return swipeCalendar;
  return null;
});

function swipeCalendar(direction) {
  moveMonth(-direction);
}

async function showMember(person) {
  profileOrigins.push({ profile: memberProfile.value, tab: profileTab.value, scroll: content.value?.scrollTop ?? 0 });
  dialog.value?.close();
  memberProfile.value = person;
  profileTab.value = 'all';
  await nextTick();
  content.value.scrollTop = 0;
  content.value.querySelector('h1')?.focus();
}

function showHost(event) {
  return showMember({ id: event.host_id, name: event.host, photo: event.host_photo });
}

async function closeMember() {
  const origin = profileOrigins.pop();
  memberProfile.value = origin?.profile ?? null;
  profileTab.value = origin?.tab ?? 'all';
  await nextTick();
  content.value.scrollTop = origin?.scroll ?? 0;
}

const members = ref([]);
const crewRoster = ref(null);
const selectedCrewId = ref(null);
const crewView = ref(null);
const crewShowingMembers = ref(false);
watch(selectedCrewId, () => { crewShowingMembers.value = false; });
const activeCrew = computed(() => crewRoster.value?.groups.find(group => group.id === selectedCrewId.value));
const activeCrewId = computed(() => activeCrew.value?.id ?? null);
const crewDetailsOpen = computed(() => crewEnabled.value && tab.value === 'Crew' && activeCrewId.value !== null);
const fullPage = computed(() => detailEventId.value !== null || Boolean(memberProfile.value) || crewDetailsOpen.value);
const chatKeyboardPadding = ref(null);
watch(() => tab.value === 'Chat' && Boolean(chatEvent.value) && !fullPage.value, (open, previous, cleanup) => {
  const viewport = window.visualViewport;
  if (!open || !viewport) {
    chatKeyboardPadding.value = null;
    return;
  }
  function updateKeyboardPadding() {
    const layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
    const keyboardOpen = viewport.scale === 1 && layoutHeight - viewport.height > 120;
    const shellHeight = content.value?.parentElement?.clientHeight || layoutHeight;
    const coveredHeight = Math.max(0, shellHeight - viewport.height - viewport.offsetTop);
    chatKeyboardPadding.value = keyboardOpen ? coveredHeight + 8 + 'px' : null;
  }
  updateKeyboardPadding();
  viewport.addEventListener('resize', updateKeyboardPadding);
  viewport.addEventListener('scroll', updateKeyboardPadding);
  cleanup(() => {
    viewport.removeEventListener('resize', updateKeyboardPadding);
    viewport.removeEventListener('scroll', updateKeyboardPadding);
  });
});
const onboardingActive = computed(() => me.value?.approved && me.value.onboarding_stage !== 'complete');
const onboardingEligible = computed(() => ready.value && !showOpening.value && !busy.value
  && !error.value && !pushOccupied.value && !modalOpen.value && !(requestedMembers.value && me.value?.admin));
const whatsNewEligible = computed(() => ready.value && !showOpening.value && !busy.value
  && !error.value && !pushOccupied.value && !modalOpen.value && !fullPage.value
  && !onboardingActive.value && !requestedMembers.value && tab.value === 'Feed');
const crewDetailPage = computed(() => crewDetailsOpen.value && !memberProfile.value && detailEventId.value === null);
const widePage = computed(() => crewDetailPage.value || displayedProfile.value
  || (!fullPage.value && me.value?.approved && (tab.value === 'Calendar' || settingsPage.value === 'overview')));
const crewMapPage = computed(() => crewDetailPage.value && !crewShowingMembers.value);
const edgeBackOffset = ref(0);
function movePageBack(distance) {
  edgeBackOffset.value = Math.max(0, Math.min(distance, 96));
}

const edgeBackAction = computed(() => {
  if (modalOpen.value) return sheet.value === 'delete-account' && busy.value ? null : () => dialog.value?.close();
  if (!me.value?.approved) return null;
  if (memberProfile.value) return closeMember;
  if (detailEventId.value !== null) return closeEventDetails;
  if (tab.value === 'Profile' && settingsOpen.value) return backFromSettings;
  if (tab.value === 'Chat' && chatEvent.value) return closeChat;
  if (crewDetailPage.value) return () => crewView.value?.back();
  return null;
});
const edgeBack = computed(() => {
  const complete = edgeBackAction.value;
  return complete && { complete, leftEdge: true, move: modalOpen.value ? undefined : movePageBack };
});
watch(edgeBack, () => movePageBack(0));
const crewMembers = computed(() => (crewRoster.value?.members ?? [])
  .filter(person => person.groups.includes(activeCrewId.value)));
let crewRequest = 0;

async function updateCrew() {
  const account = me.value?.id;
  const request = ++crewRequest;
  const [groups, rows] = await Promise.all([api('/me/groups?details=1&crew=1'), api('/members?crew=1')]);
  if (request !== crewRequest || account !== me.value?.id) return;
  crewRoster.value = {
    groups: groups.map(group => {
      const racers = rows.filter(person => person.groups.includes(group.id));
      return { ...group, racers, memberCount: racers.length };
    }),
    members: rows
  };
  selectedCrewId.value = requestedRace && groups.length === 1 ? groups[0].id : activeCrewId.value;
  requestedRace = false;
}

function setCrewCover({ id, photo }) {
  const group = crewRoster.value?.groups.find(item => item.id === id);
  if (group) group.photo = photo;
  refreshCrewRace();
}

function refreshCrewRace() {
  const account = me.value?.id;
  void updateCrew().catch(problem => {
    if (me.value?.id === account && tab.value === 'Crew') error.value = problem.message;
  });
}

function selectCrew(id) {
  selectedCrewId.value = id;
  if (content.value) content.value.scrollTop = 0;
}

watch(() => me.value?.id, () => {
  crewRequest++;
  crewRoster.value = null;
  selectedCrewId.value = null;
});

const individualInvitees = computed(() => members.value.filter(person => person.id !== me.value?.id && !draft.value?.hosts?.includes(person.id)));
const expandedGroup = ref(null);
const expandedMembers = computed(() => members.value.filter(person => person.groups.includes(expandedGroup.value)));
const profileError = ref('');
const profilePending = ref(new Set());
const busy = ref(false);
const error = ref('');
const sheetError = ref('');
const notice = ref('');
const dialog = ref(null);
const content = ref(null);
const sheet = ref('');
const eventId = ref(null);
const sheetEvent = computed(() => events.value.find(event => event.id === eventId.value));
const draft = ref(null);
const editorChoices = ref(null);
const month = ref(today().startOf('month'));
const day = ref('');
const currentDate = ref(today().toISODate());
let dateTimer;
function refreshCalendarDate() {
  clearTimeout(dateTimer);
  const now = today();
  currentDate.value = now.toISODate();
  dateTimer = setTimeout(refreshCalendarDate, now.plus({ days: 1 }).startOf('day').diff(now).milliseconds + 50);
}
onMounted(() => {
  refreshCalendarDate();
  document.addEventListener('visibilitychange', refreshCalendarDate);
});
onUnmounted(() => {
  clearTimeout(dateTimer);
  document.removeEventListener('visibilitychange', refreshCalendarDate);
});
function selectToday() {
  refreshCalendarDate();
  month.value = today().startOf('month');
  day.value = currentDate.value;
}
const calendarUrl = computed(() => me.value?.calendar_token
  ? new URL('/calendar/' + me.value.calendar_token + '.ics', location.origin).href : '');
const birthdayEvents = computed(() => (crewEnabled.value ? members.value : []).flatMap(person => {
  if (!person.birthday) return [];
  const birthday = String(person.birthday).slice(0, 10);
  const monthDay = birthday.slice(5);
  if (!/^\d{2}-\d{2}$/.test(monthDay) || monthDay.slice(0, 2) !== month.value.toFormat('MM')) return [];
  let date = `${month.value.toFormat('yyyy')}-${monthDay}`;
  if (monthDay === '02-29' && !month.value.isInLeapYear) date = `${month.value.toFormat('yyyy')}-02-28`;
  return [{ id: `birthday-${person.id}`, title: `Geburtstag · ${person.name}`, date, time: '00:00', birthday: true, member: person }];
}));
const calendar = computed(() => calendarMonth(events.value, birthdayEvents.value, month.value));
const visibleDays = computed(() => calendar.value.days);
const calendarEvents = computed(() => calendar.value.agenda(day.value));
const labelDate = (date, options = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  DateTime.fromISO(date, { zone }).setLocale(locale).toLocaleString(
    options.day && date.slice(0, 4) !== currentDate.value.slice(0, 4) ? { year: 'numeric', ...options } : options);

let noticeTimer;
function announce(message) {
  notice.value = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ''; }, 3500);
}

async function api(path, method = 'GET', body) {
  const response = await fetch('/api' + path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  }).catch(() => { throw new Error('Lago Nostre ist gerade nicht erreichbar. Versuch es erneut.'); });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(new Error(data.message || 'Lago Nostre ist gerade nicht erreichbar. Versuch es erneut.'), { status: response.status });
  }
  return response.status === 204 ? undefined : response.json();
}

async function updateAppBadge(count) {
  try {
    if (count) await navigator.setAppBadge?.(count);
    else await navigator.clearAppBadge?.();
  } catch { /* Badge permission is optional. */ }
}

let requestedFeed = 0;
let appliedFeed = 0;
let loadedAccount;
async function updateFeed() {
  const session = eventSession;
  const account = me.value?.id;
  const request = ++requestedFeed;
  const rows = await api('/events');
  if (session !== eventSession || account !== me.value?.id || request < appliedFeed) return;
  appliedFeed = request;
  if (loadedAccount === account) {
    const known = new Set(events.value.map(event => event.id));
    const invitations = rows.filter(event => !event.mine && !known.has(event.id));
    if (invitations.length) announce(invitations.length === 1 ? 'Neue Einladung: ' + invitations[0].title : invitations.length + ' neue Einladungen');
  }
  loadedAccount = account;
  confirmedEvents.value = rows;
  if (!chatEvent.value) chatId.value = null;
}

watch(() => me.value?.approved ? events.value.filter(event => !event.mine && !event.cancelled && !event.finished && !event.status).length + unreadChatCount.value : 0,
  count => { void updateAppBadge(count); }, { immediate: true });

watch(() => me.value?.approved && me.value.id, (account, previous, cleanup) => {
  pushSetupMessage.value = '';
  if (!account) {
    loadedAccount = undefined;
    chatId.value = null;
    return;
  }
  const source = new EventSource('/api/events/live');
  let retry;
  async function refresh() {
    clearTimeout(retry);
    try {
      await updateFeed();
      if (me.value?.id === account && crewEnabled.value && tab.value === 'Crew') await updateCrew();
      if (sheet.value === 'editor' && modalOpen.value && editorChoices.value === 'ready') await updateInviteGroups();
    } catch (err) {
      if (me.value?.id !== account) return;
      if (err.status === 401 || err.status === 403) {
        me.value = null;
        confirmedEvents.value = [];
        dialog.value?.close();
      } else retry = setTimeout(refresh, 3000);
    }
  }
  const stopScheduleWatch = watch(confirmedEvents, (rows, previous, onCleanup) => {
    const now = Date.now();
    const nextChange = rows.reduce((next, event) => event.finished ? next : Math.min(
      next, event.finishesAt, event.startsAt > now ? event.startsAt : Infinity
    ), Infinity);
    if (!Number.isFinite(nextChange)) return;
    const delay = Math.min(Math.max(nextChange - now, 1000), 2147483647);
    const timer = setTimeout(refresh, delay);
    onCleanup(() => clearTimeout(timer));
  }, { immediate: true });
  const resume = () => { if (!document.hidden) refresh(); };
  source.onmessage = refresh;
  const refreshRole = async () => {
    const updated = await api('/me').catch(() => null);
    if (updated && me.value?.id === account) adminMemberChanged(account, updated.admin);
  };
  source.onopen = refreshRole;
  source.addEventListener('role', refreshRole);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('online', resume);
  cleanup(() => {
    eventSession++;
    pendingEventChanges.clear();
    eventWrites.clear();
    source.close();
    stopScheduleWatch();
    clearTimeout(retry);
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('online', resume);
  });
});

async function updateInviteGroups() {
  const account = me.value?.id;
  const activeDraft = draft.value;
  const allowed = await api('/me/groups?details=1');
  if (account !== me.value?.id || activeDraft !== draft.value) return;
  inviteGroups.value = allowed;
  if (draft.value) draft.value.groups = draft.value.groups.filter(group => allowed.some(row => row.id === group));
}

async function run(action, feedback = error) {
  if (busy.value) return;
  busy.value = true;
  feedback.value = '';
  try {
    await action();
  } catch (problem) {
    feedback.value = problem.message;
  } finally {
    busy.value = false;
  }
}

async function loadAccount() {
  try {
    me.value = await api('/me');
  } catch (problem) {
    if (problem.status !== 401) throw problem;
    me.value = null;
  }
  if (me.value?.approved && !(requestedMembers.value && me.value.admin)) await updateFeed();
}

onMounted(async () => {
  reducedMotion.addEventListener('change', motionChanged);
  loadingTimer = setTimeout(() => { slowStartup.value = true; }, 400);
  await run(loadAccount);
  clearTimeout(loadingTimer);
  ready.value = true;
  if (error.value) finishIntro();
  await openLinkTarget();
});

async function openLinkTarget() {
  if (requestedRace && me.value?.approved && crewEnabled.value) {
    tab.value = 'Crew';
    return;
  }
  if (requestedMembers.value && me.value?.approved && me.value.admin) {
    tab.value = 'Profile';
    await nextTick();
    await showSettings('admin');
    requestedMembers.value = false;
    const url = new URL(location.href);
    url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
    return;
  }
  const event = events.value.find(row => row.id === requestedEvent);
  if (linkParams.get('view') === 'event' && requestedEvent && me.value?.approved) {
    return openEventDetails(event ?? { id: requestedEvent });
  }
  if (!event) return;
  if (linkParams.get('view') === 'chat') return openChat(event);
  await openEventDetails(event);
}

function authenticate(form) {
  resetNotice.value = '';
  const fields = Object.fromEntries(new FormData(form));
  return run(async () => {
    me.value = await api(signingUp.value ? '/register' : '/login', 'POST', fields);
    if (me.value.approved) {
      if (!(requestedMembers.value && me.value.admin)) await updateFeed();
      await openLinkTarget();
    }
  });
}

function openPasswordReset(email = '') {
  resetToken.value = null;
  resetEmail.value = email;
  resetScreen.value = 'request';
  resetNotice.value = '';
  error.value = '';
}

function closePasswordReset() {
  resetScreen.value = '';
  resetToken.value = null;
  error.value = '';
}

function requestPasswordReset() {
  return run(async () => {
    await api('/password-reset/request', 'POST', { email: resetEmail.value });
    resetScreen.value = 'sent';
  });
}

function confirmPasswordReset(form) {
  const { password, confirmation } = Object.fromEntries(new FormData(form));
  return run(async () => {
    if (password !== confirmation) throw new Error('Die Passwörter stimmen nicht überein.');
    await api('/password-reset/confirm', 'POST', { token: resetToken.value, password });
    me.value = null;
    closePasswordReset();
    resetNotice.value = 'Dein Passwort wurde geändert. Melde dich mit deinem neuen Passwort an.';
  });
}

async function currentPushSubscription() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration('/');
    return await registration?.pushManager?.getSubscription();
  } catch { /* The account can be removed independently of browser push support. */ }
}

function clearAccount() {
  dialog.value?.close();
  me.value = null;
  detailEventId.value = null;
  confirmedEvents.value = [];
  members.value = [];
  inviteGroups.value = [];
  profileError.value = '';
  memberProfile.value = null;
  settingsPage.value = null;
  draft.value = null;
  tab.value = 'Feed';
  signingUp.value = false;
  resetNotice.value = '';
}

function signOut() {
  return run(async () => {
    const subscription = await currentPushSubscription();
    await api('/logout', 'POST', { endpoint: subscription?.endpoint });
    clearAccount();
    await subscription?.unsubscribe().catch(() => {});
  });
}

function deleteAccount(form) {
  const password = new FormData(form).get('password');
  const accountId = me.value?.id;
  return run(async () => {
    const subscription = await currentPushSubscription();
    await api('/me', 'DELETE', { accountId, password });
    clearAccount();
    resetNotice.value = 'Dein Konto wurde gelöscht. Du kannst mit derselben E-Mail-Adresse ein neues Konto erstellen.';
    void subscription?.unsubscribe().catch(() => {});
  }, sheetError);
}

async function promptCalendarSubscription() {
  const account = me.value;
  if (!account?.approved || account.calendar_prompt_seen || onboardingActive.value) return;
  account.calendar_prompt_seen = true;
  try {
    const { showPrompt } = await api('/me/calendar/prompt', 'PUT');
    if (showPrompt && me.value?.id === account.id && tab.value === 'Calendar' && !modalOpen.value) {
      await openSheet('subscribe-calendar');
    }
  } catch {
    // Retry on the next calendar visit if the server could not record this one.
    account.calendar_prompt_seen = false;
  }
}

watch(tab, () => {
  selectedCrewId.value = null;
  if (tab.value !== 'Chat') chatOpenedFromOverview.value = false;
  if (tab.value === 'Calendar') void promptCalendarSubscription();
  if (crewEnabled.value && tab.value === 'Crew' && me.value?.approved) {
    crewRoster.value = null;
    const account = me.value.id;
    void updateCrew().catch(problem => {
      if (me.value?.id === account && tab.value === 'Crew') error.value = problem.message;
    });
  }
  if (crewEnabled.value && tab.value === 'Calendar' && me.value?.approved) {
    const account = me.value?.id;
    void api('/members').then(rows => {
      if (me.value?.id === account) members.value = rows;
    }).catch(problem => { error.value = problem.message; });
  }
  memberProfile.value = null;
  settingsPage.value = null;
  profileTab.value = 'all';
  profileOrigins.length = 0;
  error.value = '';
  if (content.value) content.value.scrollTop = 0;
  const account = me.value;
  if (account?.approved) {
    void updateFeed().catch(problem => {
      if (me.value?.id === account.id) error.value = problem.message;
    });
  }
});
watch(() => draft.value?.hosts, hosts => {
  if (hosts && draft.value) draft.value.people = draft.value.people.filter(id => !hosts.includes(id));
}, { deep: true });

async function openSheet(name) {
  sheetError.value = '';
  sheet.value = name;
  modalOpen.value = true;
  await nextTick();
  if (!dialog.value.open) dialog.value.showModal();
  else dialog.value.focus();
}

function showEvent(event) {
  const opened = openEventDetails(event);
  const session = eventSession;
  void updateFeed().catch(problem => {
    if (session === eventSession && detailEventId.value === event.id) {
      error.value = problem.message;
    }
  });
  return opened;
}

function confirmCancel(event) {
  eventId.value = event.id;
  return openSheet('cancel');
}

function confirmEventDeletion(event) {
  eventId.value = event.id;
  return openSheet('delete-event');
}

function editEvent(event) {
  const date = tab.value === 'Calendar' && !displayedProfile.value && day.value ? day.value : today().toISODate();
  expandedGroup.value = null;
  const rsvpDeadline = event?.rsvpDeadline || '';
  draft.value = event ? { ...event, plusOneEnabled: Boolean(event.plus_one_enabled), hosts: [...(event.host_ids ?? [event.host_id])], rsvpDeadline, rsvpDeadlineEnabled: Boolean(rsvpDeadline), rsvpDeadlineDate: rsvpDeadline.slice(0, 10), rsvpDeadlineTime: rsvpDeadline.slice(11, 16), people: [...event.people], groups: [...event.groups] } : {
    title: '', plusOneEnabled: false, date, time: '18:00', endDate: date, endTime: '19:00', rsvpDeadline: '', rsvpDeadlineEnabled: false, rsvpDeadlineDate: '', rsvpDeadlineTime: '', place: '', note: '', photo: '', hosts: [me.value.id], people: [], groups: []
  };
  const opened = openSheet('editor');
  void loadEditorChoices();
  return opened;
}

async function loadEditorChoices() {
  const activeDraft = draft.value;
  const session = eventSession;
  const isCurrent = () => session === eventSession && activeDraft === draft.value && modalOpen.value && sheet.value === 'editor';
  editorChoices.value = 'loading';
  sheetError.value = '';
  try {
    const [groups, people] = await Promise.all([api('/me/groups?details=1'), api('/members')]);
    if (!isCurrent()) return;
    inviteGroups.value = groups;
    members.value = people;
    activeDraft.groups = activeDraft.groups.filter(id => groups.some(group => group.id === id));
    editorChoices.value = 'ready';
  } catch (problem) {
    if (!isCurrent()) return;
    editorChoices.value = 'failed';
    sheetError.value = problem.message;
  }
}

function changeStartDate(date) {
  const event = draft.value;
  if (!event.endDate || event.endDate === event.date || event.endDate < date) event.endDate = date;
  event.date = date;
}

function toggleRsvpDeadline(enabled) {
  draft.value.rsvpDeadlineEnabled = enabled;
  if (!enabled) {
    draft.value.rsvpDeadlineDate = '';
    draft.value.rsvpDeadlineTime = '';
  }
}

function saveEvent(form) {
  if (editorChoices.value !== 'ready') return;
  const fields = new FormData(form);
  const { id, title, date, time, endDate, endTime, place, note, people, groups: selected, hosts, plusOneEnabled } = draft.value;
  const rsvpDeadline = draft.value.rsvpDeadlineEnabled && draft.value.rsvpDeadlineDate && draft.value.rsvpDeadlineTime
    ? `${draft.value.rsvpDeadlineDate}T${draft.value.rsvpDeadlineTime}` : '';
  return run(async () => {
    const photo = await readPhoto(fields.get('photo')) ?? (fields.has('remove_photo') ? '' : undefined);
    await api(id ? '/events/' + id : '/events', id ? 'PATCH' : 'POST', {
      title, date, time, endDate, endTime, rsvpDeadline, place, note, people, groups: selected, hosts, plusOneEnabled, photo
    });
    dialog.value.close();
    tab.value = 'Feed';
    await updateFeed();
    if (!id && content.value) content.value.scrollTop = 0;
    announce(id ? 'Termin aktualisiert' : 'Termin veröffentlicht');
  }, sheetError);
}

function queueEventChange(id, patch, save, confirmation, failure) {
  const session = eventSession;
  const change = { ...patch, account: me.value.id };
  pendingEventChanges.set(id, change);
  const isLatest = () => pendingEventChanges.get(id) === change;
  const write = (eventWrites.get(id) ?? Promise.resolve()).then(async () => {
    if (session !== eventSession || me.value?.id !== change.account || !isLatest()) return;
    try {
      await save();
      if (session !== eventSession || me.value?.id !== change.account) return;
      // Reads started before the write was acknowledged may carry the old value.
      appliedFeed = requestedFeed + 1;
      confirmedEvents.value = confirmedEvents.value.map(event =>
        event.id === id ? applyEventChange(event, change) : event);
      if (isLatest()) announce(confirmation);
    } catch (problem) {
      if (session !== eventSession || me.value?.id !== change.account || !isLatest()) return;
      error.value = failure + ' ' + problem.message;
    } finally {
      if (isLatest()) {
        pendingEventChanges.delete(id);
        if (session === eventSession && me.value?.id === change.account) void updateFeed().catch(() => {});
      }
    }
  });
  eventWrites.set(id, write);
  void write.then(() => {
    if (eventWrites.get(id) === write) eventWrites.delete(id);
  });
}

function cancelEvent() {
  const id = eventId.value;
  error.value = '';
  dialog.value.close();
  queueEventChange(id, { cancelled: true }, () => api('/events/' + id + '/cancel', 'POST'),
    'Termin abgesagt', 'Der Termin konnte nicht abgesagt werden.');
}

async function saveCarpool(id, selection) {
  const session = eventSession;
  await eventWrites.get(id);
  if (session !== eventSession) throw new Error('Melde dich erneut an.');
  try {
    await api('/events/' + id + '/carpool', 'PUT', selection);
  } finally {
    if (session === eventSession) await updateFeed().catch(() => {});
  }
}

async function updatePlusOne(id, selection, requestId) {
  const path = '/events/' + id + '/plus-one';
  await api(requestId ? path + '/' + requestId : path, requestId ? 'PATCH' : 'POST', selection);
  await updateFeed();
}

async function saveAttendance(event, selection) {
  const session = eventSession;
  let attendance;
  try {
    attendance = await api('/events/' + event.id + '/attendance', 'PUT', selection);
  } catch (problem) {
    if (session === eventSession) void updateFeed().catch(() => {});
    throw problem;
  }
  if (session !== eventSession) return;
  appliedFeed = requestedFeed + 1;
  confirmedEvents.value = confirmedEvents.value.map(row => {
    if (row.id !== event.id || (row.attendance?.revision ?? 0) > attendance.revision) return row;
    const savedGuests = [...new Map([...(row.attendance?.savedGuests ?? []), ...row.guests]
      .filter(guest => attendance.guestIds.includes(guest.id)).map(guest => [guest.id, guest])).values()];
    return { ...row, attendance: { ...attendance, savedGuests } };
  });
  void updateFeed().catch(() => {});
  announce('Anwesenheit gespeichert');
}

function deleteCancelledEvent() {
  const id = eventId.value;
  const session = eventSession;
  return run(async () => {
    await eventWrites.get(id);
    if (session !== eventSession) return;
    if (!sheetEvent.value?.mine || !sheetEvent.value.cancelled) {
      throw new Error('Nur bereits abgesagte Termine können gelöscht werden.');
    }
    await api('/events/' + id, 'DELETE');
    if (session !== eventSession) return;
    appliedFeed = requestedFeed + 1;
    confirmedEvents.value = confirmedEvents.value.filter(event => event.id !== id);
    if (chatId.value === id) {
      chatId.value = null;
      chatOpenedFromOverview.value = false;
    }
    dialog.value.close();
    void updateFeed().catch(() => {});
    if (detailEventId.value === id) await closeEventDetails();
    announce('Termin für alle Beteiligten gelöscht');
  }, sheetError);
}

function rsvp(event, status) {
  if (event.mine || event.cancelled || event.finished || event.status === status) return;
  error.value = '';
  sheetError.value = '';
  queueEventChange(event.id, { status }, () => api('/events/' + event.id + '/rsvp', 'PUT', { status }),
    'Antwort gespeichert · ' + responseLabel(status), 'Die Antwort konnte nicht gespeichert werden.');
}

function moveMonth(step) {
  month.value = month.value.plus({ months: step });
  day.value = '';
}

async function onboardingProfileSaved(updated) {
  if (me.value?.id !== updated.id) return;
  me.value = updated;
  if (updated.onboarding_stage === 'complete' && tab.value === 'Calendar') {
    await nextTick();
    if (me.value?.id === updated.id && tab.value === 'Calendar') void promptCalendarSubscription();
  }
}

async function patchProfile(field, value, id = me.value?.id) {
  if (!id || me.value?.id !== id) return;
  profilePending.value.add(field);
  try {
    const updated = await api('/me', 'PATCH', { [field]: value });
    if (me.value?.id !== id) return;
    me.value[field] = updated[field];
    if (['name', 'photo', 'birthday', 'nicknames'].includes(field)) void updateFeed().catch(() => {});
    return updated[field];
  } finally {
    profilePending.value.delete(field);
  }
}

async function saveProfileField(field, input) {
  const checkbox = input.type === 'checkbox';
  const value = checkbox ? input.checked : input.value.trim();
  if (profilePending.value.has(field)) return;
  const previous = field === 'nicknames' ? (me.value.nicknames || []).join(', ') : (me.value[field] ?? '');
  if (value === previous) {
    if (!checkbox) input.value = value;
    return;
  }
  profileError.value = '';
  try {
    const submitted = field === 'nicknames' ? value.split(',').map(name => name.trim()).filter(Boolean) : value;
    const saved = await patchProfile(field, submitted);
    if (!checkbox && saved !== undefined) input.value = field === 'nicknames' ? saved.join(', ') : (saved ?? '');
    announce('Änderung gespeichert');
  } catch (err) {
    if (checkbox && me.value) input.checked = me.value[field];
    profileError.value = err.message;
  }
}

async function savePushPreference(input) {
  const id = me.value.id;
  const enabled = input.checked;
  pushSetupMessage.value = '';
  const saving = saveProfileField('push_updates', input);
  const setup = enabled ? pushSettings.value?.activate() : null;
  await saving;
  const message = await setup;
  if (message && me.value?.id === id && me.value.push_updates) pushSetupMessage.value = message;
}

function adminMemberChanged(id, admin) {
  if (id === me.value?.id && admin !== undefined) {
    me.value.admin = admin;
    if (!admin && adminSettings.some(({ id }) => id === settingsPage.value)) void showSettings('overview');
  }
}

function resetCalendar() {
  return run(async () => {
    me.value = await api('/me/calendar', 'POST');
    dialog.value.close();
    announce('Neuer Kalenderlink erstellt');
  }, sheetError);
}
</script>

<template>
  <main v-if="showOpening" class="grid h-dvh place-content-center justify-items-center bg-surface px-4 text-ink">
    <div role="status" class="grid justify-items-center">
      <div class="relative w-[min(92vw,610px)] motion-reduce:hidden">
        <img :src="openingGif" alt="" width="660" height="246" class="h-auto w-full"
          @load="startPlaybackTimer" @error="finishIntro">
        <div v-if="openingImageLoaded" aria-hidden="true" class="opening-track">
          <div class="opening-fill" :class="{ 'opening-fill-ready': ready }"
            :style="{ animationDuration: `${openingDuration - 500}ms` }"></div>
        </div>
      </div>
      <span class="mt-3 text-sm">Lago* wird geöffnet</span>
    </div>
    <button v-if="playingIntro && ready" type="button"
      class="mt-4 min-h-11 rounded-xl bg-panel px-4 text-[13px] font-medium text-muted hover:bg-control hover:text-ink"
      @click="finishIntro">Überspringen</button>
  </main>
  <div v-else v-horizontal-swipe="edgeBack"
    class="fixed inset-x-0 top-0 grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-clip"
    :class="{ 'feed-scroll-fade': me?.approved && tab === 'Feed' && !fullPage }">
    <header class="relative isolate overflow-hidden border-b border-line bg-surface">
      <img v-if="!settingsOpen" :src="headerGif" alt="" width="660" height="246"
        class="pointer-events-none absolute inset-0 -z-10 h-full w-full object-cover object-[center_65%] opacity-30 motion-reduce:hidden">
      <div v-if="settingsOpen" class="app-header-content mx-auto grid w-full grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 page-gutter pb-2"
        :class="settingsPage === 'overview' ? 'max-w-[960px]' : 'max-w-[580px]'">
        <AppButton variant="plain" class="!px-0" aria-label="Zurück"
          @click="backFromSettings"><Icon name="prev" /></AppButton>
        <h1 ref="settingsHeading" data-install-focus tabindex="-1" class="m-0 text-center text-[clamp(18px,5.7vw,25px)]">{{ settingsTitles[settingsPage] }}</h1>
      </div>
      <div v-else class="app-header-content mx-auto w-full page-gutter flex items-center justify-between pb-2 [&_button]:flex [&_button]:items-center [&_button]:gap-[5px]"
        :class="widePage ? 'max-w-[960px]' : 'max-w-[580px]'">
        <span data-install-focus tabindex="-1" class="min-w-0 wrap-anywhere text-[25px] font-[780] tracking-[-.04em]">
          <img v-if="!crewDetailPage && headerTitle === 'Lago Nostre'" src="/lago-wordmark.png?v=3" alt="Lago Nostre"
            width="126" height="40" class="block h-[40px] w-auto max-w-full object-contain object-left">
          <template v-else>{{ crewDetailPage ? activeCrew.name : headerTitle }}</template>
        </span>
        <button v-if="crewDetailPage" type="button"
          class="ms-3 min-h-11 shrink-0 text-sm text-muted underline decoration-current/50 underline-offset-2 hover:decoration-current"
          :aria-pressed="crewShowingMembers" @click="crewShowingMembers = !crewShowingMembers">
          {{ crewMembers.length }} {{ crewMembers.length === 1 ? 'Mitglied' : 'Mitglieder' }}
        </button>
        <template v-else-if="me?.approved && tab === 'Profile'">
          <AppButton v-if="!settingsOpen && !memberProfile" ref="settingsButton" variant="icon" class="justify-center"
            aria-label="Einstellungen" title="Einstellungen" @click="showSettings('overview')">
            <i class="fa-solid fa-bars" aria-hidden="true">
              <svg class="block h-5 w-[17.5px] fill-current" viewBox="0 0 448 512">
                <rect y="64" width="448" height="64" rx="32" />
                <rect y="224" width="448" height="64" rx="32" />
                <rect y="384" width="448" height="64" rx="32" />
              </svg>
            </i>
          </AppButton>
        </template>
        <AppButton v-else-if="!resetScreen && me?.approved && !fullPage" variant="primary" :disabled="busy" @click="editEvent()"><Icon name="plus" /> Neuer Termin</AppButton>
      </div>
    </header>

    <main ref="content" v-horizontal-swipe="mainSwipe" class="overflow-auto overscroll-contain"
      :style="{
        transform: edgeBackOffset ? 'translateX(' + edgeBackOffset + 'px)' : undefined,
        paddingBottom: chatKeyboardPadding ?? undefined
      }"
      :class="[
        edgeBackOffset ? 'shadow-xl' : 'motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out',
        mainSwipe && '[touch-action:pan-y_pinch-zoom]',
        !crewMapPage && (fullPage ? 'pt-[19px] pb-[max(28px,env(safe-area-inset-bottom))]' : 'pt-[19px] pb-7')
      ]">
      <div class="mx-auto w-full" :class="crewMapPage ? 'flex h-full flex-col' : [
        'page-gutter',
        (displayedProfile || (tab === 'Chat' && chatEvent && !fullPage)) && 'h-full',
        widePage ? 'max-w-[960px]' : 'max-w-[580px]'
      ]">
        <p v-if="error" class="mb-3.5 rounded-xl bg-danger-wash px-4 py-3.5 text-sm leading-[1.45] text-danger" role="alert">{{ error }}</p>
        <p v-if="!ready" class="text-[13px] leading-[1.4] text-muted" role="status">Lago* wird geöffnet</p>

        <section v-else-if="resetScreen" class="mx-auto mt-[clamp(20px,7vh,80px)] max-w-[420px]">
          <h1>{{ resetScreen === 'confirm' ? 'Neues Passwort setzen' : 'Passwort zurücksetzen' }}</h1>
          <form v-if="resetScreen === 'request'" @submit.prevent="requestPasswordReset">
            <p class="mt-0 mb-5 text-sm leading-[1.45] text-muted">Gib die E-Mail-Adresse deines Kontos ein. Wir senden dir einen Link zum Zurücksetzen.</p>
            <FormField>E-Mail-Adresse<input v-model="resetEmail" type="email" autocomplete="username" maxlength="254" required></FormField>
            <AppButton variant="primary" :disabled="busy" type="submit">Link anfordern</AppButton>
          </form>
          <p v-else-if="resetScreen === 'sent'" class="mt-0 mb-5 text-sm leading-[1.45] text-muted" role="status">
            Falls zu dieser E-Mail-Adresse ein Konto besteht, erhältst du einen Link. Prüfe auch deinen Spam-Ordner.
          </p>
          <template v-else>
            <form @submit.prevent="confirmPasswordReset($event.currentTarget)">
              <FormField>Neues Passwort<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></FormField>
              <FormField>Passwort wiederholen<input name="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></FormField>
              <p class="text-[13px] leading-[1.4] text-muted">Verwende mindestens 12 Zeichen.</p>
              <AppButton variant="primary" :disabled="busy" type="submit">Passwort speichern</AppButton>
            </form>
            <AppButton variant="plain" class="mt-2.5 !px-0" :disabled="busy" @click="openPasswordReset()">Neuen Link anfordern</AppButton>
          </template>
          <div>
            <AppButton variant="plain" class="mt-2.5 !px-0" :disabled="busy" @click="closePasswordReset">
              {{ me ? 'Zurück zu Lago Nostre' : 'Zurück zur Anmeldung' }}
            </AppButton>
          </div>
        </section>

        <section v-else-if="!me" class="mx-auto mt-[clamp(20px,7vh,80px)] max-w-[420px]">
          <h1>{{ signingUp ? 'Bei Lago Nostre registrieren' : 'Willkommen bei Lago Nostre' }}</h1>
          <p class="mt-0 mb-5 text-sm leading-[1.45] text-muted">{{ signingUp ? 'Die Administration prüft dein Konto vor der Freigabe.' : 'Melde dich an, um mit der Lago-Gruppe Pläne zu machen.' }}</p>
          <p v-if="resetNotice" role="status" class="mb-5 text-sm leading-[1.45]">{{ resetNotice }}</p>
          <form @submit.prevent="authenticate($event.currentTarget)">
            <FormField v-if="signingUp">Anzeigename<input name="name" autocomplete="nickname" maxlength="35" required></FormField>
            <FormField>E-Mail-Adresse<input name="email" :type="localSignIn && !signingUp ? 'text' : 'email'"
              inputmode="email" autocomplete="username" maxlength="254" required></FormField>
            <FormField>Passwort<input name="password" type="password" :autocomplete="signingUp ? 'new-password' : 'current-password'"
              :minlength="signingUp ? 12 : undefined" maxlength="128" required></FormField>
            <p v-if="signingUp" class="text-[13px] leading-[1.4] text-muted">Verwende mindestens 12 Zeichen.</p>
            <AppButton variant="primary" :disabled="busy" type="submit">{{ signingUp ? 'Konto erstellen' : 'Anmelden' }}</AppButton>
            <AppButton v-if="!signingUp" variant="plain" class="ml-3" :disabled="busy"
              @click="openPasswordReset($event.currentTarget.form.elements.email.value)">Passwort vergessen?</AppButton>
          </form>
          <AppButton variant="plain" class="mt-2.5 !px-0" @click="signingUp = !signingUp; error = ''; resetNotice = ''">
            {{ signingUp ? 'Zurück zur Anmeldung' : 'Konto erstellen' }}
          </AppButton>
        </section>

        <section v-else-if="!me.approved" class="mx-auto mt-[clamp(20px,7vh,80px)] max-w-[420px]">
          <h1>Freigabe ausstehend</h1>
          <p class="mt-0 mb-5 text-sm leading-[1.45] text-muted">Dein Konto ist erstellt, {{ me.name }}. Sobald die Administration es freigibt, kannst du die Termine sehen.</p>
          <div class="flex flex-wrap items-center gap-2">
            <AppButton variant="primary" :disabled="busy" @click="run(async () => { await loadAccount(); await openLinkTarget(); })">Freigabe prüfen</AppButton>
            <AppButton variant="plain" :disabled="busy" @click="signOut">Abmelden</AppButton>
            <AppButton v-if="!me.owner" variant="danger-plain" :disabled="busy" @click="openSheet('delete-account')">Konto löschen</AppButton>
          </div>
        </section>

        <MemberProfile v-else-if="displayedProfile && (memberProfile || detailEventId === null)" :person="displayedProfile" :events="events" v-model:selected-tab="profileTab"
          :crew-enabled="crewEnabled" :own="!memberProfile" :label-date="labelDate" :points="memberPoints" @back="closeMember" @open="openChat" />

        <template v-else-if="detailEventId !== null">
          <AppButton variant="plain" class="mb-2 !pl-0" @click="closeEventDetails"><Icon name="prev" /> Zurück</AppButton>
          <article v-if="detailEvent" class="grid min-w-0 gap-4">
            <EventDetails :event="detailEvent" :busy="busy" :label-date="labelDate" :response-label="responseLabel"
              :member-id="me.id" :save-carpool="selection => saveCarpool(detailEvent.id, selection)"
              :save-attendance="selection => saveAttendance(detailEvent, selection)"
              @profile="showMember" @edit="editEvent(detailEvent)" @cancel="confirmCancel(detailEvent)"
              @remove="confirmEventDeletion(detailEvent)" @respond="rsvp(detailEvent, $event)">
              <template v-if="detailEvent.plusOneOpen" #plus-one>
                <EventPlusOne :key="detailEvent.id" :event="detailEvent"
                  :load-members="() => api('/events/' + detailEvent.id + '/plus-one/members')"
                  :save="(selection, requestId) => updatePlusOne(detailEvent.id, selection, requestId)" />
              </template>
              <template v-if="crewEnabled" #attendance>
                <EventScoring v-if="detailEvent.mine && detailEvent.finished && !detailEvent.cancelled"
                  :key="detailEvent.id" :event-id="detailEvent.id" :api="api" />
              </template>
              <template #header>
                <header class="flex items-start justify-between gap-2">
                  <h1 ref="detailHeading" tabindex="-1" class="m-0 min-w-0 pt-1 text-[23px] wrap-anywhere">{{ detailEvent.title }}</h1>
                  <EventHeaderActions :key="detailEvent.id" :event="detailEvent" @chat="openChatFromDetails(detailEvent)" />
                </header>
              </template>
            </EventDetails>
            <p v-if="crewEnabled && !detailEvent.cancelled && detailEvent.finished && detailEvent.race_award != null" class="panel-inset m-0 text-sm text-muted">
              Deine Crew-Punkte für diesen Termin: {{ detailEvent.race_award > 0 ? '+' : '' }}{{ detailEvent.race_award }}
            </p>
          </article>
          <p v-else role="status" class="text-sm text-muted">Dieser Termin ist nicht mehr verfügbar.</p>
        </template>
        <template v-else-if="tab === 'Feed'">
          <p v-if="!upcomingEvents.length" class="rounded-xl bg-wash px-4 py-3.5 text-sm leading-[1.45] text-on-wash">Keine laufenden oder kommenden Termine.</p>
          <EventCard v-for="event in upcomingEvents" :id="`overview-event-${event.id}`" :key="event.id" :event="event" :label-date="labelDate"
            @open="openEventDetails" @respond="rsvp" @profile="showHost" />
        </template>

        <template v-else-if="tab === 'Chat'">
          <section v-if="!chatEvent">
            <p v-if="!inbox.length" class="text-sm text-muted">Sobald du zu einem Termin eingeladen bist oder selbst einen erstellst, erscheint hier der Chat.</p>
            <button v-for="event in inbox" :key="event.id" class="flex min-h-20 w-full items-center gap-3 border-b border-line py-3 text-left" @click="openChat(event)">
              <img v-if="event.photo" :src="event.photo" alt="" class="size-12 shrink-0 rounded-xl object-cover">
              <span v-else class="grid size-12 shrink-0 place-content-center rounded-xl bg-panel text-center leading-tight"><strong>{{ event.date.slice(8) }}</strong><small>{{ labelDate(event.date, { month: 'short' }) }}</small></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate" :class="unreadActivity(event) ? 'font-bold' : 'font-normal'">{{ event.title }}</span>
                <small class="block truncate text-muted">
                  <template v-if="latestReaction(event)"><span :style="{ color: memberColor(latestReaction(event).sender_id) }">{{ latestReaction(event).sender }}</span> reagierte mit {{ latestReaction(event).emoji }}</template>
                  <template v-else-if="event.latest_message"><span :style="{ color: memberColor(event.latest_message.sender_id) }">{{ event.latest_message.sender }}</span>: {{ event.latest_message.body }}</template>
                  <template v-else>Noch keine Nachrichten</template>
                </small>
              </span>
              <UnreadBadge :count="unreadActivity(event)" /><Icon name="next" />
            </button>
          </section>
        </template>

        <template v-else-if="tab === 'Calendar'">
          <div class="mb-2 flex items-center justify-between gap-2 [&_h2]:flex-1 [&_h2]:text-lg [&_h2]:font-bold">
            <h2 aria-live="polite">{{ month.setLocale(locale).toFormat('MMMM yyyy') }}</h2>
            <AppButton variant="soft" @click="selectToday">Heute</AppButton>
            <AppButton variant="soft" class="w-11 shrink-0 px-0!" aria-label="Vorheriger Monat" @click="moveMonth(-1)"><Icon name="prev" /></AppButton>
            <AppButton variant="soft" class="w-11 shrink-0 px-0!" aria-label="Nächster Monat" @click="moveMonth(1)"><Icon name="next" /></AppButton>
          </div>
          <div class="lago-month" aria-label="Tage des Monats">
            <span v-for="weekday in weekdays" :key="weekday" class="weekday">{{ weekday }}</span>
            <span v-for="index in month.weekday - 1" :key="'blank' + index" aria-hidden="true"></span>
            <button v-for="entry in visibleDays" :key="entry.date" class="month-day" :aria-pressed="day === entry.date"
              :aria-current="entry.date === currentDate ? 'date' : undefined"
              :aria-label="labelDate(entry.date) + (entry.date === currentDate ? ', heute' : '') + ', ' + entry.events.length + (entry.events.length === 1 ? ' Eintrag' : ' Einträge')"
              @click="day = day === entry.date ? '' : entry.date">
              <span class="day-number">{{ entry.number }}</span>
              <span v-for="event in entry.events.slice(0, 2)" :key="event.id" class="month-chip"
                :class="{ hosted: event.mine, cancelled: event.cancelled }" :title="event.title">{{ event.title }}</span>
              <small v-if="entry.events.length > 2" class="month-more">+{{ entry.events.length - 2 }}</small>
            </button>
          </div>
          <h2 class="mt-6 mb-2 text-[17px] font-bold tracking-[-.02em]">{{ day ? labelDate(day) : 'Diesen Monat' }}</h2>
          <button v-for="event in calendarEvents" :key="event.id" class="flex min-h-[62px] w-full items-center gap-[11px] border-b border-line py-2 text-left [&_svg]:size-[15px]" @click="event.birthday ? showMember(event.member) : openChat(event)">
            <AppAvatar v-if="event.birthday" :name="event.member.name" :photo="event.member.photo" />
            <img v-else-if="event.photo" class="size-12 rounded-[10px] bg-wash object-cover" :src="event.photo" alt="">
            <span v-else class="grid size-12 shrink-0 place-content-center rounded-xl bg-panel text-center leading-tight"><strong>{{ event.date.slice(8) }}</strong><small>{{ labelDate(event.date, { month: 'short' }) }}</small></span>
            <span class="min-w-0 flex-1 [&_strong]:block [&_strong]:wrap-anywhere [&_small]:mt-1 [&_small]:block [&_small]:text-xs [&_small]:text-muted [&_small]:wrap-anywhere"><strong>{{ event.title }}</strong><small>{{ labelDate(event.date) }} · {{ event.birthday ? 'Mitgliederprofil öffnen' : `${event.time} · ${event.cancelled ? 'Abgesagt' : event.mine ? 'Von dir organisiert' : responseLabel(event.status)}` }}</small></span>
            <template v-if="!event.birthday"><UnreadBadge :count="unreadActivity(event)" /></template><Icon name="next" />
          </button>
          <p v-if="!calendarEvents.length" class="text-[13px] leading-[1.4] text-muted">{{ day ? 'Keine Termine an diesem Tag.' : 'Keine Termine in diesem Monat.' }}</p>
        </template>

        <template v-else-if="crewEnabled && tab === 'Crew'">
          <Crew ref="crewView" :api="api" :admin="me?.admin" @cover="setCrewCover" v-model:show-members="crewShowingMembers" :groups="crewRoster?.groups" :group-id="activeCrewId" :members="crewMembers"
            :viewer-id="me?.id"
            :loading="!crewRoster && !error" :unavailable="!crewRoster && !!error"
            :scroll-root="content" @select="selectCrew" @open="showMember" @race-season-change="refreshCrewRace" />
        </template>

        <template v-else>
          <div v-if="settingsPage === 'overview'" class="grid gap-4">
            <div class="overflow-hidden rounded-2xl border border-line bg-panel">
              <SettingsRow :label="me.name" description="Profil bearbeiten" @click="showSettings('profile')">
                <AppAvatar :name="me.name" :photo="me.photo" />
              </SettingsRow>
            </div>
            <div class="grid items-start gap-4" :class="{ 'md:grid-cols-2': me.admin }">
              <section class="overflow-hidden rounded-2xl border border-line bg-panel">
                <h2 class="m-0 border-b border-line panel-inset py-2.5 text-sm font-bold">Persönlich</h2>
                <div class="divide-y divide-line">
                  <SettingsRow v-for="row in personalSettings" :key="row.id" :label="row.label" :description="row.description" :icon="row.icon" @click="showSettings(row.id)" />
                </div>
              </section>
              <section v-if="me.admin" class="overflow-hidden rounded-2xl border border-line bg-panel">
                <h2 class="m-0 border-b border-line panel-inset py-2.5 text-sm font-bold">Verwaltung</h2>
                <div class="divide-y divide-line">
                  <SettingsRow v-for="row in adminSettings" :key="row.id" :label="row.label" :description="row.description" :icon="row.icon" @click="showSettings(row.id)" />
                </div>
              </section>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <AppButton variant="danger-plain" :disabled="busy" @click="openSheet('sign-out')">Abmelden</AppButton>
              <AppButton v-if="!me.owner" variant="danger-plain" :disabled="busy" @click="openSheet('delete-account')">Konto löschen</AppButton>
            </div>
          </div>

          <section v-else-if="settingsPage === 'profile'" class="rounded-2xl border border-line bg-panel px-4 pb-4">
            <div class="my-5 flex items-center gap-3.5">
              <button type="button" class="rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-3 disabled:cursor-default" aria-label="Profilfoto ändern" title="Profilfoto ändern" :disabled="busy" @click="profilePhoto?.choosePhoto()">
                <AppAvatar :name="me.name" :photo="me.photo" large />
              </button>
              <strong>{{ me.name }}</strong>
            </div>
            <FormField>Anzeigename
              <input :value="me.name" :readonly="profilePending.has('name')" maxlength="35" required
                @blur="saveProfileField('name', $event.currentTarget)" @keydown.enter.prevent="$event.currentTarget.blur()">
            </FormField>
            <template v-if="crewEnabled">
              <FormField>Geburtstag
                <input type="date" autocomplete="bday" class="box-border max-w-full appearance-none" :max="today().toISODate()" :value="me.birthday || ''"
                  :class="{ 'birthday-date-hint': !me.birthday }" :readonly="profilePending.has('birthday')" @blur="saveProfileField('birthday', $event.currentTarget)">
              </FormField>
              <FormField>Spitznamen
                <input type="text" maxlength="738" :value="(me.nicknames || []).join(', ')" placeholder="Mehrere Spitznamen mit Komma trennen"
                  :readonly="profilePending.has('nicknames')" @blur="saveProfileField('nicknames', $event.currentTarget)" @keydown.enter.prevent="$event.currentTarget.blur()">
              </FormField>
              <CrewHome :key="me.id" :api="api" />
            </template>
            <ProfilePhoto ref="profilePhoto" :photo="me.photo" :account-id="me.id" :save="(value, id) => patchProfile('photo', value, id)"
              @saved="announce('Profilfoto aktualisiert')" />
            <p v-if="profileError" class="mt-2 text-sm text-danger" role="alert">{{ profileError }}</p>
          </section>

          <section v-else-if="settingsPage === 'notifications'" class="divide-y divide-line rounded-2xl border border-line bg-panel">
            <label class="flex min-h-16 cursor-pointer items-center justify-between gap-4 p-4">
              <span><strong class="block text-sm">Push für dieses Konto</strong><small class="text-muted">Termine und Einladungen</small></span>
              <input type="checkbox" role="switch" class="settings-switch" :checked="me.push_updates" :disabled="profilePending.has('push_updates')"
                @change="savePushPreference($event.currentTarget)">
            </label>
            <label class="flex min-h-16 cursor-pointer items-center justify-between gap-4 p-4">
              <span><strong class="block text-sm">E-Mail (geplant)</strong><small class="text-muted">Künftige Zustellung per E-Mail</small></span>
              <input type="checkbox" role="switch" class="settings-switch" :checked="me.email_updates" :disabled="profilePending.has('email_updates')"
                @change="saveProfileField('email_updates', $event.currentTarget)">
            </label>
            <p v-if="pushSetupMessage && me.push_updates" class="m-0 p-4 text-sm text-muted" role="status">{{ pushSetupMessage }}</p>
            <p v-if="profileError" class="m-0 p-4 text-sm text-danger" role="alert">{{ profileError }}</p>
          </section>

          <CalendarSubscription v-else-if="settingsPage === 'calendar'" :url="calendarUrl" settings>
            <AppButton variant="danger-plain" class="!px-0" :disabled="busy" @click="openSheet('reset-calendar')">Link zurücksetzen</AppButton>
          </CalendarSubscription>

          <section v-else-if="settingsPage === 'install'" class="rounded-2xl border border-line bg-panel p-4">
            <InstallSettings @install="installApp.open()" />
          </section>

          <section v-else-if="me.admin && (settingsPage === 'admin' || settingsPage === 'groups')"
            class="rounded-2xl border border-line bg-panel p-4">
            <AdminSettings :key="settingsPage" :view="settingsPage" :api="api" :crew-enabled="crewEnabled" @member-change="adminMemberChanged" />
          </section>
        </template>
        <EventChat v-if="ready && me?.approved && tab === 'Chat' && chatEvent" v-show="!fullPage" :key="me.id + '-' + chatEvent.id" :event="chatEvent" :me="me" :api="api" :details-open="fullPage || modalOpen"
          :back-label="chatOpenedFromOverview ? 'Zurück zu den Termindetails' : 'Alle Chats'"
          @back="closeChat" @swipe="swipeToChatInbox" @details="showEvent(chatEvent)" />
      </div>
    </main>

    <nav v-if="!resetScreen && me?.approved && !fullPage && chatKeyboardPadding === null" class="border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]" aria-label="Hauptnavigation">
      <div class="mx-auto w-full max-w-[580px] page-gutter flex min-h-[68px] items-center justify-around">
        <AppTab v-for="(label, name) in availableTabs" :key="name" :active="tab === name" :icon="name.toLowerCase()"
          :unread-count="name === 'Chat' ? unreadChatCount : undefined"
          @click="tab = name; if (name === 'Chat') showChatInbox(); if (name === 'Profile') { settingsPage = null; memberProfile = null; profileOrigins.length = 0; }">{{ label }}</AppTab>
      </div>
    </nav>

    <AppSheet ref="dialog" @close="modalOpen = false" :vertical-scroll-only="sheet === 'editor'" :lock-dismiss="sheet === 'delete-account' && busy">
      <template #title>{{ sheet === 'delete-account' ? 'Konto endgültig löschen?' : sheet === 'delete-event' ? 'Für alle Beteiligten löschen?'
          : sheet === 'editor' ? (draft?.id ? 'Termin bearbeiten' : 'Neuer Termin')
          : sheet === 'subscribe-calendar' ? 'Lago zum eigenen Kalender hinzufügen?' : sheet === 'sign-out' ? 'Von Lago abmelden?' : sheet === 'reset-calendar' ? 'Kalenderlink zurücksetzen?' : 'Diesen Termin absagen?' }}</template>
      <p v-if="sheetError" class="mb-3.5 rounded-xl bg-danger-wash px-4 py-3.5 text-sm leading-[1.45] text-danger" role="alert">{{ sheetError }}</p>

      <form v-if="sheet === 'editor' && draft" @submit.prevent="saveEvent($event.currentTarget)">
        <FormField>Titel des Termins<input v-model="draft.title" maxlength="75" required placeholder="Abendessen am Samstag"></FormField>
        <div class="my-3 grid grid-cols-2 gap-x-3 gap-y-3 [&>label]:m-0 [&>label]:min-w-0 [&_input]:appearance-none">
          <FormField>Startdatum<input :value="draft.date" type="date" required @input="changeStartDate($event.target.value)"></FormField>
          <TimeField v-model="draft.time" label="Startzeit" required />
          <FormField>Enddatum<input v-model="draft.endDate" :min="draft.date" type="date" required></FormField>
          <TimeField v-model="draft.endTime" label="Endzeit" required />
        </div>
        <details v-if="editorChoices === 'ready'" class="my-2.5">
          <summary class="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px] font-bold">
            <span>Gastgeber</span><span class="flex items-center gap-1.5 font-semibold text-muted">{{ draft.hosts.length }} ausgewählt<Icon name="next" class="size-4 rotate-90" /></span>
          </summary>
          <div class="-mt-1">
            <FormField v-for="person in members" :key="person.id" checkbox><input v-model="draft.hosts" type="checkbox" :value="person.id" :disabled="!draft.id && person.id === me.id"> {{ person.name }}<span v-if="person.id === me.id" class="ml-auto text-xs text-muted">Du</span></FormField>
          </div>
          <p class="my-1.5 text-[13px] leading-[1.4] text-muted">Alle ausgewählten Gastgeber können den Termin bearbeiten und absagen.</p>
        </details>
        <FormField checkbox class="my-2.5"><input :checked="draft.rsvpDeadlineEnabled" type="checkbox" @change="toggleRsvpDeadline($event.target.checked)"> Antwort erbeten</FormField>
        <div v-if="draft.rsvpDeadlineEnabled" class="my-3 grid grid-cols-2 gap-x-3 gap-y-3 [&>label]:m-0 [&>label]:min-w-0 [&_input]:appearance-none">
          <FormField>Datum<input v-model="draft.rsvpDeadlineDate" type="date" required :max="draft.date"></FormField>
          <TimeField v-model="draft.rsvpDeadlineTime" label="Uhrzeit" required :max="draft.rsvpDeadlineDate === draft.date ? draft.time : undefined" />
        </div>
        <p v-if="draft.rsvpDeadlineEnabled" class="-mt-1 text-[13px] leading-[1.4] text-muted">Auch nach diesem Zeitpunkt können Gäste noch antworten.</p>
        <FormField>Ort <input v-model="draft.place" maxlength="80" placeholder="Ort hinzufügen"></FormField>
        <FormField>Notizen<textarea v-model="draft.note" maxlength="350" rows="2" placeholder="Was sollen die Gäste wissen?"></textarea></FormField>
        <ImageSelector :key="draft.id ?? 'new'" :photo="draft.photo" />
        <FormField v-if="draft.photo" checkbox><input name="remove_photo" type="checkbox"> Titelbild entfernen</FormField>
        <fieldset v-if="editorChoices === 'ready' && inviteGroups.length">
          <legend>Gruppen einladen</legend>
          <div v-for="(group, index) in inviteGroups" :key="group.id">
            <div class="flex items-center">
              <FormField checkbox class="flex-1"><input v-model="draft.groups" type="checkbox" :value="group.id"> {{ group.name }}</FormField>
              <AppButton variant="plain" class="w-11" :aria-label="`Mitglieder von ${group.name}`"
                :aria-expanded="expandedGroup === group.id" :aria-controls="`group-roster-${index}`"
                @click="expandedGroup = expandedGroup === group.id ? null : group.id">
                <Icon name="next" :class="{ 'rotate-90': expandedGroup === group.id }" />
              </AppButton>
            </div>
            <ul v-show="expandedGroup === group.id" :id="`group-roster-${index}`" :aria-label="`Mitglieder von ${group.name}`"
              class="space-y-1 pb-2 pl-7 text-[13px] text-muted">
              <template v-if="expandedGroup === group.id">
                <li v-for="person in expandedMembers" :key="person.id">{{ person.name }}</li>
              </template>
            </ul>
          </div>
        </fieldset>
        <fieldset v-if="editorChoices === 'ready' && individualInvitees.length">
          <legend>Personen einladen</legend>
          <FormField v-for="person in individualInvitees" :key="person.id" checkbox><input v-model="draft.people" type="checkbox" :value="person.id"> {{ person.name }}</FormField>
        </fieldset>
        <fieldset class="bg-panel">
          <FormField checkbox><input v-model="draft.plusOneEnabled" type="checkbox"> Plus eins willkommen</FormField>
        </fieldset>
        <p v-if="editorChoices === 'loading'" role="status" class="text-sm text-muted">Gastgeber und Einladungsoptionen werden geladen…</p>
        <AppButton v-else-if="editorChoices === 'failed'" variant="soft" @click="loadEditorChoices">Einladungsoptionen erneut laden</AppButton>
        <AppButton variant="primary" class="mt-2 w-full" :disabled="busy || editorChoices !== 'ready' || !draft.hosts.length" type="submit">{{ draft.id ? 'Termin speichern' : 'Termin veröffentlichen' }}</AppButton>
      </form>

      <template v-else-if="sheet === 'cancel'">
        <p>Die Gäste sehen, dass der Termin abgesagt wurde. In persönlichen Kalenderabos wird er entfernt.</p>
        <div class="flex flex-wrap items-center gap-2">
          <AppButton variant="soft" :disabled="busy" @click="dialog.close()">Termin beibehalten</AppButton>
          <AppButton variant="danger"  :disabled="busy" @click="cancelEvent">Termin absagen</AppButton>
        </div>
      </template>

      <template v-else-if="sheet === 'delete-event'">
        <p>«{{ sheetEvent?.title }}» wird zusammen mit dem Chat und allen Antworten endgültig für Gastgeber und Eingeladene gelöscht.</p>
        <div class="flex flex-wrap items-center gap-2">
          <AppButton variant="soft" :disabled="busy" @click="dialog.close()">Abbrechen</AppButton>
          <AppButton variant="danger" :disabled="busy || !sheetEvent?.mine || !sheetEvent.cancelled" @click="deleteCancelledEvent">Für alle löschen</AppButton>
        </div>
      </template>

      <CalendarSubscription v-else-if="sheet === 'subscribe-calendar'" :url="calendarUrl">
        <AppButton variant="plain" @click="dialog.close()">Später</AppButton>
      </CalendarSubscription>

      <form v-else-if="sheet === 'delete-account' && modalOpen" @submit.prevent="deleteAccount($event.currentTarget)">
        <p>Dein Profil, deine Crew-Punkte, Antworten, Fahrgemeinschaften und Chatnachrichten werden unwiderruflich gelöscht.</p>
        <p>Termine, die du alleine organisierst, werden für alle gelöscht. Gemeinsame Termine bleiben bei den anderen Gastgebern bestehen. Deine E-Mail-Adresse wird wieder frei.</p>
        <FormField>Aktuelles Passwort
          <input name="password" type="password" autocomplete="current-password" maxlength="128" :disabled="busy" required>
        </FormField>
        <div class="flex flex-wrap items-center gap-2">
          <AppButton variant="soft" :disabled="busy" @click="dialog.close()">Abbrechen</AppButton>
          <AppButton variant="danger" type="submit" :disabled="busy">{{ busy ? 'Wird gelöscht…' : 'Konto endgültig löschen' }}</AppButton>
        </div>
      </form>

      <template v-else-if="sheet === 'sign-out'">
        <p>Du kannst dich jederzeit wieder anmelden.</p>
        <div class="flex flex-wrap gap-2">
          <AppButton variant="plain" :disabled="busy" @click="dialog.close()">Abbrechen</AppButton>
          <AppButton variant="danger" :disabled="busy" @click="signOut">Abmelden</AppButton>
        </div>
      </template>

      <template v-else-if="sheet === 'reset-calendar'">
        <p>Der alte Link wird ungültig. Füge danach den neuen Link in deiner Kalender-App hinzu.</p>
        <AppButton variant="primary" :disabled="busy" @click="resetCalendar">Kalenderlink zurücksetzen</AppButton>
      </template>
    </AppSheet>
    <div class="pointer-events-none fixed bottom-[calc(79px+env(safe-area-inset-bottom))] left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-[20px] bg-ink px-[15px] py-[9px] text-[13px] font-bold text-surface empty:p-0" role="status">{{ notice }}</div>
  </div>
  <PushSettings v-if="me?.approved" ref="pushSettings" :key="me.id" @occupied="pushOccupied = $event" @install-blocked="pushInstallBlocked = $event" :account-id="me.id" :enabled="me.push_updates" />
  <Onboarding v-if="ready && onboardingActive" :key="me.id" :account="me" :api="api" :app-error="error"
    :eligible="onboardingEligible" :save-photo="(value, id) => patchProfile('photo', value, id)"
    @account="onboardingProfileSaved"
    @signout="signOut" />
  <WhatsNew v-if="me?.approved" :key="me.id" :account-id="me.id" :eligible="whatsNewEligible" />
  <InstallApp ref="installApp" :eligible="ready && !!me?.approved && !onboardingActive && !showOpening && !busy && !error && !pushInstallBlocked && !modalOpen && !fullPage && !requestedMembers && !resetScreen && tab === 'Feed'" />
</template>

<style scoped>
.opening-track {
  /* Overlap the white border to cover the GIF’s antialiased inner edge. */
  position: absolute;
  left: calc(100% * 15 / 660);
  top: calc(100% * 222 / 246);
  width: calc(100% * 630 / 660);
  height: calc(100% * 9 / 246);
  overflow: hidden;
}

.opening-fill {
  height: 100%;
  max-width: 90%;
  background: #faf8e9;
  animation: opening-fill linear both;
  transition: max-width 150ms ease-out;
}

.opening-fill-ready {
  max-width: 100%;
}

@keyframes opening-fill {
  from { width: 0; }
  to { width: 100%; }
}
</style>
