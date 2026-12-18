<script setup>
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import { DateTime } from 'luxon';
import Icon from '../Icon.vue';
import AppSheet from './ui/AppSheet.vue';
import RaceFlight from './RaceFlight.vue';
import { createRaceMap } from '../crew-race/illustration.js';

const props = defineProps({
  groupId: { type: String, required: true },
  members: { type: Array, required: true },
  viewerId: Number,
  showMembers: Boolean
});
const emit = defineEmits(['season-change']);
const today = () => DateTime.now().setZone('Europe/Zurich');
const date = ref(today());
const tunnelDemo = import.meta.env.DEV && import.meta.env.MODE === 'race-demo' && new URLSearchParams(location.search).get('demo') === 'tunnels';
const dayProgress = computed(() => tunnelDemo ? 301 / 365 : date.value.ordinal / date.value.daysInYear);
const canvas = ref(null);
const leaderboard = ref(null);
const flight = ref(null);
const fallback = ref(false);
const useFlight = computed(() => !fallback.value);
const sheetOpen = ref(false);
const following = ref(null);
const colors = ['#ff866a', '#ffd66d', '#87e3ad', '#91d7ff', '#e5b4fd'];
const pointColumns = [
  { key: 'attendance', label: 'Teilnahme', icon: 'check' },
  { key: 'hosting', label: 'Gastgeben', icon: 'home' },
  { key: 'driving', label: 'Fahrdienst', icon: 'car' },
  { key: 'no_show', label: 'Nichterscheinen', icon: 'close' }
];
const standings = computed(() => {
  const sorted = props.members.map(member => ({
    id: member.id, name: member.name,
    points: member.race_year === date.value.year ? member.race_points ?? 0 : 0,
    breakdown: pointColumns.map(({ key }) =>
      member.race_year === date.value.year ? member[`race_${key}_points`] ?? 0 : 0),
    color: colors[member.id % colors.length]
  })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'de-CH') || a.id - b.id);
  const leader = sorted[0]?.points ?? 0;
  let rank = 0;
  return sorted.map((racer, index) => {
    if (index === 0 || racer.points !== sorted[index - 1].points) rank = index + 1;
    return { ...racer, rank, progress: dayProgress.value * (leader > 0 ? Math.max(0, racer.points / leader) : Number(racer.points === leader)) };
  });
});

const tickerDuration = computed(() => 12 + standings.value.length * 3);

const diagnostics = import.meta.env.DEV && import.meta.env.MODE === 'race-demo'
  && new URLSearchParams(location.search).get('diagnostics') === '1';
const developmentTrainPreview = import.meta.env.DEV;
const fullPreview=ref(false),trainPreviewAvailable=ref(false);
const RaceRoutePreview=import.meta.env.DEV?defineAsyncComponent(()=>import('./RaceRoutePreview.vue')):null;
const routeEnd=computed(()=>diagnostics && fullPreview.value ? 1 : (standings.value[0]?.progress??0));
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const center = { x: 800, y: 500 };
let zoom = 1, width = 0, height = 0;
let map, observer, timer, frame;
let racers = [];
let openingPending = true;
let openingStart, vereinaPreviewStart;
const focusZoom = 3;
const pointers = new Map();
let dragged = false;

function scale() {
  return Math.min(width / 1600, height / 1000) * zoom;
}

function draw(time) {
  frame = undefined;
  if (props.showMembers) return;
  if (openingPending && racers.some(racer => racer.id === props.viewerId)) {
    openingPending = false;
    following.value = props.viewerId;
    openingStart = time;
  }
  let animating = false;
  for (const racer of racers) {
    const elapsed = reduced.matches ? 1 : Math.max(0, Math.min(1, (time - racer.start) / 650));
    racer.shown = racer.from + (racer.progress - racer.from) * (1 - (1 - elapsed) ** 3);
    animating ||= elapsed < 1 && racer.from !== racer.progress;
  }
  const followed = racers.find(racer => racer.id === following.value);
  if (followed) {
    const target = map.kart(followed);
    if (openingStart === undefined) {
      Object.assign(center, target);
    } else {
      const elapsed = reduced.matches ? 1 : Math.min(1, (time - openingStart) / 650);
      const eased = 1 - (1 - elapsed) ** 3;
      center.x = 800 + (target.x - 800) * eased;
      center.y = 500 + (target.y - 500) * eased;
      zoom = 1 + (focusZoom - 1) * eased;
      if (elapsed === 1) openingStart = undefined;
      else animating = true;
    }
  } else {
    openingStart = undefined;
  }
  let demonstration;
  if (vereinaPreviewStart !== undefined) {
    const { start, end } = map.vereina;
    const progress = reduced.matches ? 0.5 : Math.max(0, Math.min(1, (time - vereinaPreviewStart) / 5600));
    demonstration = { shown: start + (end - start) * progress, offset: 0, lane: 0, color: '#ffd66d' };
    animating ||= !reduced.matches && progress < 1;
  }
  map.draw(racers, { ...center, scale: scale(), width, height }, followed, time, reduced.matches, demonstration);
  if (animating) redraw();
}

