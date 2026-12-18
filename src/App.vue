<script setup>
import { memberColor } from './member-color.js';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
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
import InstallSettings from './components/InstallSettings.vue';
import SettingsRow from './components/SettingsRow.vue';
import PushSettings from './components/PushSettings.vue';
import CalendarSubscription from './components/CalendarSubscription.vue';
import AppButton from './components/ui/AppButton.vue';
import AppSheet from './components/ui/AppSheet.vue';
import AppTab from './components/ui/AppTab.vue';
import AppAvatar from './components/ui/AppAvatar.vue';
import FormField from './components/ui/FormField.vue';
import EventChat from './components/EventChat.vue';
import UnreadBadge from './components/UnreadBadge.vue';
import EventCard from './components/events/EventCard.vue';
import RsvpControls from './components/events/RsvpControls.vue';
import Crew from './components/Crew.vue';

const installApp = ref(null);
const pushOccupied = ref(true);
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
const notificationParams = new URLSearchParams(location.search);
const requestedEvent = Number(notificationParams.get('event'));
let requestedMembers = notificationParams.get('view') === 'members';
let requestedRace = notificationParams.get('view') === 'race';
let firstOpening = true;
try {
  firstOpening = !sessionStorage.getItem('lago.opened');
  sessionStorage.setItem('lago.opened', '1');
} catch { /* Storage can be unavailable in private browsing. */ }

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const playingIntro = ref(firstOpening && !requestedEvent && !requestedMembers && !requestedRace && !reducedMotion.matches);
const slowStartup = ref(false);
const showOpening = computed(() => playingIntro.value || (!ready.value && slowStartup.value));
let playbackTimer;
let loadingTimer;

function finishIntro() {
  clearTimeout(playbackTimer);
  playingIntro.value = false;
}

