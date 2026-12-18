<script setup>
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import CrewHome from './CrewHome.vue';
import SettingsRow from './SettingsRow.vue';
import AppAvatar from './ui/AppAvatar.vue';
import AppButton from './ui/AppButton.vue';

const props = defineProps({
  groups: Array,
  selected: Object,
  members: Array,
  viewerId: Number,
  showMembers: Boolean,
  api: { type: Function, required: true },
  message: String,
  scrollRoot: { type: Object, default: null }
});
const emit = defineEmits(['open', 'select', 'refresh', 'unavailable']);
const CrewRace = defineAsyncComponent(() => import('./CrewRace.vue'));
const players = computed(() => [...(props.members ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'de-CH')));
const menu = ref(null);
function focusGroup(id) {
  menu.value?.children[props.groups.findIndex(group => group.id === id)]?.focus();
}
defineExpose({ focusGroup });

async function homeApi(path, method, body) {
  const id = props.selected.id;
  try {
    const result = await props.api(path, method, body);
    // A save can finish after the member has switched back to the map.
    if (method === 'PUT' && props.selected?.id === id) emit('refresh');
    return result;
  } catch (problem) {
    if (props.selected?.id === id && [401, 403, 404].includes(problem.status)) emit('unavailable', id);
    throw problem;
  }
}

const visibleCount = ref(12);
const canObserve = 'IntersectionObserver' in window;
const visibleMembers = computed(() => canObserve ? players.value.slice(0, visibleCount.value) : players.value);
const sentinel = ref(null);
let observer;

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
watch(() => props.selected?.id, () => { visibleCount.value = 12; });
</script>

<template>
  <section aria-label="Crew" :class="{ 'flex min-h-0 flex-1 flex-col': selected && !showMembers }">
    <div v-if="message" class="mb-3 rounded-xl bg-wash px-4 py-2 text-sm text-on-wash" role="status">
      {{ message }} <AppButton variant="plain" @click="emit('refresh')">Erneut laden</AppButton>
    </div>
    <div v-if="!selected && groups?.length" ref="menu" class="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
      <SettingsRow v-for="group in groups" :key="group.id" :label="group.name" @click="emit('select', group.id)">
        <AppAvatar :name="group.name" />
      </SettingsRow>
    </div>
    <p v-else-if="!selected && groups" class="rounded-xl bg-wash px-4 py-3.5 text-sm text-on-wash" role="status">Du bist noch keiner Gruppe zugeteilt.</p>
    <p v-else-if="!message && (!selected || !members)" class="px-4 text-sm text-muted" role="status">Crew wird geladen …</p>

    <CrewRace v-if="selected && members" :key="selected.id" :group-id="selected.id"
      :show-members="showMembers" :members="players" :viewer-id="viewerId"
      @season-change="emit('refresh')" @access-denied="emit('unavailable', $event)">
      <template #members>
        <CrewHome :group="selected" :api="homeApi" />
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

        <div v-if="canObserve && visibleCount < players.length" ref="sentinel" class="h-8" aria-hidden="true"></div>

        <p v-if="!players.length" class="rounded-xl bg-wash px-4 py-3.5 text-sm leading-[1.45] text-on-wash" role="status">
          Diese Crew hat noch keine freigegebenen Mitglieder.
        </p>
      </template>
    </CrewRace>
  </section>
</template>