function redraw() {
  if (map && width && height && frame === undefined) frame = requestAnimationFrame(draw);
}

function syncStandings(rows) {
  const previous = new Map(racers.map(racer => [racer.id, racer.shown]));
  const now = performance.now();
  racers = rows.map((racer, i) => {
    const from = racer.rank === 1 ? racer.progress : Math.min(routeEnd.value, previous.get(racer.id) ?? racer.progress);
    const offset = racer.rank === i + 1 && rows[i + 1]?.rank !== racer.rank
      ? 0 : Math.min(10, Math.ceil((i + 1 - racer.rank) / 2) * 4) * (i % 2 ? 1 : -1);
    return { ...racer, from, shown: from, start: now, offset, lane: i };
  });
  if (!racers.some(racer => racer.id === following.value)) following.value = null;
  redraw();
}
watch(standings, syncStandings, { immediate: true });

function resize() {
  if (!canvas.value) return;
  const bounds = canvas.value.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  width = bounds.width;
  height = bounds.height;
  const density = Math.min(devicePixelRatio || 1, 2);
  canvas.value.width = Math.round(width * density);
  canvas.value.height = Math.round(height * density);
  canvas.value.getContext('2d').setTransform(density, 0, 0, density, 0, 0);
  redraw();
}

function refreshDate() {
  const next = today();
  if (next.year !== date.value.year) emit('season-change');
  if (next.toISODate() !== date.value.toISODate()) date.value = next;
  clearTimeout(timer);
  timer = setTimeout(refreshDate, next.plus({ days: 1 }).startOf('day').toMillis() - next.toMillis());
}
function prepareIllustration(element) {
  map?.dispose();
  map=createRaceMap(element, routeEnd.value);
  trainPreviewAvailable.value=Boolean(map.vereina && map.vereina.end<=routeEnd.value);
  if(!trainPreviewAvailable.value) vereinaPreviewStart=undefined;
}
watch(routeEnd,()=>{
  if(canvas.value) {prepareIllustration(canvas.value);redraw();}
});
watch(canvas, element => {
  observer?.disconnect();
  if (!element) {
    cancelAnimationFrame(frame);
    frame = undefined;
    map?.dispose();
    map = undefined;
    return;
  }
  prepareIllustration(element);
  observer = new ResizeObserver(resize);
  observer.observe(element);
  resize();
}, { flush: 'post' });
onMounted(() => {
  refreshDate();
  if (props.members.some(member => member.race_year !== date.value.year)) emit('season-change');
  document.addEventListener('visibilitychange', refreshDate);
});
onUnmounted(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
  map?.dispose();
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', refreshDate);
});

function cancelOpening() {
  openingPending = false;
  openingStart = undefined;
}

function showVereina() {
  if (!map?.vereina) return;
  cancelOpening();
  following.value = null;
  center.x = map.vereina.x + 30;
  center.y = map.vereina.y - 4;
  zoom = Math.min(8, Math.min(1.8, width / 300) / scale() * zoom);
  vereinaPreviewStart = performance.now();
  redraw();
}
function pan(dx, dy) {
  vereinaPreviewStart = undefined;
  cancelOpening();
  following.value = null;
  center.x = Math.max(0, Math.min(1600, center.x - dx / scale()));
  center.y = Math.max(0, Math.min(1000, center.y - dy / scale()));
  redraw();
}
function zoomBy(factor) {
  const opening = openingStart !== undefined;
  cancelOpening();
  if (opening) following.value = null;
  zoom = Math.max(1, Math.min(8, zoom * factor));
  redraw();
}
function follow(id) {
  vereinaPreviewStart = undefined;
  cancelOpening();
  following.value = id;
  zoom = Math.max(zoom, focusZoom);
  redraw();
}
function pointerDown(event) {
  canvas.value.setPointerCapture(event.pointerId);
  dragged = pointers.size > 0;
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
}
function pointerMove(event) {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
  const dx = event.clientX - previous[0], dy = event.clientY - previous[1];
  if (!dragged && Math.hypot(dx, dy) < 3) return;
  dragged = true;
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
  if (other) {
    const oldDistance = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
    const newDistance = Math.hypot(event.clientX - other[0], event.clientY - other[1]);
    if (oldDistance > 0) zoomBy(newDistance / oldDistance);
  }
  pan(other ? dx / 2 : dx, other ? dy / 2 : dy);
}
function pointerUp(event) {
  pointers.delete(event.pointerId);
  if (dragged) return;
  const bounds = canvas.value.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  let hit, closest = 20;
  for (const racer of racers) {
    const point = map.kart(racer);
    const distance = Math.hypot(x - ((point.x - center.x) * scale() + width / 2),
      y - ((point.y - center.y) * scale() + height / 2));
    if (distance < closest) {
      hit = racer;
      closest = distance;
    }
  }
  if (hit) follow(hit.id);
}
function onKey(event) {
  const offsets = { ArrowUp: [0, 42], ArrowDown: [0, -42], ArrowLeft: [42, 0], ArrowRight: [-42, 0] };
  if (offsets[event.key]) pan(...offsets[event.key]);
  else if (event.key === '+' || event.key === '=') zoomBy(1.35);
  else if (event.key === '-') zoomBy(1 / 1.35);
  else return;
  event.preventDefault();
}
function closeOnBackdrop(event) {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
    leaderboard.value.close();
  }
}