function startPlaybackTimer() {
  if (playingIntro.value) playbackTimer = setTimeout(finishIntro, 16500);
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
const tab = ref('Feed');
const headerTitle = computed(() => me.value?.approved && ['Calendar', 'Crew', 'Profile'].includes(tab.value) ? tabs[tab.value] : 'Lago Nostre');
const events = ref([]);
const unreadChatCount = computed(() => events.value.reduce((total, event) => total + (event.unread ?? 0), 0));
const chatId = ref(null);
const chatEvent = computed(() => events.value.find(event => event.id === chatId.value));
const inbox = computed(() => [...events.value].sort((a, b) =>
  (b.latest_message?.id ?? 0) - (a.latest_message?.id ?? 0) || b.id - a.id));
const modalOpen = ref(false);
function openChat(event) {
  memberProfile.value = null;
  profileOrigins.length = 0;
  chatId.value = event.id;
  tab.value = 'Chat';
}
const memberProfile = ref(null);
const profileTab = ref('all');
const settingsPage = ref(null);
const settingsOpen = computed(() => settingsPage.value !== null);
const displayedProfile = computed(() => memberProfile.value ?? (tab.value === 'Profile' && !settingsOpen.value ? me.value : null));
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

async function showMember(person) {
  profileOrigins.push({ profile: memberProfile.value, tab: profileTab.value, scroll: content.value?.scrollTop ?? 0, eventId: eventId.value, details: dialog.value?.open && sheet.value === 'details' });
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
  eventId.value = origin?.eventId ?? null;
  await nextTick();
  content.value.scrollTop = origin?.scroll ?? 0;
  if (origin?.details && current.value) await openSheet('details');
}

const members = ref([]);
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
const crew = ref(null);
const crewBack = ref(null);
const crewGroups = ref(null);
const selectedCrewId = ref(null);
const crewMembers = ref(null);
const crewMessage = ref('');
const crewShowingMembers = ref(false);
const crewAccount = computed(() => tab.value === 'Crew' && crewEnabled.value && me.value.approved ? me.value.id : null);
const selectedCrew = computed(() => crewGroups.value?.find(group => group.id === selectedCrewId.value));
const crewDetailPage = computed(() => crewAccount.value !== null && selectedCrew.value && !memberProfile.value);
const crewMapPage = computed(() => crewDetailPage.value && !crewShowingMembers.value);
let crewListRequest = 0;
let crewRaceRequest = 0;
let acceptedRace = 0;

function setCrew(id) {
  acceptedRace = ++crewRaceRequest;
  if (selectedCrewId.value !== null && tab.value === 'Crew') {
    memberProfile.value = null;
    profileOrigins.length = 0;
  }
  selectedCrewId.value = id;
  crewShowingMembers.value = false;
  crewMembers.value = null;
  if (content.value) content.value.scrollTop = 0;
}

function crewUnavailable(id) {
  if (id !== selectedCrewId.value || crewAccount.value === null) return;
  setCrew(null);
  crewGroups.value = crewGroups.value?.filter(group => group.id !== id);
  crewMessage.value = 'Diese Crew ist nicht verfügbar.';
  // An older list response must not make a denied group selectable again.
  ++crewListRequest;
}

async function loadRace() {
  const account = crewAccount.value;
  const id = selectedCrewId.value;
  if (account === null || id === null) return;
  const request = ++crewRaceRequest;
  const sameCrew = () => account === crewAccount.value && id === selectedCrewId.value;
  try {
    const rows = await api('/crews/' + encodeURIComponent(id) + '/race');
    if (!sameCrew() || request !== crewRaceRequest) return;
    acceptedRace = request;
    crewMembers.value = rows;
    if (memberProfile.value) {
      memberProfile.value = rows.find(person => person.id === memberProfile.value.id) ?? null;
      if (!memberProfile.value) profileOrigins.length = 0;
    }
  } catch (problem) {
    if (!sameCrew() || request < acceptedRace) return;
    // Act on a denial even if a newer refresh is still waiting for its list.
    if ([401, 403, 404].includes(problem.status)) return crewUnavailable(id);
    if (request !== crewRaceRequest) return;
    crewMembers.value = null;
    memberProfile.value = null;
    profileOrigins.length = 0;
    crewMessage.value = problem.message;
  }
}

async function refreshCrews() {
  const account = crewAccount.value;
  if (account === null) return;
  const request = ++crewListRequest;
  ++crewRaceRequest;
  try {
    const groups = await api('/me/groups?details=1');
    if (account !== crewAccount.value || request !== crewListRequest) return;
    crewGroups.value = groups;
    crewMessage.value = '';
    if (requestedRace) {
      requestedRace = false;
      const target = notificationParams.get('group');
      const id = target === null ? (groups.length === 1 ? groups[0].id : null) : target;
      if (id !== null && groups.some(group => group.id === id)) setCrew(id);
      else if (target !== null) crewMessage.value = 'Diese Crew ist nicht verfügbar.';
    } else if (selectedCrewId.value !== null && !selectedCrew.value) {
      crewUnavailable(selectedCrewId.value);
    }
    await loadRace();
  } catch (problem) {
    if (account !== crewAccount.value || request !== crewListRequest) return;
    setCrew(null);
    crewGroups.value = null;
    crewMessage.value = problem.message;
  }
}

async function selectCrew(id) {
  if (crewAccount.value === null || (id !== null && !crewGroups.value?.some(group => group.id === id))) return;
  const previous = selectedCrewId.value;
  crewMessage.value = '';
  setCrew(id);
  const url = new URL(location.href);
  url.searchParams.set('view', 'race');
  url.searchParams.delete('event');
  if (id === null) url.searchParams.delete('group');
  else url.searchParams.set('group', id);
  history.replaceState(history.state, '', url);
  void loadRace();
  await nextTick();
  if (id !== null) crewBack.value?.$el.focus();
  else crew.value?.focusGroup(previous);
}

watch(crewAccount, (account, previous) => {
  ++crewListRequest;
  setCrew(null);
  crewGroups.value = null;
  crewMessage.value = '';
  if (account !== null) void refreshCrews();
  else if (previous !== null) {
    requestedRace = false;
    const url = new URL(location.href);
    if (url.searchParams.get('view') === 'race') {
      url.searchParams.delete('view');
      url.searchParams.delete('group');
      history.replaceState(history.state, '', url);
    }
  }
});
const sheet = ref('');
const eventId = ref(null);
const draft = ref(null);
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
const current = computed(() => events.value.find(event => event.id === eventId.value));
const birthdayEvents = computed(() => (crewEnabled.value ? members.value : []).flatMap(person => {
  if (!person.birthday) return [];
  const birthday = String(person.birthday).slice(0, 10);
  const monthDay = birthday.slice(5);
  if (!/^\d{2}-\d{2}$/.test(monthDay) || monthDay.slice(0, 2) !== month.value.toFormat('MM')) return [];
  let date = `${month.value.toFormat('yyyy')}-${monthDay}`;
  if (monthDay === '02-29' && !month.value.isInLeapYear) date = `${month.value.toFormat('yyyy')}-02-28`;
  return [{ id: `birthday-${person.id}`, title: `Geburtstag · ${person.name}`, date, time: '00:00', birthday: true, member: person }];
}));
const monthEvents = computed(() => [...events.value.filter(event => event.date.startsWith(month.value.toFormat('yyyy-MM'))), ...birthdayEvents.value]
  .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)));
