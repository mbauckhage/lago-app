<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import Icon from '../Icon.vue';
import { countryRings, createRaceCourse, project,unproject } from '../crew-race/illustration.js';
import { coursePlaces, occupiedPositions } from '../crew-race/flight-path.js';
import { survey,surveyAccents,surveyPlaces } from '../crew-race/rapperswil-data.js';

const props = defineProps({ groupId: { type: String, required: true }, standings: { type: Array, required: true },routeEnd:{type:Number,required:true}, active: Boolean });
const emit = defineEmits(['unavailable', 'access-denied']);
const canvas = ref(null), surface = ref(null), ready = ref(false);
const course = createRaceCourse(), places = coursePlaces(course);
const surveyYears=[...new Set(survey.modelItems.map(id=>id.split('_').at(-2)))].sort().join('/');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const abort = new AbortController();
const buildingPlaces=shallowRef([]), buildingError=ref(false);
let scene, pendingFocus = null;
const vMapAnchor={
  mounted(el,{value}) {scene?.bindAnnotation(value,el);},
  beforeUnmount(el,{value}) {scene?.bindAnnotation(value,null);}
};
const initialPlace = places[0];
const view = shallowRef({ kind:'loading',place:initialPlace,xy:initialPlace.xy,marks:[],riders:[] });
const line = points => points.map(([x,y],i) => `${i ? 'L' : 'M'}${Math.round(x)},${Math.round(y)}`).join('');
const border = line(countryRings[0].filter((_,i)=>i%4===0).map(project))+'Z';
const circuit = computed(()=>props.routeEnd>0?line(course.prefix(props.routeEnd,12)):'');
const sent=places.find(p=>p.name==='Sent'),seedamm=places.find(p=>p.name==='Seedamm');
const sentReached=computed(()=>sent.progress<=props.routeEnd);
const dots = computed(()=>occupiedPositions(props.standings).map(g=>({...course.pose(g.progress),color:g.riders[0].color})));
const inTour = computed(()=>['orbit','arrival','course','rider','pullback'].includes(view.value.kind));
const showPosition = computed(()=>!['orbit','overview','pullback'].includes(view.value.kind));
const displayTime=new Intl.DateTimeFormat('de-CH',{timeZone:'Europe/Zurich',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const issued=t=>Number.isFinite(t)?displayTime.format(t):'–';
const weatherText=computed(()=>{
  const w=view.value.weather;if(!w) return 'Wetter wird geladen …';
  const s=w.sample;
  return w.label+(s?.poh>=80?` · ${s.poh} %`:'')+(s?.temperature!=null?` · ${Math.round(s.temperature)}°`:'');
});
const atlasPlaces=computed(()=>[
  [`${initialPlace.name} · ${initialPlace.region}`,...unproject(initialPlace.xy),4],
  ...(props.routeEnd>=seedamm.progress?[['Seedamm · Strassenbrücke',...unproject(seedamm.xy),.22,null,.44]]:[]),
  ...(sentReached.value?[['Sent · Wendepunkt',10.336,46.817,5]]:[]),
  ['Rheintal · Vaduz',9.52,47.14,16],['Genfersee · Évian',6.59,46.40,19],
  ['Comersee · Italien',9.24,46.00,16],['Schwarzwald · Deutschland',8.13,47.88,20],
  ['Innsbruck · Österreich',11.40,47.27,18],['Fuji · Japan',138.73,35.36,35],
  ['Weltkugel',8.22,46.82,18000]
]);
function goPlace(event,entry) {scene.locate(...entry.slice(1));event.currentTarget.closest('details').open=false;canvas.value.focus({preventScroll:true});}
function weatherPlace(event,r) {scene.locate(r.lon,r.lat,9,r.name);event.currentTarget.closest('details').open=false;canvas.value.focus({preventScroll:true});}
function goPortal(event,kind) {scene.locatePortal(kind);event.currentTarget.closest('details').open=false;canvas.value.focus({preventScroll:true});}
function goBuilding(event,id) {scene.locateBuilding(id);event.currentTarget.closest('.places').open=false;canvas.value.focus({preventScroll:true});}
let buildingRequest = 0;
async function loadBuildingPlaces() {
  const request = ++buildingRequest;
  buildingError.value=false;
  try {
    const response=await fetch(`/api/crews/${encodeURIComponent(props.groupId)}/buildings`,{signal:abort.signal,cache:'no-store'});
    if ([401,403,404].includes(response.status)) {
      if (!abort.signal.aborted && request === buildingRequest) emit('access-denied', props.groupId);
      return;
    }
    if(!response.ok) throw new Error(`HTTP ${response.status}`);
    const places=surveyPlaces(await response.json());
    if(!abort.signal.aborted && request === buildingRequest) {scene.setBuildings(places);buildingPlaces.value=places;}
  } catch(error) {
    if(!abort.signal.aborted && request === buildingRequest) {
      scene.setBuildings([]);buildingPlaces.value=[];buildingError.value=true;
      console.warn('Rennatlas: Gebäudeauswahl nicht verfügbar.',error.message);
    }
  }
}
function closeOutside(event) {
  const panel=event.currentTarget.querySelector('details[open]');
  if(panel && !panel.contains(event.target)) panel.open=false;
}
function closePanel(event) {
  const panel=event.target.closest('details[open]');
  if(panel) {panel.open=false;panel.querySelector('summary').focus({preventScroll:true});event.stopPropagation();}
}

// A pinch can suppress Chromium's next compatibility click. Use the actual
// touch completion on the fixed controls; leave menu scrolling and keyboard activation native.
let controlTap=null;
function startControlTap(event) {
  const el=event.target.closest('.nav > button,.tool-pop > summary'),t=event.touches[0];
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
    scene.updateRows(props.standings,props.routeEnd);
    if (pendingFocus!==null) scene.focus(pendingFocus);
    else if (!motion.matches) scene.replay();
    ready.value=true;scene.setActive(props.active);
    void loadBuildingPlaces();
    motion.addEventListener('change',reducedChanged);
  } catch (problem) { failed(problem); }
});
watch([()=>props.standings,()=>props.routeEnd],([rows,end],[previous])=>{
  scene?.updateRows(rows,end);
  if(scene && rows!==previous) void loadBuildingPlaces();
});
watch(()=>props.active,value=>scene?.setActive(value));
onBeforeUnmount(()=>{ abort.abort();motion.removeEventListener('change',reducedChanged);scene?.dispose(); });
defineExpose({ focus });
</script>