function showRacer(id) {
  leaderboard.value.close();
  if (useFlight.value) flight.value?.focus(id);
  else {
    follow(id);
    canvas.value.focus({ preventScroll: true });
  }
}

</script>

<template>
  <section aria-label="Tour de Suisse" class="flex min-h-0 flex-1 flex-col">
    <div v-show="!showMembers" class="relative flex-1 overflow-hidden bg-surface">
      <RaceFlight v-if="useFlight" :group-id="groupId" ref="flight" :active="!showMembers && !sheetOpen" :standings="standings" :route-end="routeEnd"
        @unavailable="fallback = true" />
      <canvas v-else ref="canvas" tabindex="0" aria-label="Rennkarte mit Fahrerpositionen. Pfeiltasten zum Verschieben. Plus und Minus zum Zoomen."
        class="absolute inset-0 block size-full touch-none cursor-grab active:cursor-grabbing"
        @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp"
        @pointercancel="pointers.delete($event.pointerId)" @lostpointercapture="pointers.delete($event.pointerId)"
        @wheel.prevent="zoomBy(Math.exp(-$event.deltaY * 0.0018))" @keydown="onKey" />
      <div v-if="fallback" class="absolute start-4 bottom-20 flex max-w-[85%] flex-wrap items-center gap-x-3 rounded bg-panel px-3 text-xs">
        <span role="status">3D nicht verfügbar · Illustrierte Rennkarte</span>
        <button type="button" @click="fallback = false" class="inline-flex min-h-11 items-center font-semibold underline">3D erneut laden</button>
      </div>
      <div v-if="diagnostics || (developmentTrainPreview && !useFlight && trainPreviewAvailable)" class="race-preview" :class="{ 'race-preview-3d': useFlight }">
        <RaceRoutePreview v-if="diagnostics" v-model="fullPreview" />
        <button v-if="!useFlight && trainPreviewAvailable" type="button" class="min-h-11" @click="showVereina">Autozug zeigen</button>
      </div>
      <button type="button" class="race-ticker"
        aria-label="Crew Points" aria-haspopup="dialog" aria-controls="race-standings"
        @click="leaderboard.showModal(); sheetOpen = true">
        <span class="race-ticker-window" aria-hidden="true">
          <span v-if="standings.length" class="race-ticker-track"
            :class="{ 'race-ticker-moving': standings.length > 1 }"
            :style="{ animationDuration: tickerDuration + 's' }">
            <span v-for="copy in standings.length > 1 ? 2 : 1" :key="copy"
              class="race-ticker-group" :class="{ 'race-ticker-repeat': copy === 2 }">
              <span v-for="racer in standings" :key="racer.id" class="race-ticker-entry">
                <span class="race-ticker-score">{{ racer.rank }}.</span>
                <span :style="{ color: racer.color }">{{ racer.name }}</span>
                <span class="race-ticker-score">{{ racer.points }} Pkt.</span>
              </span>
            </span>
          </span>
          <span v-else class="race-ticker-entry">Keine Wertung</span>
        </span>
      </button>
      <AppSheet id="race-standings" ref="leaderboard" class="race-standings" @close="sheetOpen = false" @click.self="closeOnBackdrop">
        <template #title>Crew Points</template>
        <p class="mb-4 text-sm text-muted">Saison {{ date.year }}</p>
        <div v-if="standings.length">
          <div class="standings-columns mx-px mb-1 text-xs font-semibold text-muted" aria-hidden="true">
            <span>Platz</span><span class="ps-4">Name</span>
            <span v-for="column in pointColumns" :key="column.key" :title="column.label" class="text-center">
              <Icon :name="column.icon" class="size-4" />
            </span>
            <span class="text-right">Total</span>
          </div>
          <ol class="m-0 list-none divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel p-0"
            aria-label="Rangliste">
            <li v-for="racer in standings" :key="racer.id">
              <button type="button" class="standings-columns w-full py-2 text-left text-sm hover:bg-control focus-visible:-outline-offset-2"
                :aria-label="`Platz ${racer.rank}, ${racer.name}, ${pointColumns.map((column, i) => column.label + ' ' + racer.breakdown[i]).join(', ')}, Total ${racer.points} Punkte, auf der Karte zeigen`"
                @click="showRacer(racer.id)">
                <span class="tabular-nums text-muted">{{ racer.rank }}</span>
                <span class="flex min-w-0 items-center gap-1.5">
                  <span class="size-2.5 shrink-0 rounded-full" :style="{ backgroundColor: racer.color }" aria-hidden="true"></span>
                  <strong class="wrap-anywhere">{{ racer.name }}</strong>
                </span>
                <span v-for="(value, i) in racer.breakdown" :key="pointColumns[i].key"
                  class="text-center tabular-nums wrap-anywhere">{{ value }}</span>
                <strong class="text-right tabular-nums wrap-anywhere">{{ racer.points }}</strong>
              </button>
            </li>
          </ol>
        </div>
        <p v-else class="rounded-xl bg-wash px-4 py-3.5 text-sm text-on-wash">
          Diese Crew hat noch keine freigegebenen Mitglieder.
        </p>
      </AppSheet>
    </div>
    <div v-if="showMembers" class="pb-7">
      <slot name="members" />
    </div>
  </section>