const visibleDays = computed(() => Array.from({ length: month.value.daysInMonth }, (_, i) => {
  const date = month.value.set({ day: i + 1 }).toISODate();
  return { date, number: i + 1, events: monthEvents.value.filter(event => event.date === date) };
}));
const calendarEvents = computed(() => day.value ? monthEvents.value.filter(event => event.date === day.value) : monthEvents.value);
const labelDate = (date, options = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  DateTime.fromISO(date, { zone }).setLocale(locale).toLocaleString(options);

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
  const account = me.value?.id;
  const request = ++requestedFeed;
  const rows = await api('/events');
  if (account !== me.value?.id || request < appliedFeed) return;
  appliedFeed = request;
  if (loadedAccount === account) {
    const known = new Set(events.value.map(event => event.id));
    const invitations = rows.filter(event => !event.mine && !known.has(event.id));
    if (invitations.length) announce(invitations.length === 1 ? 'Neue Einladung: ' + invitations[0].title : invitations.length + ' neue Einladungen');
  }
  loadedAccount = account;
  events.value = rows;
  if (!chatEvent.value) chatId.value = null;
  void updateAppBadge(rows.filter(event => !event.mine && !event.cancelled && !event.status).length);
  if (sheet.value === 'details' && dialog.value?.open && !current.value) dialog.value.close();
}

watch(() => me.value?.approved && me.value.id, (account, previous, cleanup) => {
  pushSetupMessage.value = '';
  if (!account) {
    loadedAccount = undefined;
    chatId.value = null;
    void updateAppBadge(0);
    return;
  }
  const source = new EventSource('/api/events/live');
  let retry;
  async function refresh() {
    clearTimeout(retry);
    if (crewAccount.value === account) void refreshCrews();
    try {
      await updateFeed();
      if (sheet.value === 'editor' && dialog.value?.open) await updateInviteGroups();
    } catch (err) {
      if (me.value?.id !== account) return;
      if (err.status === 401 || err.status === 403) {
        me.value = null;
        events.value = [];
        dialog.value?.close();
      } else retry = setTimeout(refresh, 3000);
    }
  }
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
    source.close();
    clearTimeout(retry);
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('online', resume);
  });
});

async function updateInviteGroups() {
  const account = me.value?.id;
  const allowed = await api('/me/groups?details=1');
  if (account !== me.value?.id) return;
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
  if (!me.value?.approved) void updateAppBadge(0);
  if (me.value?.approved && !(requestedMembers && me.value.admin)) await updateFeed();
  if (ready.value && requestedRace) await openNotificationTarget();
}

onMounted(async () => {
  reducedMotion.addEventListener('change', motionChanged);
  loadingTimer = setTimeout(() => { slowStartup.value = true; }, 400);
  await run(loadAccount);
  clearTimeout(loadingTimer);
  ready.value = true;
  if (error.value) finishIntro();
  await openNotificationTarget();
});

async function openNotificationTarget() {
  if (requestedRace && me.value?.approved && crewEnabled.value) {
    tab.value = 'Crew';
    return;
  }
  if (requestedMembers && me.value?.approved && me.value.admin) {
    tab.value = 'Profile';
    await nextTick();
    await showSettings('admin');
    requestedMembers = false;
    const url = new URL(location.href);
    url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
    return;
  }
  const event = events.value.find(row => row.id === requestedEvent);
  if (!event) return;
  if (notificationParams.get('view') === 'chat') return openChat(event);
  eventId.value = event.id;
  await openSheet('details');
}

function authenticate(form) {
  const fields = Object.fromEntries(new FormData(form));
  return run(async () => {
    me.value = await api(signingUp.value ? '/register' : '/login', 'POST', fields);
    if (me.value.approved) {
      if (!(requestedMembers && me.value.admin)) await updateFeed();
      await openNotificationTarget();
    }
  });
}

function signOut() {
  return run(async () => {
    let subscription;
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration('/');
      subscription = await registration?.pushManager?.getSubscription();
    }
    await api('/logout', 'POST', { endpoint: subscription?.endpoint });
    await subscription?.unsubscribe().catch(() => {});
    dialog.value?.close();
    me.value = null;
    events.value = [];
    members.value = [];
    profileError.value = '';
    memberProfile.value = null;
    tab.value = 'Feed';
    signingUp.value = false;
  });
}

async function promptCalendarSubscription() {
  const account = me.value;
  if (!account?.approved || account.calendar_prompt_seen) return;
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
  if (tab.value === 'Calendar') void promptCalendarSubscription();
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
  if (me.value?.approved) run(updateFeed);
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
  return run(async () => {
    await updateFeed();
    eventId.value = event.id;
    if (!current.value) throw new Error('Dieser Termin ist nicht mehr verfügbar.');
    await openSheet('details');
  });
}