<template>
  <div class="flight" :class="{ space: ['loading','orbit'].includes(view.kind) }" :data-phase="view.kind"
    :data-progress="view.courseProgress" :data-course-km="view.courseKm" :data-heading="view.heading" :data-clearance="view.agl" :data-distance="view.range" :data-country="view.country" :data-landmark="view.landmark" :data-flight-dip="view.dip"
    :data-solar-time="view.solarTime" :data-solar-phase="view.solarPhase" :data-sun-elevation="view.sunAltitude"
    :data-weather="view.weather?.label" :data-night="view.night" @pointerdown.capture="closeOutside" @keydown.esc="closePanel">
    <div ref="surface" class="gesture-surface" @pointerdown.capture="startTap" @pointermove.capture="moveTap"
      @pointerup.capture="finishTap" @pointercancel="tap=null">
      <canvas ref="canvas" class="viewport" tabindex="0" aria-label="3D-Rennkarte. Ziehen zum Drehen, Umschalt und Ziehen oder Pfeiltasten zum Verschieben. Mausrad, Pinch oder Plus und Minus zum Zoomen. Pos1 für die Übersicht." />
      <button v-for="mark in view.marks" :key="mark.key" v-map-anchor="mark.key" class="pin" type="button" :data-racer="mark.racer.id"
        :aria-label="`${mark.racer.name} auf der Karte zeigen${mark.tunnel?' · im '+mark.tunnel:''}`" :style="{'--rider':mark.racer.color,'--stem':`${mark.stem}px`}"
        @click="!$event.detail && focus(mark.racer.id)">
        <b>{{ mark.racer.rank }}</b><svg v-if="mark.tunnel && !mark.compact" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M1 13V9a7 7 0 0 1 14 0v4h-3V9a4 4 0 0 0-8 0v4Zm5 0 1-4m3 4L9 9" fill="none" stroke="currentColor" stroke-width="1.4"/>
        </svg><span v-if="!mark.compact">{{ mark.racer.name }}</span><small v-if="mark.extra && !mark.compact">+{{ mark.extra }}</small>
      </button>
    </div>
    <div class="mist" :style="{opacity:view.immersion||0}" aria-hidden="true"></div>
    <progress v-if="!ready" class="loading" aria-label="Schweizer Relief wird geladen"></progress>
    <template v-else>
      <details class="weather-pop" name="race-atlas-panel">
        <summary class="weather-line" title="Wetter jetzt">
          <Icon name="weather"/><span><span class="sr-only">Wetter jetzt: </span>{{ weatherText }}<template v-if="view.weather?.stale"> · verzögert</template></span><Icon name="next"/>
        </summary>
        <div class="map-panel weather-card">
          <strong>Wetterregionen</strong>
          <p>MeteoSchweiz · Ortsprognose {{ issued(view.weather?.issuedAt) }} · Radar {{ view.weather?.radarTime?issued(view.weather.radarTime):'nicht verfügbar' }}.
            <template v-if="view.weather?.sample?.radar || view.weather?.sample?.forecast">Niederschlag hier: {{ view.weather.sample.radar?'Radar':'Ortsprognose' }}.</template>
            <template v-if="view.weather?.sample?.fog || view.weather?.sample?.stratus">
              <template v-if="view.weather.sample.fogTop!=null">Nebelobergrenze: ca. {{ Math.round(view.weather.sample.fogTop/50)*50 }} m ü. M. (aus Ortsprognosen geschätzt).</template>
              <template v-else>Nebelobergrenze unbekannt · schematische Darstellung.</template>
            </template>
            <template v-if="view.weather?.sample?.high>.015">
              <template v-if="view.weather.upperHeight!=null">Hohe Wolken: Schwerpunkt ca. {{ (Math.round(view.weather.upperHeight/100)/10).toLocaleString('de-CH') }} km ü. M. (Modellschätzung).</template>
              <template v-else>Höhe der hohen Wolken unbekannt · schematische Darstellung.</template>
            </template>
            Das Wetter bleibt aktuell, auch während des Sonnenlaufs.</p>
          <button v-for="r in view.weather?.regions" :key="r.name" type="button" :aria-label="`Wetter in ${r.name} zeigen`" @click="weatherPlace($event,r)">
            <span>{{ r.name }}</span><span>{{ r.condition }}<template v-if="r.temperature!==null"> · {{ Math.round(r.temperature) }}°</template></span>
          </button>
        </div>
      </details>
      <aside class="locator" aria-label="Positionskarte">
        <svg viewBox="55 55 1460 940" role="img" aria-label="Schweizer Rennstrecke mit Fahrerpositionen, Norden oben"
          :aria-description="showPosition ? `Kameraposition: ${view.place.name}` : undefined">
          <path :d="border" fill="#334e53" stroke="#79918e" stroke-width="8" />
          <path v-if="circuit" :d="circuit" fill="none" stroke="#ef9a73" stroke-width="13" stroke-linejoin="round" />
          <circle v-for="(dot,i) in dots" :key="i" :cx="dot.x" :cy="dot.y" r="20" :fill="dot.color" stroke="#183039" stroke-width="8" />
          <g v-if="showPosition" :transform="`translate(${view.xy[0]},${view.xy[1]})`">
            <circle r="49" fill="#fcf6d620" stroke="#fff9df" stroke-width="8"/>
            <path d="M0 -43 21 24 0 14 -21 24Z" :transform="`rotate(${view.heading||0})`" fill="#fff4d1"/>
          </g>
        </svg>
      </aside>
      <span v-for="label in view.labels" :key="label.key" v-map-anchor="label.key" class="atlas-label" :class="`atlas-label-${label.type}`" :data-kind="label.type" aria-hidden="true">{{ label.name }}</span>
      <div class="rider-status sr-only" role="status" aria-atomic="true">
        <span v-for="r in view.riders" :key="r.id">{{ r.name }} · {{ r.points }} Pkt. </span>
      </div>
      <div class="tools" role="group" aria-label="Kartensteuerung">
        <div v-if="inTour" class="tour-actions">
          <button type="button" class="tour playback-rate" title="Flugtempo ändern"
            :aria-label="`Flugtempo ${view.playbackRate}x – ändern`" @click="scene.cyclePlaybackRate()">{{ view.playbackRate }}x</button>
          <button type="button" class="tour" @click="scene.reset()">Flug überspringen <span aria-hidden="true">↗</span></button>
        </div>
        <button v-else type="button" class="tour" @click="scene.replay()">Rundflug starten <span aria-hidden="true">▷</span></button>
        <div class="nav" @touchstart.passive="startControlTap" @touchmove.passive="!sameControlTouch($event.touches[0]) && (controlTap=null)"
          @touchend="endControlTap" @touchcancel="controlTap=null">
          <button type="button" aria-label="Verkleinern" title="Verkleinern" @click="scene.zoom(1.38)">−</button>
          <button type="button" aria-label="Vergrössern" title="Vergrössern" @click="scene.zoom(.72)">+</button>
          <button type="button" aria-label="Ganze Strecke zeigen" title="Streckenübersicht" @click="scene.reset()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 14l3-5 2 3 2-1 2 3z"/></svg>
          </button>
          <details class="tool-pop places" name="race-atlas-panel">
            <summary aria-label="Atlasorte" title="Atlasorte"><Icon name="pin"/></summary>
            <div class="map-panel place-list">
              <div v-if="view.solarTime" class="clock-line">
                <span>{{ view.solarMode==='tour'?'Sonnenlauf':view.solarMode==='held'?'Lichtpause':'Ortszeit' }} · <time>{{ view.solarTime }}</time> CH</span>
                <button v-if="view.solarMode==='held'" type="button" @click="scene.nowLight()">Jetzt</button>
              </div>
              <slot name="route-preview" />
              <details v-if="buildingPlaces.length" class="building-places">
                <summary>Zuhause der Crew <Icon name="next"/></summary>
                <div><button v-for="a in buildingPlaces" :key="a.id" type="button" :style="{'--accent':surveyAccents[a.slot-1]}" @click="goBuilding($event,a.id)">{{ a.label }}<small v-if="a.source==='approximate'"> · schematisch</small></button></div>
              </details>
              <button v-else-if="buildingError" type="button" @click="loadBuildingPlaces">Gebäudeauswahl erneut laden</button>
              <button v-for="entry in atlasPlaces" :key="entry[0]" type="button" @click="goPlace($event,entry)">{{ entry[0] }}</button>
              <button v-if="view.roadPortal" type="button" @click="goPortal($event,'road')">Streckentunnel · Tessin</button>
              <button v-if="view.railPortal" type="button" @click="goPortal($event,'rail')">Vereina · Südportal</button>
              <button v-if="sentReached" type="button" @click="scene.flyStage('Sent'); $event.currentTarget.closest('details').open=false">Wendekurve abfliegen</button>
            </div>
          </details>
          <details class="tool-pop sources" name="race-atlas-panel">
            <summary aria-label="Kartenquellen" title="Kartenquellen"><Icon name="info"/></summary>
            <div class="map-panel source-list">
              <strong>Kartenquellen</strong>
              <p>Wetter: <a href="https://opendatadocs.meteoswiss.ch/e-forecast-data/e4-local-forecast-data" target="_blank" rel="noreferrer">MeteoSchweiz</a>.
                Höhenprofil: DWD ICON-D2 via <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> (CC BY 4.0).
                {{ view.weather?.hailStatus==='off-season'?'Hagelradar nur April–September.':view.weather?.hailTime?`Hagelradar: ${issued(view.weather.hailTime)} Uhr (Anzeige ab 80 % Wahrscheinlichkeit).`:'Kein aktueller Hagelscan verfügbar.' }}
                {{ view.weather?.stale?'Abruf verzögert; nur zeitlich gültige Daten werden gezeigt.':'' }}</p>
              <p>Relief: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Mapzen und Datenpartner</a>.
                Namen: ©swisstopo (swissNAMES3D), Natural Earth. Kartografie: Natural Earth; BFS / GEOSTAT.</p>
              <p>Rapperswil-Jona: ©swisstopo,
                <a href="https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta" target="_blank" rel="noreferrer">swissBUILDINGS3D 3.0 Beta</a>
                (Modellstände {{ surveyYears }}), swissALTI3D und swissBOUNDARIES3D. Die markierten Häuser sind über die EGID mit dem
                <a href="https://www.swisstopo.admin.ch/en/official-directory-of-building-addresses" target="_blank" rel="noreferrer">Gebäudeadressverzeichnis</a>
                verknüpft (Adressstand {{ survey.addressDate }}). Aussenhüllen in Originalgrösse, auf 5 cm kodiert. Das Nachtlicht ist illustrativ; keine Innenräume oder fotografischen Fassaden.</p>
              <p>Landbedeckung: MODIS MCD12Q1 / NASA GIBS und
                <a href="https://doi.org/10.5281/zenodo.7254221" target="_blank" rel="noreferrer">© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium</a>.</p>
              <p>Strassen und Gebäude: <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>,
                <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a>,
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap-Mitwirkende</a>.
                Adresssuche: <a href="https://www.swisstopo.admin.ch/en/official-directory-of-building-addresses" target="_blank" rel="noreferrer">swisstopo</a>.</p>
              <p v-if="view.detailStatus">{{ view.detailStatus }}</p>
            </div>
          </details>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.flight { --edge:clamp(.7rem,2.4vw,1.5rem); --mini-width:clamp(6rem,13vw,10rem); --weather-start:4.75rem;
  position:absolute; inset:0; overflow:hidden; isolation:isolate; container-type:size; color:#f9f4e4; background:radial-gradient(ellipse at 60% 19%,#879c9c 0,#475f67 42%,#1b303e 100%); }
.flight.space { background:radial-gradient(ellipse at 68% 63%,#152a3a,#040b15 70%); }
.gesture-surface,.viewport,.mist { position:absolute; inset:0; width:100%; height:100%; }
.gesture-surface { touch-action:none; }
.viewport { display:block; touch-action:none; cursor:grab; }
.viewport:active { cursor:grabbing; }
.viewport:focus-visible { outline:2px solid #ffc38c; outline-offset:-3px; }
.mist { pointer-events:none; background:radial-gradient(ellipse at 42% 42%,#fff5de,#d8e6e5); }
.loading { position:absolute; top:50%; left:50%; width:5rem; height:.25rem; transform:translateX(-50%); }
.weather-pop,.locator { position:absolute; top:1rem; z-index:2; }
.weather-pop { left:var(--weather-start); max-width:calc(100% - var(--weather-start) - var(--mini-width) - var(--edge) - .55rem); }
.weather-pop[open],.tools:has(details[open]) { z-index:4; }
.weather-line,.tour,.nav,.locator { background:#152d38ee; border:1px solid #d2e0d363; border-radius:4px; }
.weather-line { display:flex; align-items:center; gap:.4rem; padding:.3rem .6rem; min-height:44px; font:600 .76rem/1.3 system-ui,sans-serif; }
.weather-line > span { min-width:0; overflow-wrap:anywhere; }
summary { cursor:pointer; list-style:none; } summary::-webkit-details-marker { display:none; }
.weather-line svg:first-child { width:1.1rem; }.weather-line svg:last-child { width:.7rem; transform:rotate(90deg); }
.weather-pop[open] .weather-line svg:last-child { transform:rotate(-90deg); }
.locator { right:var(--edge); width:var(--mini-width); padding:.38rem .48rem; pointer-events:none; }
.locator svg { display:block; width:100%; height:auto; }
.map-panel { position:absolute; overflow:auto; overscroll-behavior:contain; background:#152e38; color:#f8f6e8; border:1px solid #718a88;
  border-radius:.3rem; padding:.65rem; font:.76rem/1.45 system-ui,sans-serif; }
details:not([open]) > .map-panel { display:none; }
.weather-card { top:calc(100% + .35rem); left:0; width:min(17rem,calc(100cqw - var(--weather-start) - var(--edge)));
  max-height:min(52cqh,calc(100cqh - 9rem)); }
.map-panel p { margin:.4rem 0; color:#d5e0dc; }
.weather-card button,.clock-line { display:flex; align-items:center; justify-content:space-between; gap:.5rem; }
.weather-card button { width:100%; min-height:36px; border-top:1px solid #78918d4d; text-align:left; }
.clock-line { padding:.3rem .5rem; border-bottom:1px solid #78918d4d; color:#d5e0dc; font-size:.7rem; }
.clock-line time { font-variant-numeric:tabular-nums; }.clock-line button,.source-list a { text-decoration:underline; }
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
.tools { position:absolute; z-index:2; right:var(--edge); bottom:calc(4.8rem + env(safe-area-inset-bottom,0px)); display:grid; justify-items:end; gap:.38rem; }
.tour { padding:.55rem .8rem; min-height:40px; font-size:.77rem; font-weight:650; }
.tour-actions { display:flex; gap:.38rem; }
.tour.playback-rate { min-width:52px; min-height:44px; padding-inline:.45rem; font-variant-numeric:tabular-nums; }
.tour span { margin-left:.3rem; color:#ffc58c; }
.nav { display:flex; }.nav > button,.tool-pop > summary { display:grid; place-items:center; width:44px; height:44px; font-size:1.25rem; }
.nav > * + * { border-left:1px solid #c7d9d13b; }.nav svg { width:1.15rem; }
.tool-pop > .map-panel { right:0; bottom:calc(100% + .4rem); width:min(17rem,calc(100cqw - 2rem)); max-height:min(54cqh,calc(100cqh - 11.5rem - env(safe-area-inset-bottom,0px))); }
.place-list { display:grid; padding:.3rem; }.place-list button { min-height:36px; padding:.25rem .5rem; text-align:left; }
.building-places > summary { min-height:44px; padding:.3rem .5rem; display:flex; align-items:center; justify-content:space-between; color:#a0f1f3; }
.building-places > summary svg { width:.85rem; }.building-places[open] > summary svg { transform:rotate(90deg); }
.building-places[open] > div { display:grid; margin-left:.55rem; border-left:2px solid #54c2cb; }
.building-places button::before { content:''; display:inline-block; width:.65rem; height:.65rem; margin-right:.55rem; border-radius:2px; background:var(--accent); }
.tools button:hover,.tool-pop > summary:hover,.tool-pop[open] > summary,.weather-line:hover,.weather-card button:hover,.pin:hover { background:#34515b; }
.flight :is(button,summary,a):focus-visible { outline:2px solid #ffc38c; outline-offset:-2px; }
@media(max-width:600px), (pointer:coarse) and (max-height:520px) {
  .flight { --mini-width:5.7rem; --weather-start:4.35rem; }
  .weather-line { font-size:.72rem; gap:.3rem; }.weather-card button,.place-list button,.tour { min-height:44px; }
  .tour { padding:.35rem .65rem; }
  .pin { font-size:.63rem; }.pin span { max-width:5.8rem; }
  .atlas-label { font-size:.66rem; }
}
@media(max-width:360px) {
  .weather-line svg:first-child { display:none; }
}
</style>
