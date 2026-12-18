<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue';
import { countryRings, createRaceCourse, project } from '../crew-race/illustration.js';
import { coursePlaces, flightPlaybackRates, occupiedPositions } from '../crew-race/flight-path.js';
import { surveyPlaces } from '../crew-race/rapperswil-data.js';

const props = defineProps({ groupId: { type: String, required: true }, standings: { type: Array, required: true },routeEnd:{type:Number,required:true}, active: Boolean });
const emit = defineEmits(['unavailable']);
const canvas = ref(null), surface = ref(null);
const course = createRaceCourse(), places = coursePlaces(course);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const abort = new AbortController();
const minimumLoadingMs = 2000;
let scene, ready = false, pendingFocus = null;
const vMapAnchor={
  mounted(el,{value}) {scene?.bindAnnotation(value,el);},
  beforeUnmount(el,{value}) {scene?.bindAnnotation(value,null);}
};
const initialPlace = places[0];
const view = shallowRef({ kind:'loading',place:initialPlace,xy:initialPlace.xy,marks:[],riders:[] });
const line = points => points.map(([x,y],i) => `${i ? 'L' : 'M'}${Math.round(x)},${Math.round(y)}`).join('');
const border = line(countryRings[0].filter((_,i)=>i%4===0).map(project))+'Z';
const circuit = computed(()=>props.routeEnd>0?line(course.prefix(props.routeEnd,12)):'');
const dots = computed(()=>occupiedPositions(props.standings).map(g=>({...course.pose(g.progress),color:g.riders[0].color})));
const inTour = computed(()=>['orbit','arrival','course','rider','pullback'].includes(view.value.kind));
const speedMenu = ref(null), speedTrigger = ref(null), speedMenuOpen = ref(false);
const speedMenuId = useId();

function closeSpeedMenu(restoreFocus = false) {
  speedMenuOpen.value = false;
  if (restoreFocus) speedTrigger.value?.focus();
}

function chooseSpeed(rate) {
  scene.setPlaybackRate(rate);
  closeSpeedMenu(true);
}

function dismissSpeedMenu(target) {
  if (speedMenuOpen.value && !speedMenu.value?.contains(target)) closeSpeedMenu();
}