</template>

<style scoped>
.race-preview {
  position: absolute;
  inset-block-start: 1rem;
  inset-inline-end: 1rem;
  min-height: 2.75rem;
  padding-inline: 0.875rem;
  border-radius: 0.75rem;
  background: #284b60;
  color: #d4efff;
  font-size: 0.8125rem;
  font-weight: 700;
}

.race-preview-3d { inset-inline: 1rem auto; z-index: 2; }

.race-ticker {
  --race-ticker-radius: 0.375rem;
  position: absolute;
  inset-inline: clamp(0.875rem, 4vw, 1.25rem);
  bottom: calc(1rem + env(safe-area-inset-bottom, 0px));
  width: calc(100% - 2 * clamp(0.875rem, 4vw, 1.25rem));
  max-width: 60rem;
  margin-inline: auto;
  display: flex;
  align-items: center;
  padding: 0.375rem;
  border-radius: var(--race-ticker-radius);
  background: #284b60;
  box-shadow: 0 4px 14px #0b1e2a70;
  text-align: left;
}

.race-ticker-window {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  container-type: inline-size;
  border-radius: var(--race-ticker-radius);
  background: radial-gradient(circle, #7ccaff26 0.6px, transparent 1px) 0 0 / 4px 4px, #102c3e;
}

.race-ticker-track,
.race-ticker-group {
  display: flex;
  width: max-content;
}

.race-ticker-group {
  min-width: 100cqi;
}

.race-ticker-moving {
  animation: race-ticker-scroll linear infinite;
}

.race-ticker:focus-within .race-ticker-moving {
  animation-play-state: paused;
}

.race-ticker-entry {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-height: 2.25rem;
  padding-inline: 0.75rem;
  white-space: nowrap;
  font: 700 0.8125rem ui-monospace, monospace;
  color: #a3dfff;
}

.race-ticker-score {
  color: #d4efff;
}

@keyframes race-ticker-scroll {
  to { transform: translateX(-50%); }
}

@media (prefers-reduced-motion: reduce) {
  .race-ticker-moving {
    animation: none;
  }

  .race-ticker-repeat {
    display: none;
  }
}

@media (min-width: 601px) {
  .race-standings {
    width: min(calc(100% - 32px), 620px);
  }
}

.standings-columns {
  display: grid;
  grid-template-columns: 1.875rem minmax(0, 1fr) repeat(4, minmax(1.25rem, 0.32fr)) minmax(2rem, 0.45fr);
  align-items: center;
  gap: clamp(0.25rem, 1vw, 0.5rem);
  padding-inline: 0.5rem;
}

button.standings-columns {
  min-height: 44px;
}
</style>
