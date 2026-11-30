<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { DateTime } from 'luxon';
import { createRaceMap } from '../crew-race/illustration.js';

const props = defineProps({ members: { type: Array, required: true } });
const showMembers = defineModel('showMembers', { type: Boolean });
const emit = defineEmits(['season-change']);
const today = () => DateTime.now().setZone('Europe/Zurich');
const date = ref(today());
const dayProgress = computed(() => date.value.ordinal / date.value.daysInYear);
const canvas = ref(null);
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
async function showRacer(id) {
  follow(id);
  showMembers.value = false;
  await nextTick();
  canvas.value?.focus();
}

</script>

<template>
  <section aria-label="Tour de Suisse" class="flex min-h-0 flex-1 flex-col">
    <div v-show="!showMembers" class="relative flex-1 overflow-hidden after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-20 after:bg-linear-to-b after:from-surface after:to-transparent">
      <canvas ref="canvas" tabindex="0" aria-label="Rennkarte. Pfeiltasten zum Verschieben. Plus und Minus zum Zoomen."
        class="absolute inset-0 block size-full touch-none cursor-grab active:cursor-grabbing"
        @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp"
        @pointercancel="pointers.delete($event.pointerId)" @lostpointercapture="pointers.delete($event.pointerId)"
        @wheel.prevent="zoomBy(Math.exp(-$event.deltaY * 0.0018))" @keydown="onKey" />
    </div>
    <div v-if="showMembers" class="pb-7">
      <ol class="m-0 flex list-none flex-wrap gap-1.5 px-3 pt-3" aria-label="Rangliste">
        <li v-for="racer in standings" :key="racer.id">
          <button type="button" :aria-pressed="following === racer.id" @click="showRacer(racer.id)"
            class="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-2 text-sm hover:bg-control aria-pressed:bg-control">
            <span class="size-2.5 rounded-full border border-black/30" :style="{ backgroundColor: racer.color }"></span>
            <span>{{ racer.rank }}. {{ racer.name }}</span>
            <span class="text-muted">{{ racer.points }} P.</span>
          </button>
        </li>
      </ol>
      <p class="m-0 px-4 py-3 text-xs text-muted">
        {{ standings.some(racer => racer.points !== 0) ? 'Mitglied auswählen, um ihm auf der Karte zu folgen.' : 'Für diese Saison wurden noch keine Punkte vergeben.' }}
      </p>
      <slot name="members" />
    </div>
  </section>
</template>