const showPosition = computed(()=>!['orbit','overview','pullback'].includes(view.value.kind));
let buildingRequest = 0;
let buildingPlaces = [];
async function loadBuildingPlaces() {
  const request = ++buildingRequest;
  try {
    const response = await fetch('/api/race/buildings?group=' + encodeURIComponent(props.groupId), {
      signal: abort.signal, cache: 'no-store'
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const places = surveyPlaces(await response.json());
    if (abort.signal.aborted || request !== buildingRequest) return;
    if (JSON.stringify(places) === JSON.stringify(buildingPlaces)) return;
    scene.setBuildings(places);
    buildingPlaces = places;
  } catch (error) {
    if (abort.signal.aborted || request !== buildingRequest) return;
    scene.setBuildings([]);
    buildingPlaces = [];
    console.warn('Rennatlas: Gebäudeauswahl nicht verfügbar.', error.message);
  }
}
// A pinch can suppress Chromium's next compatibility click. Use the actual
// touch completion on the fixed controls while keeping keyboard activation native.
let controlTap=null;
function startControlTap(event) {
  const el=event.target.closest('button'),t=event.touches[0];
  controlTap=el&&event.touches.length===1?{el,id:t.identifier,x:t.clientX,y:t.clientY}:null;
}
function sameControlTouch(t) {
  return controlTap&&t?.identifier===controlTap.id&&Math.hypot(t.clientX-controlTap.x,t.clientY-controlTap.y)<8;
}
function endControlTap(event) {
  const el=sameControlTouch(event.changedTouches[0])&&controlTap.el;controlTap=null;
  if(!el||event.touches.length||!event.cancelable) return;
  event.preventDefault();el.focus({preventScroll:true});el.click();
}

function focus(id) {
  if (ready) scene.focus(id);
  else pendingFocus=id;
  canvas.value?.focus({preventScroll:true});
}
let tap = null;
function startTap(event) {
  const pin = event.target.closest('[data-racer]');
  tap = event.isPrimary && pin ? {pointer:event.pointerId,id:Number(pin.dataset.racer),x:event.clientX,y:event.clientY} : null;
}
function moveTap(event) {
  if (tap && Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>5) tap=null;
}
function finishTap(event) {
  if (tap?.pointer===event.pointerId) focus(tap.id);
  tap=null;
}
function reducedChanged() { if (motion.matches) scene?.reset(); }
function failed(error) {
  if (abort.signal.aborted) return;
  console.warn('Lago Rennatlas: Wechsel zur illustrierten Karte.',error);
  emit('unavailable');
}
onMounted(async()=>{
  document.addEventListener('pointerdown', event => dismissSpeedMenu(event.target), { capture: true, signal: abort.signal });
  const loadingStarted = performance.now();
  try {
    const [{createRaceScene},{loadAtlas}] = await Promise.all([import('../crew-race/race-scene.js'),import('../crew-race/earth-atlas.js')]);
    abort.signal.throwIfAborted();
    const images = await loadAtlas(abort.signal);
    abort.signal.throwIfAborted();
    scene = createRaceScene(canvas.value,surface.value,images,course,places,{
      onView: state=>{ view.value=state; }, onLost:()=>failed('WebGL-Kontext verloren')
    });
    scene.updateRows(props.standings,props.routeEnd);
    const remaining = minimumLoadingMs - (performance.now() - loadingStarted);
    if (remaining > 0) await new Promise(resolve=>setTimeout(resolve,remaining));
    abort.signal.throwIfAborted();
    ready = true;
    if (pendingFocus!==null) scene.focus(pendingFocus);
    else if (!motion.matches) scene.replay();
    scene.setActive(props.active);
    void loadBuildingPlaces();
    motion.addEventListener('change',reducedChanged);
  } catch (problem) { failed(problem); }
});
watch([()=>props.standings,()=>props.routeEnd],([rows,end])=>scene?.updateRows(rows,end));
watch(() => props.standings, () => {
  if (scene) void loadBuildingPlaces();
});
watch(()=>props.active,value=>{
  if (!value) closeSpeedMenu();
  if (ready) scene.setActive(value);
});
watch(inTour, value => { if (!value) closeSpeedMenu(); });
onBeforeUnmount(()=>{ abort.abort();motion.removeEventListener('change',reducedChanged);scene?.dispose(); });
defineExpose({ focus });
</script>

<template>
  <div class="flight" :class="{ space: ['loading','orbit'].includes(view.kind) }" :data-phase="view.kind"
    :data-progress="view.courseProgress" :data-course-km="view.courseKm" :data-heading="view.heading" :data-clearance="view.agl" :data-distance="view.range" :data-country="view.country" :data-landmark="view.landmark" :data-flight-dip="view.dip"
    :data-solar-time="view.solarTime" :data-solar-phase="view.solarPhase" :data-sun-elevation="view.sunAltitude"
    :data-weather="view.weather?.label" :data-night="view.night">
    <div ref="surface" class="gesture-surface" @pointerdown.capture="startTap" @pointermove.capture="moveTap"
      @pointerup.capture="finishTap" @pointercancel="tap=null">
      <canvas ref="canvas" class="viewport" tabindex="0" aria-label="3D-Rennkarte. Mit einem Finger verschieben. Mit zwei Fingern drehen, zum Neigen auf- oder abwärts streichen oder zum Zoomen auseinander- und zusammenziehen. Mit der Maus ziehen zum Drehen, Umschalt und Ziehen oder Pfeiltasten zum Verschieben. Mausrad, Pinch oder Plus und Minus zum Zoomen. Pos1 für die Übersicht." />
      <button v-for="mark in view.marks" :key="mark.key" v-map-anchor="mark.key" class="pin" type="button" :data-racer="mark.racer.id"
        :aria-label="`${mark.racer.name} auf der Karte zeigen${mark.tunnel?' · im '+mark.tunnel:''}`" :style="{'--rider':mark.racer.color,'--stem':`${mark.stem}px`}"
        @click="!$event.detail && focus(mark.racer.id)">
        <b>{{ mark.racer.rank }}</b><svg v-if="mark.tunnel && !mark.compact" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M1 13V9a7 7 0 0 1 14 0v4h-3V9a4 4 0 0 0-8 0v4Zm5 0 1-4m3 4L9 9" fill="none" stroke="currentColor" stroke-width="1.4"/>
        </svg><span v-if="!mark.compact">{{ mark.racer.name }}</span><small v-if="mark.extra && !mark.compact">+{{ mark.extra }}</small>
      </button>
    </div>
    <div class="mist" :style="{opacity:view.immersion||0}" aria-hidden="true"></div>
    <div v-if="view.kind === 'loading'" class="loading" role="status">
      <span class="loading-globe" aria-hidden="true"></span>
      <span class="loading-orbit" aria-hidden="true"></span>
      <span class="sr-only">Schweizer Relief wird geladen</span>
    </div>
    <template v-else>
      <div class="locator">
        <svg viewBox="55 55 1460 940" role="img" aria-label="Positionskarte"
          :aria-description="showPosition ? `Kameraposition: ${view.place.name}` : undefined">
          <path :d="border" fill="#334e53" stroke="#79918e" stroke-width="8" />
          <path v-if="circuit" :d="circuit" fill="none" stroke="#ef9a73" stroke-width="13" stroke-linejoin="round" />
          <circle v-for="(dot,i) in dots" :key="i" :cx="dot.x" :cy="dot.y" r="20" :fill="dot.color" stroke="#183039" stroke-width="8" />
          <g v-if="showPosition" :transform="`translate(${view.xy[0]},${view.xy[1]})`">
            <circle r="49" fill="#fcf6d620" stroke="#fff9df" stroke-width="8"/>
            <path d="M0 -43 21 24 0 14 -21 24Z" :transform="`rotate(${view.heading||0})`" fill="#fff4d1"/>
          </g>
        </svg>
      </div>
      <span v-for="label in view.labels" :key="label.key" v-map-anchor="label.key" class="atlas-label" :class="`atlas-label-${label.type}`" :data-kind="label.type" aria-hidden="true">{{ label.name }}</span>
      <div class="rider-status sr-only" role="status" aria-atomic="true">
        <span v-for="r in view.riders" :key="r.id">{{ r.name }} · {{ r.points }} Pkt. </span>
      </div>
      <div class="tools" role="group" aria-label="Kartensteuerung"
        @touchstart.passive="startControlTap" @touchmove.passive="!sameControlTouch($event.touches[0]) && (controlTap=null)"
        @touchend="endControlTap" @touchcancel="controlTap=null">
        <div v-if="inTour" ref="speedMenu" class="speed-control"
          @focusout="dismissSpeedMenu($event.relatedTarget)"
          @keydown.esc="speedMenuOpen && closeSpeedMenu(true)">
          <button ref="speedTrigger" type="button" class="tour playback-rate"
            :aria-label="`Flugtempo: ${view.playbackRate}×`" :aria-expanded="speedMenuOpen" :aria-controls="speedMenuId"
            @click="speedMenuOpen = !speedMenuOpen">
            {{ view.playbackRate }}×
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3 3.5-3"/></svg>
          </button>
          <div v-show="speedMenuOpen" :id="speedMenuId" class="speed-panel" role="group" aria-label="Flugtempo">
            <button v-for="rate in flightPlaybackRates" :key="rate" type="button"
              :aria-pressed="rate === view.playbackRate" @mousedown.prevent @click="chooseSpeed(rate)">
              {{ rate }}×
              <svg v-if="rate === view.playbackRate" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 6 2.5 2.5L10 3"/></svg>
            </button>
          </div>
        </div>
        <button v-if="!inTour" type="button" class="tour" @click="scene.replay()">Rundflug starten <span aria-hidden="true">▷</span></button>
        <button type="button" class="extent" aria-label="Ganze Strecke zeigen" title="Streckenübersicht" @click="scene.reset()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 14l3-5 2 3 2-1 2 3z"/></svg>
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.flight { --edge:clamp(.7rem,2.4vw,1.5rem); --mini-width:clamp(6rem,13vw,10rem);
  position:absolute; inset:0; overflow:hidden; isolation:isolate; container-type:size; color:#f9f4e4; background:radial-gradient(ellipse at 60% 19%,#879c9c 0,#475f67 42%,#1b303e 100%); }
.flight.space { background:radial-gradient(ellipse at 68% 63%,#152a3a,#040b15 70%); }
.gesture-surface,.viewport,.mist { position:absolute; inset:0; width:100%; height:100%; }
.gesture-surface { touch-action:none; }
.viewport { display:block; touch-action:none; cursor:grab; }
.viewport:active { cursor:grabbing; }
.viewport:focus-visible { outline:2px solid #ffc38c; outline-offset:-3px; }
.mist { pointer-events:none; background:radial-gradient(ellipse at 42% 42%,#fff5de,#d8e6e5); }
.loading {
  position:absolute; top:50%; left:50%; transform:translate(-50%,-50%);
  color:var(--color-on-wash);
}
.loading-globe {
  position:relative; display:block; width:2.75rem; aspect-ratio:1;
  border:1px solid currentColor; border-radius:50%;
  background:radial-gradient(circle at 30% 25%,var(--color-line),var(--color-surface) 72%);
  box-shadow:0 0 .85rem var(--color-wash);
}
.loading-globe::before,.loading-globe::after {
  content:''; position:absolute; inset:0; border:1px solid currentColor; border-radius:50%;
}
.loading-globe::before { transform:scaleY(.42); opacity:.55; }
.loading-globe::after { animation:loading-rotation 1.6s linear infinite; }
.loading-orbit {
  position:absolute; inset:-.45rem; border-radius:50%;
  border:1px solid var(--color-line);
  animation:loading-orbit 2.4s linear infinite;
}
.loading-orbit::before {
  content:''; position:absolute; top:-3px; left:calc(50% - 2px);
  width:4px; height:4px; border-radius:50%; background:currentColor;
  box-shadow:0 0 .35rem currentColor;
}
@keyframes loading-orbit {
  from { transform:rotate(-35deg); }
  to { transform:rotate(325deg); }
}
@keyframes loading-rotation {
  from { transform:rotateY(30deg); }
  to { transform:rotateY(210deg); }
}
@media (prefers-reduced-motion:reduce) {
  .loading-globe::after { animation:none; transform:scaleX(.48); }
  .loading-orbit { animation:none; transform:rotate(-35deg); }
}
.tour,.extent,.locator { background:#152d38ee; border:1px solid #d2e0d363; border-radius:4px; }
.locator { position:absolute; top:1rem; z-index:2; right:var(--edge); width:var(--mini-width); padding:.38rem .48rem; pointer-events:none; }
.locator svg { display:block; width:100%; height:auto; }
.pin,.atlas-label { position:absolute; left:0; top:0; visibility:hidden; will-change:translate; }
.pin { display:flex; align-items:center; gap:.35rem; padding:3px 6px 3px 3px; border:1px solid #ffffdc77;
  transform:translate(-50%,calc(-100% - var(--stem))); border-radius:3px; background:#142a32ef; color:#fff9e8; box-shadow:0 1px 5px #172a3370; font:650 .72rem/1.2 system-ui,sans-serif; }
.pin::after { content:''; position:absolute; left:50%; top:100%; height:var(--stem); width:2px; background:var(--rider); pointer-events:none; }
.pin b { padding:.15rem .3rem; background:var(--rider); color:#172d32; border-radius:2px; }
.pin span { max-width:9rem; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.atlas-label { pointer-events:none; transform:translateX(-50%); color:#fff9e6; padding:.08rem .23rem; background:#1b3035a8; font:600 .72rem/1.1 system-ui,sans-serif; text-shadow:0 1px 3px #102127; white-space:nowrap; }
.atlas-label-water,.atlas-label-river { color:#c6f5f6; font:italic .77rem/1.1 Georgia,serif; }
.atlas-label-peak,.atlas-label-pass { color:#f1e7c7; }.atlas-label-peak::before { content:'▴ '; }
.atlas-label-site,.atlas-label-land { color:#ffe8bc; font:italic .77rem/1.1 Georgia,serif; }
.atlas-label-home { color:#e4fffa; background:#0f3239dc; border:1px solid #53d8ca; border-radius:999px; padding:.2rem .42rem; box-shadow:0 0 12px #38e6a355; }
.atlas-label-home::before { content:'⌂ '; color:#70f1db; }
.atlas-label-country { background:#152b3666; letter-spacing:.10em; text-transform:uppercase; font-size:.61rem; }
.tools { position:absolute; z-index:2; right:var(--edge); bottom:calc(4.8rem + env(safe-area-inset-bottom,0px)); display:flex; gap:.38rem; }
.tour { padding:.55rem .8rem; min-height:44px; font-size:.77rem; font-weight:650; }
.speed-control { position:relative; font-variant-numeric:tabular-nums; }
.tour.playback-rate { display:flex; align-items:center; justify-content:space-between; gap:.45rem; min-width:4.5rem; }
.speed-control svg { width:.75rem; height:.75rem; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; }
.playback-rate[aria-expanded="true"] svg { transform:rotate(180deg); }
.speed-panel { position:absolute; bottom:calc(100% + .38rem); right:0; width:6.5rem; max-height:max(44px, calc(100cqh - 11rem)); overflow:auto;
  padding:.25rem; border:1px solid #d2e0d363; border-radius:.5rem; background:#152d38; box-shadow:0 .4rem 1rem #081c27a0; }
.speed-panel button { display:flex; align-items:center; justify-content:space-between; width:100%; min-height:44px;
  padding-inline:.65rem; border-radius:.3rem; font-size:.85rem; font-weight:650; }
.speed-panel button[aria-pressed="true"] { color:#ffd0a2; background:#2b4854; }
.tour span { margin-left:.3rem; color:#ffc58c; }
.extent { display:grid; place-items:center; width:44px; min-height:44px; }
.extent svg { width:1.15rem; }
.tools button:hover,.pin:hover { background:#34515b; }
.flight button:focus-visible { outline:2px solid #ffc38c; outline-offset:-2px; }
@media(max-width:600px), (pointer:coarse) and (max-height:520px) {
  .flight { --mini-width:7rem; }
  .tour { padding:.35rem .65rem; }
  .pin { font-size:.63rem; }.pin span { max-width:5.8rem; }
  .atlas-label { font-size:.66rem; }
}
</style>
