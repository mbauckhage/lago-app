<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { DateTime } from 'luxon';
import CrewCoverEditor from './CrewCoverEditor.vue';
import Icon from '../Icon.vue';
import { unreadActivity } from '../chat-activity.js';
import UnreadBadge from './UnreadBadge.vue';
import crewPanorama from '../crew-race/assets/mobile/alpine-chart.png';
import AppAvatar from './ui/AppAvatar.vue';

const props = defineProps({
  api: Function,
  admin: Boolean,
  chats: Map,
  groups: { type: Array, default: () => [] },
  groupId: { type: String, default: null },
  members: { type: Array, default: () => [] },
  viewerId: Number,
  loading: Boolean,
  unavailable: Boolean,
  scrollRoot: { type: Object, default: null }
});
const emit = defineEmits(['chat', 'cover', 'open', 'select', 'race-season-change']);
const CrewCourse = defineAsyncComponent(() => import('./CrewCourse.vue'));
const CrewRace = defineAsyncComponent(() => import('./CrewRace.vue'));
const showMembers = defineModel('showMembers', { type: Boolean });
const activeGroup = computed(() => props.groups.find(group => group.id === props.groupId));
const players = computed(() => [...props.members].sort((a, b) => a.name.localeCompare(b.name, 'de-CH')));
const visibleCount = ref(12);
const canObserve = 'IntersectionObserver' in window;
const visibleMembers = computed(() => canObserve ? players.value.slice(0, visibleCount.value) : players.value);
const sentinel = ref(null);
let observer;
const editing = ref(null);
const today = () => DateTime.now().setZone('Europe/Zurich');
const date = ref(today());
let clock;
onMounted(() => {
  clock = setInterval(() => {
    const next = today();
    if (!next.hasSame(date.value, 'day')) {
      if (next.year !== date.value.year && !activeGroup.value) emit('race-season-change');
      date.value = next;
    }
  }, 60000);
});
onUnmounted(() => clearInterval(clock));
const menu = ref(null);
const backButton = ref(null);

function editCover(group, event) {
  const tile = event.currentTarget.closest('.crew-tile');
  editing.value = { group, ratio: tile.clientWidth / tile.clientHeight };
}

async function chooseCrew(id) {
  const previous = props.groupId;
  emit('select', id);
  await nextTick();
  if (id) backButton.value?.focus();
  else menu.value?.querySelectorAll('.crew-open')[props.groups.findIndex(group => group.id === previous)]?.focus();
}

defineExpose({ back: () => chooseCrew(null) });

function showMore() {
  visibleCount.value = Math.min(visibleCount.value + 12, players.value.length);
}

function watchSentinel(node, previous) {
  if (!observer) return;
  if (previous) observer.unobserve(previous);
  if (node) observer.observe(node);
}

onMounted(() => {
  if (!canObserve) return;
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) showMore();
  }, { root: props.scrollRoot, rootMargin: '240px 0px' });
  watchSentinel(sentinel.value, null);
});

onUnmounted(() => observer?.disconnect());
watch(sentinel, watchSentinel, { flush: 'post' });
watch(() => props.groupId, () => { visibleCount.value = 12; });
</script>

