<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { countryRings, createRaceCourse, project } from '../crew-race/illustration.js';
import { coursePlaces, occupiedPositions } from '../crew-race/flight-path.js';

const props = defineProps({ standings: { type: Array, required: true }, active: Boolean, season: Number });
const emit = defineEmits(['unavailable']);
const canvas = ref(null), surface = ref(null), ready = ref(false);
const course = createRaceCourse(true), places = coursePlaces(course);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const abort = new AbortController();
let scene, pendingFocus = null;
const initialPlace = places[0];
const view = shallowRef({ kind:'loading',place:initialPlace,ll:[8.815,47.226],xy:initialPlace.xy,marks:[],riders:[],veil:0,progress:0 });
const line = points => points.map(([x,y],i) => `${i ? 'L' : 'M'}${Math.round(x)},${Math.round(y)}`).join('');
const border = line(countryRings[0].filter((_,i)=>i%4===0).map(project))+'Z';
const circuit = line(course.path.filter((_,i)=>i%12===0))+'Z';
const dots = computed(()=>occupiedPositions(props.standings).map(g=>({...course.pose(g.progress),color:g.riders[0].color})));
const phases = {
  loading:'Atlas wird geladen', orbit:'01 / Erdorbit', arrival:'02 / Landeanflug', course:'03 / Streckenflug',
  rider:'03 / Fahrerposition', pullback:'04 / Überblick', overview:'Freie Ansicht', focus:'Fahrerposition', explore:'Freie Ansicht'
};
const inTour = computed(()=>['orbit','arrival','course','rider','pullback'].includes(view.value.kind));
const wide = computed(()=>['overview','pullback'].includes(view.value.kind));
const title = computed(()=>view.value.kind==='orbit'?'Planet Erde':wide.value?'Die ganze Tour':view.value.place.name);
const subtitle = computed(()=>({
  orbit:'Europa · Kurs auf Rapperswil', arrival:'Start / Ziel · Zürichsee', overview:'Schweiz · Gesamter Rundkurs',
  course:view.value.landmark?`${view.value.landmark} im Blick`:view.value.place.region,
  pullback:'Zurück zur Streckenübersicht', explore:view.value.place.name===view.value.country?'Topografischer Weltatlas':`${view.value.place.region} · ${view.value.country}`
})[view.value.kind] ?? view.value.place.region);
const coordinate = computed(()=>{
  const [x,y]=view.value.ll;
  return `${Math.abs(y).toFixed(3)}° ${y>=0?'N':'S'}  /  ${Math.abs(x).toFixed(3)}° ${x>=0?'E':'W'}`;
});
const atlasPlaces=[
  ['Rapperswil · Start / Ziel',8.815,47.226,4],['Sent · Wendepunkt',10.336,46.817,5],
  ['Rheintal · Vaduz',9.52,47.14,16],['Genfersee · Évian',6.59,46.40,19],
  ['Comersee · Italien',9.24,46.00,16],['Schwarzwald · Deutschland',8.13,47.88,20],
  ['Innsbruck · Österreich',11.40,47.27,18],['Fuji · Japan',138.73,35.36,35],
  ['Weltkugel',8.22,46.82,18000]
];
function goPlace(event,entry) {scene.locate(...entry.slice(1));event.currentTarget.closest('details').open=false;canvas.value.focus({preventScroll:true});}

function focus(id) {
  if (scene) scene.focus(id);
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
  try {
    const [{createRaceScene},{loadAtlas}] = await Promise.all([import('../crew-race/race-scene.js'),import('../crew-race/earth-atlas.js')]);
    abort.signal.throwIfAborted();
    const images = await loadAtlas(abort.signal);
    abort.signal.throwIfAborted();
    scene = createRaceScene(canvas.value,surface.value,images,course,places,{
      onView: state=>{ view.value=state; }, onLost:()=>failed('WebGL-Kontext verloren')
    });
    scene.updateRows(props.standings);
    if (pendingFocus!==null) scene.focus(pendingFocus);
    else if (!motion.matches) scene.replay();
    ready.value=true;scene.setActive(props.active);
    motion.addEventListener('change',reducedChanged);
  } catch (problem) { failed(problem); }
});
watch(()=>props.standings,rows=>scene?.updateRows(rows));
watch(()=>props.active,value=>scene?.setActive(value));
onBeforeUnmount(()=>{ abort.abort();motion.removeEventListener('change',reducedChanged);scene?.dispose(); });
defineExpose({ focus });
</script>

