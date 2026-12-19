<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { raceStandings } from '../crew-race/standings.js';
import { tileCourse } from '../crew-race/tile.js';

const props = defineProps({ members: Array, date: Object });
const root = ref(null);
const size = ref(null);
let observer, context;
onMounted(() => {
  context = document.createElement('canvas').getContext('2d');
  observer = new ResizeObserver(([entry]) => { size.value = entry.contentRect; });
  observer.observe(root.value);
});
onUnmounted(() => observer?.disconnect());
const layout = computed(() => {
  if (!size.value || size.value.width < 80) return null;
  const { width, height } = size.value;
  context.font = '700 11px system-ui';
  return tileCourse(raceStandings(props.members, props.date), width, height, name => context.measureText(name).width);
});
</script>

<template>
  <svg ref="root" class="course" aria-hidden="true">
    <template v-if="layout">
      <polyline :points="layout.line" fill="none" stroke="#cef4ff" stroke-width="2.5" stroke-linejoin="round" />
      <circle :cx="layout.start.x" :cy="layout.start.y" r="3" fill="white" />
      <g v-for="{ dot, x, y, half, edge } in layout.labels" :key="dot.id" :fill="dot.leader ? '#d52b49' : '#195dd5'">
        <path :d="'M'+(x-4)+' '+edge+'h8 L'+dot.x+' '+dot.y+'Z'" />
        <rect :x="x-half" :y="y-10" :width="half*2" height="20" rx="10" />
        <text :x="x" :y="y+4" text-anchor="middle" fill="white" :textLength="half*2-14" lengthAdjust="spacingAndGlyphs">{{ dot.name }}</text>
      </g>
      <circle v-for="dot in layout.dots" :key="'dot'+dot.id" :cx="dot.x" :cy="dot.y" r="4"
        :fill="dot.leader ? '#d52b49' : '#195dd5'" stroke="white" stroke-width="2" />
    </template>
  </svg>
</template>

<style scoped>
.course { position: absolute; right: 1%; bottom: 2%; width: 59%; height: 51%; font: 700 11px system-ui; filter: drop-shadow(0 1px 3px #031325aa); }
</style>