function editEvent(event) {
  const date = tab.value === 'Calendar' && !displayedProfile.value && day.value ? day.value : today().toISODate();
  return run(async () => {
    await updateInviteGroups();
    members.value = await api('/members');
    expandedGroup.value = null;
    const rsvpDeadline = event?.rsvpDeadline || '';
    draft.value = event ? { ...event, hosts: [...(event.host_ids ?? [event.host_id])], rsvpDeadline, rsvpDeadlineEnabled: Boolean(rsvpDeadline), rsvpDeadlineDate: rsvpDeadline.slice(0, 10), rsvpDeadlineTime: rsvpDeadline.slice(11, 16), people: [...event.people], groups: event.groups.filter(group => inviteGroups.value.some(row => row.id === group)) } : {
      title: '', date, time: '18:00', endDate: date, endTime: '19:00', rsvpDeadline: '', rsvpDeadlineEnabled: false, rsvpDeadlineDate: '', rsvpDeadlineTime: '', place: '', note: '', photo: '', hosts: [me.value.id], people: [], groups: []
    };
    await openSheet('editor');
  }, dialog.value?.open ? sheetError : error);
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
  const fields = new FormData(form);
  const { id, title, date, time, endDate, endTime, place, note, people, groups: selected, hosts } = draft.value;
  const rsvpDeadline = draft.value.rsvpDeadlineEnabled && draft.value.rsvpDeadlineDate && draft.value.rsvpDeadlineTime
    ? `${draft.value.rsvpDeadlineDate}T${draft.value.rsvpDeadlineTime}` : '';
  return run(async () => {
    const photo = await readPhoto(fields.get('photo')) ?? (fields.has('remove_photo') ? '' : undefined);
    await api(id ? '/events/' + id : '/events', id ? 'PATCH' : 'POST', {
      title, date, time, endDate, endTime, rsvpDeadline, place, note, people, groups: selected, hosts, photo
    });
    dialog.value.close();
    tab.value = 'Feed';
    await updateFeed();
    if (!id && content.value) content.value.scrollTop = 0;
    announce(id ? 'Termin aktualisiert' : 'Termin veröffentlicht');
  }, sheetError);
}

function cancelEvent() {
  return run(async () => {
    await api('/events/' + eventId.value + '/cancel', 'POST');
    sheet.value = 'details';
    await updateFeed();
    dialog.value.close();
    announce('Termin abgesagt');
  }, sheetError);
}

function rsvp(event, status) {
  return run(async () => {
    await api('/events/' + event.id + '/rsvp', 'PUT', { status });
    await updateFeed();
    announce('Antwort gespeichert · ' + responseLabel(status));
  }, dialog.value.open ? sheetError : error);
}

