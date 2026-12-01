<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { DateTime } from 'luxon';
import AppSheet from './ui/AppSheet.vue';
import { createRaceMap } from '../crew-race/illustration.js';

const props = defineProps({
  members: { type: Array, required: true },
  showMembers: Boolean
});
const emit = defineEmits(['season-change']);
const today = () => DateTime.now().setZone('Europe/Zurich');
const date = ref(today());
const dayProgress = computed(() => date.value.ordinal / date.value.daysInYear);
const canvas = ref(null);
const leaderboard = ref(null);
const following = ref(null);
const colors = ['#ff866a', '#ffd66d', '#87e3ad', '#91d7ff', '#e5b4fd'];
const standings = computed(() => {
  const sorted = props.members.map(member => ({
    id: member.id, name: member.name,
    points: member.race_year === date.value.year ? member.race_points ?? 0 : 0,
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

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const center = { x: 800, y: 500 };
let zoom = 1, width = 0, height = 0;
let map, observer, timer, frame;
let racers = [];
const pointers = new Map();
let dragged = false;

function scale() {
  return Math.min(width / 1600, height / 1000) * zoom;
}

function draw(time) {
  frame = undefined;
  let animating = false;
  for (const racer of racers) {
    const elapsed = reduced.matches ? 1 : Math.max(0, Math.min(1, (time - racer.start) / 650));
    racer.shown = racer.from + (racer.progress - racer.from) * (1 - (1 - elapsed) ** 3);
    animating ||= elapsed < 1 && racer.from !== racer.progress;
  }
  const followed = racers.find(racer => racer.id === following.value);
  if (followed) Object.assign(center, map.kart(followed));
  map.draw(racers, { ...center, scale: scale(), width, height }, followed, time, reduced.matches);
  if (animating) redraw();
}

function redraw() {
  if (map && width && height && frame === undefined) frame = requestAnimationFrame(draw);
}

function syncStandings(rows) {
  const previous = new Map(racers.map(racer => [racer.id, racer.shown]));
  const now = performance.now();
  racers = rows.map((racer, i) => {
    const from = racer.rank === 1 ? racer.progress : Math.min(dayProgress.value, previous.get(racer.id) ?? racer.progress);
    const offset = racer.rank === i + 1 && rows[i + 1]?.rank !== racer.rank
      ? 0 : Math.min(10, Math.ceil((i + 1 - racer.rank) / 2) * 4) * (i % 2 ? 1 : -1);
    return { ...racer, from, shown: from, start: now, offset, lane: i };
  });
  if (!racers.some(racer => racer.id === following.value)) following.value = null;
  redraw();
}
watch(standings, syncStandings, { immediate: true });

function resize() {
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
onMounted(() => {
  map = createRaceMap(canvas.value);
  observer = new ResizeObserver(resize);
  observer.observe(canvas.value);
  resize();
  refreshDate();
  if (props.members.some(member => member.race_year !== date.value.year)) emit('season-change');
  document.addEventListener('visibilitychange', refreshDate);
});
onUnmounted(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', refreshDate);
});

function pan(dx, dy) {
  following.value = null;
  center.x = Math.max(0, Math.min(1600, center.x - dx / scale()));
  center.y = Math.max(0, Math.min(1000, center.y - dy / scale()));
  redraw();
}
function zoomBy(factor) {
  zoom = Math.max(1, Math.min(8, zoom * factor));
  redraw();
}
function follow(id) {
  following.value = id;
  zoom = Math.max(zoom, 3);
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
  follow(id);
  leaderboard.value.close();
  canvas.value.focus({ preventScroll: true });
}

</script>

<template>
  <section aria-label="Tour de Suisse" class="flex min-h-0 flex-1 flex-col">
    <div v-show="!showMembers" class="relative flex-1 overflow-hidden bg-surface">
      <canvas ref="canvas" tabindex="0" aria-label="Rennkarte. Pfeiltasten zum Verschieben. Plus und Minus zum Zoomen."
        class="absolute inset-0 block size-full touch-none cursor-grab active:cursor-grabbing"
        @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp"
        @pointercancel="pointers.delete($event.pointerId)" @lostpointercapture="pointers.delete($event.pointerId)"
        @wheel.prevent="zoomBy(Math.exp(-$event.deltaY * 0.0018))" @keydown="onKey" />
      <button type="button" class="race-ticker"
        aria-label="Crew Points" aria-haspopup="dialog" aria-controls="race-standings"
        @click="leaderboard.showModal()">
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
      <AppSheet id="race-standings" ref="leaderboard" @click.self="closeOnBackdrop">
        <template #title>Crew Points</template>
        <p class="mb-4 text-sm text-muted">Saison {{ date.year }}</p>
        <template v-if="standings.length">
          <div class="standings-columns mb-1 text-xs font-semibold text-muted" aria-hidden="true">
            <span>Platz</span><span>Name</span><span class="text-right">Punkte</span>
          </div>
          <ol class="m-0 list-none divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel p-0"
            aria-label="Rangliste">
            <li v-for="racer in standings" :key="racer.id">
              <button type="button" class="standings-columns w-full py-2 text-left text-sm hover:bg-control focus-visible:-outline-offset-2"
                :aria-label="`Platz ${racer.rank}, ${racer.name}, ${racer.points} Punkte, auf der Karte zeigen`"
                @click="showRacer(racer.id)">
                <span class="tabular-nums text-muted">{{ racer.rank }}</span>
                <span class="flex min-w-0 items-center gap-2">
                  <span class="size-2.5 shrink-0 rounded-full" :style="{ backgroundColor: racer.color }" aria-hidden="true"></span>
                  <strong class="wrap-anywhere">{{ racer.name }}</strong>
                </span>
                <strong class="text-right tabular-nums">{{ racer.points }}</strong>
              </button>
            </li>
          </ol>
        </template>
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

.standings-columns {
  display: grid;
  grid-template-columns: 2.5rem minmax(0, 1fr) 5.5rem;
  align-items: center;
  gap: 0.5rem;
  padding-inline: 0.75rem;
}

button.standings-columns {
  min-height: 44px;
}
</style>
