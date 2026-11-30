<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PageHeader from './ui/PageHeader.vue';
import SettingsRow from './SettingsRow.vue';
import AppAvatar from './ui/AppAvatar.vue';

const props = defineProps({
  groups: { type: Array, default: () => [] },
  groupId: { type: String, default: null },
  members: { type: Array, default: () => [] },
  loading: Boolean,
  unavailable: Boolean,
  scrollRoot: { type: Object, default: null }
});
const emit = defineEmits(['open', 'select', 'race-season-change']);
const CrewRace = defineAsyncComponent(() => import('./CrewRace.vue'));
const showMembers = defineModel('showMembers', { type: Boolean });
const activeGroup = computed(() => props.groups.find(group => group.id === props.groupId));
const players = computed(() => [...props.members].sort((a, b) => a.name.localeCompare(b.name, 'de-CH')));
const visibleCount = ref(12);
const canObserve = 'IntersectionObserver' in window;
const visibleMembers = computed(() => canObserve ? players.value.slice(0, visibleCount.value) : players.value);
const sentinel = ref(null);
let observer;
const menu = ref(null);
const rosterHeader = ref(null);

async function chooseCrew(id) {
  const previous = props.groupId;
  emit('select', id);
  await nextTick();
  if (id) rosterHeader.value?.focus();
  else menu.value?.querySelectorAll('button')[props.groups.findIndex(group => group.id === previous)]?.focus();
}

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
  <section aria-label="Crew" :class="activeGroup && 'flex min-h-0 flex-1 flex-col'">
    <PageHeader v-if="activeGroup" ref="rosterHeader" :title="activeGroup.name" wrap-title
      back-label="Zurück zur Crew-Auswahl" class="mb-4 shrink-0" @back="chooseCrew(null)">
      <template #subtitle>
        <button type="button" class="underline decoration-current/50 underline-offset-2 hover:decoration-current"
          :aria-pressed="showMembers" @click="showMembers = !showMembers">
          {{ players.length }} {{ players.length === 1 ? 'Mitglied' : 'Mitglieder' }}
        </button>
      </template>
      <AppAvatar :name="activeGroup.name" :photo="activeGroup.photo" class="!size-11" />
    </PageHeader>
    <div v-else-if="groups.length" ref="menu" class="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
      <SettingsRow v-for="group in groups" :key="group.id" :label="group.name" @click="chooseCrew(group.id)">
        <AppAvatar :name="group.name" :photo="group.photo" class="!size-11" />
      </SettingsRow>
    </div>

    <CrewRace v-if="activeGroup" :key="groupId" v-model:show-members="showMembers" :members="players"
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