function moveMonth(step) {
  month.value = month.value.plus({ months: step });
  day.value = '';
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
  const previous = field === 'nicknames' ? (me.value.nicknames || []).join('\n') : (me.value[field] ?? '');
  if (value === previous) {
    if (!checkbox) input.value = value;
    return;
  }
  profileError.value = '';
  try {
    const submitted = field === 'nicknames' ? value.split(/\r?\n/).map(name => name.trim()).filter(Boolean) : value;
    const saved = await patchProfile(field, submitted);
    if (!checkbox && saved !== undefined) input.value = field === 'nicknames' ? saved.join('\n') : (saved ?? '');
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
      <img :src="openingGif" alt="" width="880" height="328" class="w-[min(92vw,610px)] motion-reduce:hidden"
        @load="startPlaybackTimer" @error="finishIntro">
      <span class="mt-3 text-sm">Lago Nostre wird geöffnet…</span>
    </div>
    <button v-if="playingIntro && ready" type="button"
      class="mt-4 min-h-11 rounded-xl bg-panel px-4 text-[13px] font-medium text-muted hover:bg-control hover:text-ink"
      @click="finishIntro">Überspringen</button>
  </main>
  <div v-else class="relative grid h-dvh grid-rows-[auto_minmax(0,1fr)_auto]"
    :class="{ 'feed-scroll-fade': me?.approved && tab === 'Feed' && !displayedProfile }">
    <header class="relative isolate overflow-hidden border-b border-line bg-surface">
      <img v-if="!settingsOpen" :src="headerGif" alt="" width="880" height="328"
        class="pointer-events-none absolute inset-0 -z-10 h-full w-full object-cover object-[center_65%] opacity-30 motion-reduce:hidden">
      <div v-if="settingsOpen" class="app-header-content mx-auto grid w-full grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 px-5 pb-2 max-[360px]:px-3.5"
        :class="settingsPage === 'overview' ? 'max-w-[960px]' : 'max-w-[580px]'">
        <AppButton variant="plain" class="!px-0" aria-label="Zurück"
          @click="showSettings(settingsPage === 'overview' ? null : 'overview')"><Icon name="prev" /></AppButton>
        <h1 ref="settingsHeading" data-install-focus tabindex="-1" class="m-0 text-center text-[clamp(18px,5.7vw,25px)]">{{ settingsTitles[settingsPage] }}</h1>
      </div>
      <div v-else-if="crewDetailPage" class="app-header-content mx-auto flex w-full max-w-[960px] items-center gap-2 px-5 pb-2 max-[360px]:px-3.5">
        <AppButton ref="crewBack" variant="icon" aria-label="Zurück zur Crew-Auswahl" @click="selectCrew(null)"><Icon name="prev" /></AppButton>
        <h1 data-install-focus tabindex="-1" class="m-0 min-w-0 flex-1 wrap-anywhere text-[clamp(18px,5vw,25px)]">{{ selectedCrew.name }}</h1>
        <AppButton variant="soft" :disabled="crewMembers === null" :aria-pressed="crewShowingMembers"
          @click="crewShowingMembers = !crewShowingMembers; if (content) content.scrollTop = 0">
          {{ crewShowingMembers ? 'Zum Rennen' : crewMembers === null ? 'Mitglieder' : crewMembers.length + (crewMembers.length === 1 ? ' Mitglied' : ' Mitglieder') }}
        </AppButton>
      </div>
      <div v-else class="app-header-content mx-auto w-full max-w-[580px] px-5 max-[360px]:px-3.5 flex items-center justify-between pb-2 [&_button]:flex [&_button]:items-center [&_button]:gap-[5px]">
        <span data-install-focus tabindex="-1" class="flex items-center gap-2 text-[25px] font-[780] tracking-[-.04em]">{{ headerTitle }}</span>
        <template v-if="me?.approved && tab === 'Profile'">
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
        <AppButton v-else-if="me?.approved" variant="primary" :disabled="busy" @click="editEvent()"><Icon name="plus" /> Neuer Termin</AppButton>
      </div>
    </header>

    <main ref="content" class="overflow-auto overscroll-y-contain" :class="{ 'pt-[19px] pb-7': !crewMapPage }">
      <div class="mx-auto w-full" :class="crewMapPage ? 'flex h-full flex-col' : ['px-5 max-[360px]:px-3.5', (displayedProfile || (tab === 'Chat' && chatEvent)) && 'h-full', (crewDetailPage || displayedProfile || (me?.approved && (tab === 'Calendar' || settingsPage === 'overview'))) ? 'max-w-[960px]' : 'max-w-[580px]']">
        <p v-if="error" class="mb-3.5 rounded-xl bg-danger-wash px-4 py-3.5 text-sm leading-[1.45] text-danger" role="alert">{{ error }}</p>
        <p v-if="!ready" class="text-[13px] leading-[1.4] text-muted" role="status">Lago Nostre wird geöffnet…</p>

        <section v-else-if="!me" class="mx-auto mt-[clamp(20px,7vh,80px)] max-w-[420px]">
          <h1>{{ signingUp ? 'Bei Lago Nostre registrieren' : 'Willkommen bei Lago Nostre' }}</h1>
          <p class="mt-0 mb-5 text-sm leading-[1.45] text-muted">{{ signingUp ? 'Die Administration prüft dein Konto vor der Freigabe.' : 'Melde dich an, um mit der Lago-Gruppe Pläne zu machen.' }}</p>
          <form @submit.prevent="authenticate($event.currentTarget)">
            <FormField v-if="signingUp">Anzeigename<input name="name" autocomplete="nickname" maxlength="35" required></FormField>
            <FormField>E-Mail-Adresse<input name="email" :type="localSignIn && !signingUp ? 'text' : 'email'"
              inputmode="email" autocomplete="username" maxlength="254" required></FormField>
            <FormField>Passwort<input name="password" type="password" :autocomplete="signingUp ? 'new-password' : 'current-password'"
              :minlength="signingUp ? 12 : undefined" maxlength="128" required></FormField>
            <p v-if="signingUp" class="text-[13px] leading-[1.4] text-muted">Verwende mindestens 12 Zeichen.</p>
            <AppButton variant="primary" :disabled="busy" type="submit">{{ signingUp ? 'Konto erstellen' : 'Anmelden' }}</AppButton>
          </form>
          <AppButton variant="plain" class="mt-2.5 !px-0" @click="signingUp = !signingUp; error = ''">
            {{ signingUp ? 'Zurück zur Anmeldung' : 'Konto erstellen' }}
          </AppButton>
        </section>

        <section v-else-if="!me.approved" class="mx-auto mt-[clamp(20px,7vh,80px)] max-w-[420px]">
          <h1>Freigabe ausstehend</h1>
          <p class="mt-0 mb-5 text-sm leading-[1.45] text-muted">Dein Konto ist erstellt, {{ me.name }}. Sobald die Administration es freigibt, kannst du die Termine sehen.</p>
          <div class="flex flex-wrap items-center gap-2">
            <AppButton variant="primary" :disabled="busy" @click="run(loadAccount)">Freigabe prüfen</AppButton>
            <AppButton variant="plain" :disabled="busy" @click="signOut">Abmelden</AppButton>
          </div>
        </section>

        <MemberProfile v-else-if="displayedProfile" :person="displayedProfile" :events="events" v-model:selected-tab="profileTab"
          :crew-enabled="crewEnabled" :own="!memberProfile" :label-date="labelDate" @back="closeMember" @open="openChat" />

        <template v-else-if="tab === 'Feed'">
          <p v-if="!events.length" class="rounded-xl bg-wash px-4 py-3.5 text-sm leading-[1.45] text-on-wash">Hier erscheinen deine Termine und Einladungen.</p>
          <EventCard v-for="event in events" :key="event.id" :event="event" :busy="busy" :label-date="labelDate" @open="openChat" @respond="rsvp" @profile="showHost" />
        </template>

        <template v-else-if="tab === 'Chat'">
          <EventChat v-if="chatEvent" :key="me.id + '-' + chatEvent.id" :event="chatEvent" :me="me" :api="api" :details-open="modalOpen"
            @back="chatId = null" @details="showEvent(chatEvent)" />
          <section v-else>
            <p v-if="!inbox.length" class="text-sm text-muted">Sobald du zu einem Termin eingeladen bist oder selbst einen erstellst, erscheint hier der Chat.</p>
            <button v-for="event in inbox" :key="event.id" class="flex min-h-20 w-full items-center gap-3 border-b border-line py-3 text-left" @click="openChat(event)">
              <img v-if="event.photo" :src="event.photo" alt="" class="size-12 shrink-0 rounded-xl object-cover">
              <span v-else class="grid size-12 shrink-0 place-content-center rounded-xl bg-panel text-center leading-tight"><strong>{{ event.date.slice(8) }}</strong><small>{{ labelDate(event.date, { month: 'short' }) }}</small></span>
              <span class="min-w-0 flex-1"><strong class="block truncate">{{ event.title }}</strong><small class="block truncate text-muted"><template v-if="event.latest_message"><span :style="{ color: memberColor(event.latest_message.sender_id) }">{{ event.latest_message.sender }}</span>: {{ event.latest_message.body }}</template><template v-else>Noch keine Nachrichten</template></small></span>
              <UnreadBadge :count="event.unread" /><Icon name="next" />
            </button>
          </section>
        </template>

        <template v-else-if="tab === 'Calendar'">
          <div class="mb-2 flex items-center justify-between gap-2 [&_h2]:flex-1 [&_h2]:text-lg [&_h2]:font-bold">
            <h2 aria-live="polite">{{ month.setLocale(locale).toFormat('MMMM yyyy') }}</h2>
            <AppButton variant="soft" @click="selectToday">Heute</AppButton>
            <AppButton variant="icon" aria-label="Vorheriger Monat" @click="moveMonth(-1)"><Icon name="prev" /></AppButton>
            <AppButton variant="icon" aria-label="Nächster Monat" @click="moveMonth(1)"><Icon name="next" /></AppButton>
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
            <template v-if="!event.birthday"><UnreadBadge :count="event.unread" /></template><Icon name="next" />
          </button>
          <p v-if="!calendarEvents.length" class="text-[13px] leading-[1.4] text-muted">{{ day ? 'Keine Termine an diesem Tag.' : 'Keine Termine in diesem Monat.' }}</p>
        </template>

        <template v-else-if="crewEnabled && tab === 'Crew'">
          <Crew ref="crew" :groups="crewGroups" :selected="selectedCrew" :members="crewMembers"
            :viewer-id="me.id" :show-members="crewShowingMembers" :message="crewMessage" :api="api" :scroll-root="content"
            @select="selectCrew" @open="showMember" @refresh="refreshCrews" @unavailable="crewUnavailable" />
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
                <h2 class="m-0 border-b border-line px-3.5 py-2.5 text-sm font-bold">Persönlich</h2>
                <div class="divide-y divide-line">
                  <SettingsRow v-for="row in personalSettings" :key="row.id" :label="row.label" :description="row.description" :icon="row.icon" @click="showSettings(row.id)" />
                </div>
              </section>
              <section v-if="me.admin" class="overflow-hidden rounded-2xl border border-line bg-panel">
                <h2 class="m-0 border-b border-line px-3.5 py-2.5 text-sm font-bold">Verwaltung</h2>
                <div class="divide-y divide-line">
                  <SettingsRow v-for="row in adminSettings" :key="row.id" :label="row.label" :description="row.description" :icon="row.icon" @click="showSettings(row.id)" />
                </div>
              </section>
            </div>
            <AppButton variant="danger-plain" class="justify-self-start" :disabled="busy" @click="openSheet('sign-out')">Abmelden</AppButton>
          </div>

          <section v-else-if="settingsPage === 'profile'" class="rounded-2xl border border-line bg-panel px-4 pb-4">
            <div class="my-5 flex items-center gap-3.5">
              <button type="button" class="rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-3 disabled:cursor-default disabled:opacity-50" aria-label="Profilfoto ändern" title="Profilfoto ändern" :disabled="busy" @click="profilePhoto?.choosePhoto()">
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
                <input type="date" autocomplete="bday" :max="today().toISODate()" :value="me.birthday || ''"
                  :readonly="profilePending.has('birthday')" @blur="saveProfileField('birthday', $event.currentTarget)">
              </FormField>
              <p class="-mt-1 text-sm text-muted">Das vollständige Datum sehen alle freigegebenen Mitglieder unter «Crew».</p>
              <FormField>Spitznamen
                <textarea rows="3" maxlength="740" :value="(me.nicknames || []).join('\n')" placeholder="Ein Spitzname pro Zeile"
                  :readonly="profilePending.has('nicknames')" @blur="saveProfileField('nicknames', $event.currentTarget)"></textarea>
              </FormField>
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
      </div>
    </main>

    <nav v-if="me?.approved && !crewDetailPage" class="border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]" aria-label="Hauptnavigation">
      <div class="mx-auto w-full max-w-[580px] px-5 max-[360px]:px-3.5 flex min-h-[68px] items-center justify-around">
        <AppTab v-for="(label, name) in availableTabs" :key="name" :active="tab === name" :icon="name.toLowerCase()"
          :unread-count="name === 'Chat' ? unreadChatCount : undefined"
          @click="tab = name; if (name === 'Chat') chatId = null; if (name === 'Profile') { settingsPage = null; memberProfile = null; profileOrigins.length = 0; }">{{ label }}</AppTab>
      </div>
    </nav>

    <AppSheet ref="dialog" @close="modalOpen = false" :vertical-scroll-only="sheet === 'editor'">
      <template #title>{{ sheet === 'details' ? current?.title : sheet === 'editor' ? (draft?.id ? 'Termin bearbeiten' : 'Neuer Termin')
          : sheet === 'subscribe-calendar' ? 'Lago zum eigenen Kalender hinzufügen?' : sheet === 'sign-out' ? 'Von Lago abmelden?' : sheet === 'reset-calendar' ? 'Kalenderlink zurücksetzen?' : 'Diesen Termin absagen?' }}</template>
      <p v-if="sheetError" class="mb-3.5 rounded-xl bg-danger-wash px-4 py-3.5 text-sm leading-[1.45] text-danger" role="alert">{{ sheetError }}</p>

      <template v-if="sheet === 'details' && current">
        <img v-if="current.photo" class="block h-[clamp(190px,52vw,305px)] w-full bg-wash object-cover" :src="current.photo" alt="">
        <p class="flex flex-wrap items-center gap-x-1 text-[13px] leading-[1.4] text-muted">Organisiert von <template v-for="(host, index) in (current.hosts || [{ id: current.host_id, name: current.host }])" :key="host.id"><button type="button" class="min-h-11 underline underline-offset-2" :style="{ color: memberColor(host.id) }" @click="showMember(host)">{{ host.name }}</button><span v-if="index < (current.hosts?.length || 1) - 1">,</span></template><span v-if="current.cancelled" class="ml-auto inline-block rounded-lg bg-danger-wash px-2 py-[5px] text-xs font-bold text-danger">Abgesagt</span></p>
        <div class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]"><Icon name="calendar" /> {{ labelDate(current.date) }} · {{ current.time }}<template v-if="current.endTime"> – {{ current.endDate === current.date ? '' : labelDate(current.endDate) + ' · ' }}{{ current.endTime }}</template></div>
        <p v-if="current.rsvpDeadline" class="mt-2 text-[13px] leading-[1.4] text-muted">Antwort erbeten bis {{ DateTime.fromISO(current.rsvpDeadline, { zone }).setLocale(locale).toLocaleString(DateTime.DATETIME_MED) }}<template v-if="DateTime.fromISO(current.rsvpDeadline, { zone }) <= today()"> · Antworten sind weiterhin möglich</template></p>
        <div v-if="current.place" class="flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.4] text-muted [&_svg]:size-[15px]"><Icon name="pin" /> {{ current.place }}</div>
        <p v-if="current.note" class="whitespace-pre-wrap wrap-anywhere">{{ current.note }}</p>
        <h3 class="mt-6 mb-2 text-[17px] font-bold tracking-[-.02em]">Gäste</h3>
        <p v-if="!current.guests.length" class="text-[13px] leading-[1.4] text-muted">Derzeit sind keine Mitglieder eingeladen.</p>
        <ul v-else class="mt-4 mb-[18px] list-none p-0 [&_li]:flex [&_li]:justify-between [&_li]:gap-2 [&_li]:border-b [&_li]:border-line [&_li]:py-2.5">
          <li v-for="guest in current.guests" :key="guest.id"><button type="button" class="min-h-11 text-left hover:underline" @click="showMember(guest)">{{ guest.name }}</button><span class="text-[13px] leading-[1.4] text-muted">{{ responseLabel(guest.status) }}</span></li>
        </ul>
        <div v-if="current.mine && !current.cancelled" class="flex flex-wrap items-center gap-2">
          <AppButton variant="primary" :disabled="busy" @click="editEvent(current)">Termin bearbeiten</AppButton>
          <AppButton variant="danger-plain"  :disabled="busy" @click="openSheet('cancel')">Termin absagen</AppButton>
        </div>
        <RsvpControls v-else-if="!current.cancelled" :event="current" :busy="busy" @respond="rsvp(current, $event)" />
      </template>

      <form v-else-if="sheet === 'editor' && draft" @submit.prevent="saveEvent($event.currentTarget)">
        <FormField>Titel des Termins<input v-model="draft.title" maxlength="75" required placeholder="Abendessen am Samstag"></FormField>
        <div class="my-3 grid grid-cols-2 gap-x-3 gap-y-3 [&>label]:m-0 [&>label]:min-w-0 [&_input]:appearance-none">
          <FormField>Startdatum<input :value="draft.date" type="date" required @input="changeStartDate($event.target.value)"></FormField>
          <FormField>Startzeit<input v-model="draft.time" type="time" required></FormField>
          <FormField>Enddatum<input v-model="draft.endDate" :min="draft.date" type="date" required></FormField>
          <FormField>Endzeit<input v-model="draft.endTime" type="time" required></FormField>
        </div>
        <details class="my-2.5">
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
          <FormField>Uhrzeit<input v-model="draft.rsvpDeadlineTime" type="time" required :max="draft.rsvpDeadlineDate === draft.date ? draft.time : undefined"></FormField>
        </div>
        <p v-if="draft.rsvpDeadlineEnabled" class="-mt-1 text-[13px] leading-[1.4] text-muted">Auch nach diesem Zeitpunkt können Gäste noch antworten.</p>
        <FormField>Ort <input v-model="draft.place" maxlength="80" placeholder="Ort hinzufügen"></FormField>
        <FormField>Notizen<textarea v-model="draft.note" maxlength="350" rows="2" placeholder="Was sollen die Gäste wissen?"></textarea></FormField>
        <ImageSelector :key="draft.id ?? 'new'" :photo="draft.photo" />
        <FormField v-if="draft.photo" checkbox><input name="remove_photo" type="checkbox"> Titelbild entfernen</FormField>
        <fieldset v-if="inviteGroups.length">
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
        <fieldset v-if="individualInvitees.length">
          <legend>Personen einladen</legend>
          <FormField v-for="person in individualInvitees" :key="person.id" checkbox><input v-model="draft.people" type="checkbox" :value="person.id"> {{ person.name }}</FormField>
        </fieldset>
        <AppButton variant="primary" class="mt-2 w-full" :disabled="busy || !draft.hosts.length" type="submit">{{ draft.id ? 'Termin speichern' : 'Termin veröffentlichen' }}</AppButton>
      </form>

      <template v-else-if="sheet === 'cancel'">
        <p>Die Gäste sehen, dass der Termin abgesagt wurde. In persönlichen Kalenderabos wird er entfernt.</p>
        <div class="flex flex-wrap items-center gap-2">
          <AppButton variant="soft" :disabled="busy" @click="openSheet('details')">Termin beibehalten</AppButton>
          <AppButton variant="danger"  :disabled="busy" @click="cancelEvent">Termin absagen</AppButton>
        </div>
      </template>

      <CalendarSubscription v-else-if="sheet === 'subscribe-calendar'" :url="calendarUrl">
        <AppButton variant="plain" @click="dialog.close()">Später</AppButton>
      </CalendarSubscription>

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
    <div class="pointer-events-none fixed bottom-[calc(79px+env(safe-area-inset-bottom))] left-1/2 z-2 -translate-x-1/2 whitespace-nowrap rounded-[20px] bg-ink px-[15px] py-[9px] text-[13px] font-bold text-surface empty:p-0" role="status">{{ notice }}</div>
  </div>
  <PushSettings v-if="me?.approved" ref="pushSettings" :key="me.id" @occupied="pushOccupied = $event" :account-id="me.id" :enabled="me.push_updates" />
  <InstallApp ref="installApp" :eligible="ready && !!me?.approved && !showOpening && !busy && !error && !pushOccupied && tab === 'Feed' && !memberProfile" />
</template>