<template>
  <div class="flight" :class="{ space: ['loading','orbit'].includes(view.kind) }" :data-phase="view.kind"
    :data-progress="view.courseProgress" :data-course-km="view.courseKm" :data-heading="view.heading" :data-clearance="view.agl" :data-distance="view.range" :data-country="view.country" :data-landmark="view.landmark">
    <div ref="surface" class="gesture-surface" @pointerdown.capture="startTap" @pointermove.capture="moveTap"
      @pointerup.capture="finishTap" @pointercancel="tap=null">
      <canvas ref="canvas" class="viewport" tabindex="0" aria-label="3D-Rennkarte. Ziehen zum Drehen, Umschalt und Ziehen oder Pfeiltasten zum Verschieben. Mausrad, Pinch oder Plus und Minus zum Zoomen. Pos1 für die Übersicht." />
      <button v-for="mark in view.marks" :key="mark.racer.id" class="pin" type="button" :data-racer="mark.racer.id"
        :aria-label="`${mark.racer.name} auf der Karte zeigen`" :style="{left:`${mark.x}px`,top:`${mark.y}px`,'--rider':mark.racer.color,'--stem':`${mark.stem}px`}"
        @click="!$event.detail && focus(mark.racer.id)">
        <b>{{ mark.racer.rank }}</b><span v-if="!mark.compact">{{ mark.racer.name }}</span><small v-if="mark.extra && !mark.compact">+{{ mark.extra }}</small>
      </button>
    </div>
    <div class="mist" :style="{opacity:view.immersion||0}" aria-hidden="true"></div>
    <div class="vignette" aria-hidden="true"></div>
    <div class="mast">
      <div class="eyebrow"><span class="swiss" aria-hidden="true">+</span> Rennatlas <i></i> {{ season }}</div>
      <h2>Tour de Suisse</h2>
    </div>
    <div v-if="!ready" class="loading" role="status">Das Schweizer Relief wird aufgebaut …</div>
    <template v-else>
      <aside class="locator" aria-label="Positionskarte">
        <div class="locator-title"><span>Rundkurs</span><span>↑ N</span></div>
        <svg viewBox="55 55 1460 940" role="img" aria-label="Schweizer Rundkurs mit Fahrerpositionen und aktuellem Kartenausschnitt">
          <path :d="border" fill="#334e53" stroke="#79918e" stroke-width="8" />
          <path :d="circuit" fill="none" stroke="#ef9a73" stroke-width="13" stroke-linejoin="round" />
          <circle v-for="(dot,i) in dots" :key="i" :cx="dot.x" :cy="dot.y" r="20" :fill="dot.color" stroke="#183039" stroke-width="8" />
          <g v-if="view.kind!=='orbit' && !wide" :transform="`translate(${view.xy[0]},${view.xy[1]})`">
            <circle r="49" fill="#fcf6d620" stroke="#fff9df" stroke-width="8"/>
            <path d="M0 -43 21 24 0 14 -21 24Z" :transform="`rotate(${view.heading||0})`" fill="#fff4d1"/>
          </g>
        </svg>
        <div v-if="view.scale && view.kind!=='orbit'" class="map-scale" :aria-label="`Massstab in der Bildmitte: ${view.scale.label}`">
          <i :style="{width:`${view.scale.width}px`}"></i> {{ view.scale.label }}
        </div>
        <div v-if="view.heading!==undefined" class="course-bearing">Kurs {{ String(Math.round(view.heading)%360).padStart(3,'0') }}°</div>
        <details class="credits places">
          <summary>Atlasorte</summary>
          <div><button v-for="entry in atlasPlaces" :key="entry[0]" type="button" @click="goPlace($event,entry)">{{ entry[0] }}</button>
            <button type="button" @click="scene.flyStage('Sent'); $event.currentTarget.closest('details').open=false">Wendekurve abfliegen</button></div>
        </details>
        <details class="credits">
          <summary>Kartendaten</summary>
          <div>Relief: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Mapzen und Datenpartner</a>.
            Kartografie: Natural Earth; BFS / GEOSTAT. Landbedeckung: MODIS MCD12Q1 / NASA GIBS und
            <a href="https://doi.org/10.5281/zenodo.7254221" target="_blank" rel="noreferrer">© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium</a>.
            Strassen und Gebäude: <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>,
            <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a>,
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap-Mitwirkende</a>.
            {{ view.detailStatus }}</div>
        </details>
      </aside>
      <span v-for="label in view.labels" :key="label.name" class="landmark-label" aria-hidden="true"
        :style="{left:`${label.x}px`,top:`${label.y}px`}">{{ label.name }}</span>
      <div class="instruments">
        <div class="caption">
          <div class="eyebrow phase"><i></i>{{ phases[view.kind] }}</div>
          <h3>{{ title }}</h3>
          <p>{{ subtitle }}</p>
          <div v-if="view.riders.length" class="occupants" aria-live="polite">
            <span v-for="r in view.riders" :key="r.id" :style="{'--rider':r.color}">{{ r.name }} · {{ r.points }} Pkt.</span>
          </div>
          <div v-else class="coordinates">{{ wide ? 'CH  /  TOUR DE SUISSE' : coordinate }}</div>
          <div v-if="inTour" class="timeline" aria-hidden="true"><i :style="{transform:`scaleX(${view.progress})`}"></i></div>
        </div>
        <div class="tools" aria-label="Kartensteuerung">
          <button v-if="inTour" type="button" class="tour" @click="scene.reset()">Flug überspringen <span>↗</span></button>
          <button v-else type="button" class="tour" @click="scene.replay()">Rundflug starten <span>▷</span></button>
          <div class="nav">
            <button type="button" aria-label="Verkleinern" title="Verkleinern" @click="scene.zoom(1.38)">−</button>
            <button type="button" aria-label="Vergrössern" title="Vergrössern" @click="scene.zoom(.72)">+</button>
            <button type="button" aria-label="Ganze Strecke zeigen" title="Ganze Strecke zeigen" @click="scene.reset()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 14l3-5 2 3 2-1 2 3z"/></svg>
            </button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.flight { position:absolute; inset:0; overflow:hidden; isolation:isolate; color:#f9f4e4; background:radial-gradient(ellipse at 60% 19%,#879c9c 0,#475f67 42%,#1b303e 100%); }
.flight.space { background:radial-gradient(ellipse at 68% 63%,#152a3a,#040b15 70%); }
.gesture-surface,.viewport,.mist,.vignette { position:absolute; inset:0; width:100%; height:100%; }
.gesture-surface { touch-action:none; }
.viewport { display:block; touch-action:none; cursor:grab; }
.viewport:active { cursor:grabbing; }
.viewport:focus-visible { outline:2px solid #ffc38c; outline-offset:-3px; }
.mist,.vignette { pointer-events:none; }
.mist { background:radial-gradient(ellipse at 42% 42%,#fff5de,#d8e6e5); }
.vignette { background:linear-gradient(180deg,#0b1c2a85,transparent 23%,transparent 61%,#0d202ce6 100%); }
.mast,.instruments,.locator,.loading { position:absolute; }
.mast { left:5rem; top:1.04rem; z-index:1; pointer-events:none; text-shadow:0 2px 8px #08161cd4; }
.eyebrow,.locator-title,.coordinates { display:flex; align-items:center; gap:.55rem; font:650 .65rem/1.3 ui-monospace,monospace; text-transform:uppercase; letter-spacing:.14em; }
.eyebrow i { display:inline-block; width:1.4rem; height:1px; background:#e2c29a; }
.swiss { background:#be5945; color:white; width:1.03rem; height:1.03rem; display:grid; place-items:center; font:bold 1rem/1 system-ui; letter-spacing:0; }
.mast h2,.caption h3 { margin:.25rem 0 0; font:normal clamp(1.7rem,3.8vw,3.65rem)/1 Georgia,'Times New Roman',serif; letter-spacing:-.043em; }
.loading { inset:48% 1rem auto; text-align:center; font:.82rem ui-monospace,monospace; }
.locator { z-index:2; top:1.1rem; right:clamp(.85rem,2.4vw,2.25rem); width:clamp(7.7rem,15vw,12.5rem); background:#132a33e8; border:1px solid #c9dbc64d; border-radius:.3rem; padding:.65rem .8rem .27rem; }
.locator-title { justify-content:space-between; color:#d5ddc9; font-size:.58rem; }
.locator svg { display:block; width:100%; height:auto; }
.map-scale { display:flex; align-items:center; gap:4px; white-space:nowrap; color:#e4e6d6; font:.57rem ui-monospace,monospace; }
.map-scale i { height:4px; border:1px solid #c3d1c6; border-top:0; }
.credits { position:relative; font-size:.62rem; color:#c2d7d4; }
.credits summary { cursor:pointer; padding:.18rem 0 .22rem; }
.credits div { position:absolute; right:-.8rem; top:100%; z-index:2; width:min(16rem,70vw); padding:.75rem; background:#152e38; border:1px solid #597076; line-height:1.5; border-radius:.25rem; }
.credits a { text-decoration:underline; }
.course-bearing { margin:.3rem 0; color:#f0d7ac; font:.6rem ui-monospace,monospace; text-transform:uppercase; }
.places div { display:grid; padding:.3rem; max-height:54dvh; overflow:auto; }
.places button { display:block; min-height:34px; padding:.25rem .5rem; text-align:left; font-size:.75rem; }
.places button:hover,.places button:focus-visible { background:#34515b; }
.pin { position:absolute; display:flex; align-items:center; gap:.35rem; padding:3px 6px 3px 3px; border:1px solid #ffffdc77;
  transform:translate(-50%,calc(-100% - var(--stem))); border-radius:3px; background:#142a32ef; color:#fff9e8; box-shadow:0 1px 5px #172a3370; font:650 .72rem/1.2 system-ui,sans-serif; }
.pin::after { content:''; position:absolute; left:50%; top:100%; height:var(--stem); width:2px; background:var(--rider); pointer-events:none; }
.pin b { padding:.15rem .3rem; background:var(--rider); color:#172d32; border-radius:2px; }
.pin span { max-width:9rem; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.landmark-label { position:absolute; pointer-events:none; transform:translateX(-50%); color:#fff9df; padding:.1rem .24rem; background:#24332f94; font:italic .77rem/1.1 Georgia,serif; white-space:nowrap; }
.instruments { inset:auto clamp(.9rem,3.2vw,3rem) calc(5.2rem + env(safe-area-inset-bottom,0px)); display:flex; align-items:end; justify-content:space-between; gap:.75rem; pointer-events:none; }
.caption { min-width:0; text-shadow:0 1px 8px #091c26; }
.phase { color:#ffe2ae; font-size:.66rem; }
.phase i { width:1.75rem; height:2px; background:#ff986c; }
.caption h3 { font-size:clamp(1.8rem,4vw,3.5rem); margin:.32rem 0; }
.caption p { font:550 .88rem/1.3 system-ui,sans-serif; margin:0; }
.coordinates { margin-top:.5rem; font-size:.59rem; color:#dae1d7; }
.occupants { display:flex; flex-wrap:wrap; gap:.25rem .6rem; margin:.48rem 0 0; max-height:4.7rem; overflow-y:auto; pointer-events:auto; }
.occupants span { display:inline-flex; align-items:center; gap:.3rem; background:#172a33e8; padding:.22rem .4rem; font:.72rem/1.2 system-ui; }
.occupants span::before { content:''; width:.5rem; height:.5rem; border-radius:50%; background:var(--rider); }
.timeline { width:min(12rem,100%); height:2px; background:#c3d6d659; margin-top:.65rem; }
.timeline i { display:block; height:100%; background:#ffbc83; transform-origin:left; }
.tools { pointer-events:auto; flex:none; display:grid; justify-items:end; gap:.38rem; }
.tour,.nav { background:#152d38ee; border:1px solid #d2e0d363; border-radius:4px; box-shadow:0 2px 6px #14242c4d; }
.tour { padding:.55rem .8rem; min-height:40px; font-size:.77rem; font-weight:650; }
.tour span { margin-left:.3rem; color:#ffc58c; }
.nav { display:flex; overflow:hidden; }.nav button { width:42px; height:40px; font-size:1.25rem; }
.nav button+button { border-left:1px solid #c7d9d13b; }.nav svg { width:1.15rem; display:inline; }
.tools button:hover,.pin:hover { background:#34515b; }
@media(max-width:600px) {
  .mast { left:4.3rem; top:1rem; }.mast h2 { font-size:1.58rem; }.eyebrow { font-size:.53rem; gap:.31rem; }.eyebrow i { width:.67rem; }
  .locator { width:6.25rem; top:.85rem; right:.7rem; padding:.45rem .45rem .1rem; }.locator-title { font-size:.48rem; }.credits { font-size:.56rem; }
  .instruments { inset-inline:.85rem; bottom:calc(4.95rem + env(safe-area-inset-bottom,0px)); gap:.4rem; }.coordinates { font-size:.51rem; letter-spacing:.08em; }
  .caption h3 { font-size:clamp(1.55rem,7.5vw,2.1rem); }.caption p { font-size:.72rem; }.tour { font-size:.69rem; padding:.32rem .48rem; min-height:44px; }.nav button { width:43px; height:44px; }
  .pin { font-size:.63rem; }.pin span { max-width:5.8rem; }
}
@media(max-height:520px) {
  .locator { width:6rem; top:.55rem; }.instruments { bottom:4.3rem; }.caption h3,.mast h2 { font-size:1.5rem; }.coordinates,.timeline { display:none; }
}
</style>
