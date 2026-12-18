<script setup>
import { ref } from 'vue';
import { installed, installPrompt, platformInfo } from '../install.js';
import AppButton from './ui/AppButton.vue';
import AppDropdown from './ui/AppDropdown.vue';

defineEmits(['install']);
const platform = platformInfo();
const device = ref(platform.ios ? 'ios' : platform.android ? 'android' : 'desktop');
const devices = [
  { value: 'ios', label: 'iPhone und iPad' },
  { value: 'android', label: 'Android' },
  { value: 'desktop', label: 'Desktop' }
];
</script>

<template>
  <p v-if="installed" class="text-sm text-muted">Lago ist bereits installiert. Du kannst die App über ihr Symbol öffnen.</p>
  <template v-else>
    <p v-if="platform.embedded" class="text-sm text-muted">Öffne Lago zuerst in {{ platform.ios ? 'Safari' : 'Chrome' }}. Falls du diese Option im Browsermenü nicht findest, kopiere den Link und öffne ihn dort.</p>
    <AppButton v-if="installPrompt && !platform.embedded" variant="soft" @click="$emit('install')">Zum Startbildschirm hinzufügen</AppButton>
    <AppDropdown v-model="device" class="my-3" label="Anleitung für" :options="devices" />
    <ol v-if="device === 'ios'" class="list-decimal space-y-2 pl-5 text-sm text-muted">
      <li>Öffne Lago in Safari und tippe auf <strong>Teilen</strong>.</li>
      <li>Wähle <strong>Zum Home-Bildschirm</strong>.</li>
      <li>Tippe auf <strong>Hinzufügen</strong>.</li>
    </ol>
    <ol v-else-if="device === 'android'" class="list-decimal space-y-2 pl-5 text-sm text-muted">
      <li>Öffne Lago in Chrome und tippe auf das <strong>Browsermenü</strong>.</li>
      <li>Wähle <strong>App installieren</strong> oder <strong>Zum Startbildschirm hinzufügen</strong>.</li>
      <li>Bestätige die Installation.</li>
    </ol>
    <p v-else class="text-sm text-muted">Wenn dein Browser die Installation anbietet, findest du sie oben oder im Browsermenü. Für die Anleitung auf deinem Smartphone wähle iPhone oder Android.</p>
    <p v-if="device !== 'desktop'" class="text-sm text-muted">Öffne Lago anschliessend über das neue Symbol auf dem Startbildschirm.</p>
  </template>
</template>
