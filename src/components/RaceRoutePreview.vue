<script setup>
const full=defineModel({type:Boolean,required:true});
</script>

<template>
  <label class="route-preview-toggle">
    <input v-model="full" type="checkbox" aria-label="Ganze Rennstrecke anzeigen">
    <span><small>Entwicklung</small>Ganze Rennstrecke anzeigen</span>
  </label>
</template>

<style scoped>
.route-preview-toggle { display:flex; align-items:center; gap:.55rem; min-height:44px; padding:.35rem .5rem; cursor:pointer; font:600 .75rem/1.3 system-ui,sans-serif; }
small { display:block; font-size:.6rem; font-weight:500; }
input { accent-color:#b86240; }
</style>
