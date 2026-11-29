<script setup>
import { ref } from 'vue';
import { installed, installPrompt, platformInfo } from '../install.js';
import AppButton from './ui/AppButton.vue';
import Icon from '../Icon.vue';

defineEmits(['install']);
const platform = platformInfo();
const device = ref(platform.ios ? 'ios' : platform.android ? 'android' : 'desktop');
const devices = { ios: 'iPhone und iPad', android: 'Android', desktop: 'Desktop' };
const dropdown = ref(null);
const trigger = ref(null);

function closeDropdown() {
  if (!dropdown.value?.open) return;
  dropdown.value.open = false;
  trigger.value.focus();
}

function selectDevice(value) {
  device.value = value;
  closeDropdown();
}
</script>

<template>
  <p v-if="installed" class="text-sm text-muted">Lago ist bereits installiert. Du kannst die App über ihr Symbol öffnen.</p>
  <template v-else>
    <p v-if="platform.embedded" class="text-sm text-muted">Öffne Lago zuerst in {{ platform.ios ? 'Safari' : 'Chrome' }}. Falls du diese Option im Browsermenü nicht findest, kopiere den Link und öffne ihn dort.</p>
    <AppButton v-if="installPrompt && !platform.embedded" variant="soft" @click="$emit('install')">Zum Startbildschirm hinzufügen</AppButton>
    <div class="my-3">
      <span id="install-device-label" class="mb-1.5 block text-[13px] font-bold">Anleitung für</span>
      <details ref="dropdown" class="group relative"
        @keydown.esc="closeDropdown"
        @focusout="event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }">
        <summary ref="trigger" aria-labelledby="install-device-label install-device-value"
          class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
          <span id="install-device-value">{{ devices[device] }}</span>
          <Icon name="next" class="size-4! rotate-90 text-muted group-open:-rotate-90" />
        </summary>
        <div class="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl border border-line bg-panel shadow-lg">
          <button v-for="(label, value) in devices" :key="value" type="button" :aria-pressed="device === value"
            class="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left hover:bg-control focus-visible:-outline-offset-2"
            @click="selectDevice(value)">
            {{ label }}
            <Icon v-if="device === value" name="check" class="size-4! text-on-wash" />
          </button>
        </div>
      </details>
    </div>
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