<template>
  <section aria-label="Crew" :class="activeGroup && 'relative flex min-h-0 flex-1 flex-col'">
    <button v-if="activeGroup" ref="backButton" type="button"
      class="grid size-11 shrink-0 place-items-center rounded-full bg-panel"
      :class="showMembers ? 'mb-4' : 'absolute start-5 top-4 z-10 max-[360px]:start-3.5'"
      aria-label="Zurück zur Crew-Auswahl" @click="chooseCrew(null)">
      <Icon name="prev" />
    </button>
    <div v-else-if="groups.length" ref="menu" class="grid gap-3">
      <div v-for="group in groups" :key="group.id" class="crew-tile relative">
        <button type="button" class="crew-open relative isolate flex w-full items-end overflow-hidden rounded-2xl border border-line bg-panel text-left text-white hover:border-brand"
          @click="chooseCrew(group.id)">
          <img :src="group.photo || crewPanorama" alt="" class="absolute inset-0 -z-20 size-full object-cover">
          <span class="crew-panorama-shade absolute inset-0 -z-10"></span>
          <span class="crew-info grid min-w-0 gap-1">
            <strong class="font-extrabold tracking-[-.04em] wrap-anywhere">{{ group.name }}</strong>
            <span class="text-[13px] text-[#c5e3f2]">{{ group.memberCount }} {{ group.memberCount === 1 ? 'Mitglied' : 'Mitglieder' }}</span>
            <span class="mt-2 flex items-center gap-1 text-xs font-bold text-[#d9f1fc]">Karte öffnen <Icon name="next" class="size-3.5!" /></span>
          </span>
          <CrewCourse v-if="group.racers?.length" :members="group.racers" :date="date" />
        </button>
        <button v-if="chats?.has(group.id)" type="button" :aria-label="group.name + ' – Crew-Chat öffnen'"
          class="absolute top-3 left-3 flex min-h-11 items-center gap-2 rounded-full border border-white/35 bg-black/50 px-3 text-sm font-semibold text-white backdrop-blur-md"
          @click="emit('chat', group.id)">
          <Icon name="chat" /> Crew-Chat <UnreadBadge :count="unreadActivity(chats.get(group.id))" />
        </button>
        <button v-if="admin" type="button" :aria-label="group.name + ' – Titelbild bearbeiten'"
          class="absolute top-3 right-3 grid size-11 place-items-center rounded-full border border-white/35 bg-black/50 text-white backdrop-blur-md"
          @click="editCover(group, $event)">
          <Icon name="edit" />
        </button>
      </div>
      <CrewCoverEditor v-if="admin && editing" v-bind="editing" :api="api" @close="editing = null" @saved="emit('cover', $event)" />
    </div>

    <CrewRace v-if="activeGroup" :key="groupId" :group-id="groupId" :show-members="showMembers" :members="players"
      :viewer-id="viewerId"
      @season-change="emit('race-season-change')">
      <template #members>
        <div v-if="players.length" class="grid grid-cols-2 gap-3 sm:gap-4">
          <button v-for="person in visibleMembers" :key="person.id" type="button"
            class="group min-w-0 overflow-hidden rounded-2xl border border-line bg-panel text-left transition-colors hover:bg-control"
            :aria-label="'Profil von ' + person.name" @click="emit('open', person)">
            <div class="relative aspect-[4/3] overflow-hidden bg-wash">
              <img v-if="person.photo" :src="person.photo" alt="" loading="lazy" class="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]">
              <div v-else class="grid size-full place-items-center bg-gradient-to-br from-wash to-panel" aria-hidden="true">
                <AppAvatar :name="person.name" class="!size-16 text-xl sm:!size-20 sm:text-2xl" />
              </div>
              <div class="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/45 to-transparent"></div>
            </div>
            <div class="flex min-h-[58px] items-center gap-2.5 px-3 py-2.5 sm:min-h-[66px] sm:px-4">
              <AppAvatar :name="person.name" :photo="person.photo" />
              <strong class="min-w-0 break-words text-sm leading-snug sm:text-base">{{ person.name }}</strong>
            </div>
          </button>
        </div>

        <div v-if="canObserve && visibleCount < players.length" :key="groupId" ref="sentinel" class="h-8" aria-hidden="true"></div>
        <p v-if="!players.length" class="rounded-xl bg-wash px-4 py-3.5 text-sm text-on-wash" role="status">
          Diese Gruppe hat noch keine freigegebenen Mitglieder.
        </p>
      </template>
    </CrewRace>

    <p v-if="!unavailable && !groups.length" class="rounded-xl bg-wash px-4 py-3.5 text-sm leading-[1.45] text-on-wash" role="status">
      {{ loading ? 'Crew wird geladen …' : 'Du bist noch keiner Gruppe zugeteilt.' }}
    </p>
  </section>
</template>

<style scoped>
.crew-tile { container-type: inline-size; }
.crew-open { min-height: clamp(220px, 66cqw, 300px); padding: 68px 0 16px; }
.crew-info { width: 40%; padding-left: 3.5cqw; }
.crew-info strong { font-size: clamp(19px, 5.4cqw, 36px); line-height: 1.1; }
.crew-panorama-shade {
  background: linear-gradient(0deg, #122b3cf5 6%, #122b3ca8 44%, transparent 83%);
}
</style>
