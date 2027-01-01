<script setup>
import { computed, ref, watch } from 'vue';
import AppSheet from './ui/AppSheet.vue';
import AppButton from './ui/AppButton.vue';
import { memberColor } from '../member-color.js';
import { chatReactions } from '../../shared/chat-reactions.js';
import vHorizontalSwipe from '../horizontal-swipe.js';

const props = defineProps({ message: Object, me: Object, busy: Boolean, error: String });
const emit = defineEmits(['react', 'close']);
const sheet = ref(null);
const selected = ref(null);
const groups = computed(() => props.message?.reactions ?? []);
const total = computed(() => groups.value.reduce((count, group) => count + group.count, 0));
const filtered = computed(() => selected.value === null ? groups.value : groups.value.filter(group => group.emoji === selected.value));
const mine = computed(() => groups.value.find(group => group.mine));
const action = computed(() => mine.value?.emoji === selected.value ? 'Meine Reaktion entfernen'
  : mine.value ? 'Meine Reaktion ändern' : 'Reagieren');
let backdropPressed = false;

function close() { sheet.value?.close(); }
function show(emoji) {
  selected.value = emoji;
  sheet.value?.showModal();
}
function recordBackdrop(event) {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  backdropPressed = event.target === event.currentTarget &&
    (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom);
}
watch(groups, groups => {
  if (selected.value !== null && !groups.some(group => group.emoji === selected.value)) selected.value = null;
});
watch(() => props.message, message => { if (!message) close(); });
defineExpose({ show, close });
</script>

<template>
  <AppSheet ref="sheet" v-horizontal-swipe="{ complete: close, leftEdge: true }"
    @close="$emit('close')" @pointerdown="recordBackdrop" @click.self="backdropPressed && close()">
    <template #title>Reaktionen</template>
    <div class="flex flex-wrap gap-2 pb-3" role="group" aria-label="Reaktionen filtern">
      <button type="button" class="min-h-10 rounded-full border px-3 text-sm font-semibold"
        :class="selected === null ? 'border-brand bg-brand/15' : 'border-line bg-panel'"
        :aria-pressed="selected === null" data-no-horizontal-swipe @click="selected = null">Alle {{ total }}</button>
      <button v-for="group in groups" :key="group.emoji" type="button" data-no-horizontal-swipe
        class="inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm"
        :class="selected === group.emoji ? 'border-brand bg-brand/15' : 'border-line bg-panel'"
        :aria-label="(chatReactions[group.emoji] ?? group.emoji) + ', ' + group.count"
        :aria-pressed="selected === group.emoji" @click="selected = group.emoji">
        <span aria-hidden="true">{{ group.emoji }}</span>{{ group.count }}
      </button>
    </div>
    <ul v-if="total" class="m-0 max-h-[45dvh] divide-y divide-line overflow-y-auto" aria-label="Mitglieder">
      <template v-for="group in filtered" :key="group.emoji">
        <li v-for="member in group.members" :key="member.id" class="flex min-h-12 items-center gap-3 py-2">
          <span class="min-w-0 flex-1 wrap-anywhere font-semibold" :style="{ color: memberColor(member.id) }">
            {{ member.name }}<span v-if="member.id === me.id" class="ml-1 text-xs font-normal text-muted">(Du)</span>
          </span>
          <span class="text-xl" :aria-label="chatReactions[group.emoji] ?? group.emoji">{{ group.emoji }}</span>
        </li>
      </template>
    </ul>
    <p v-else class="my-4 text-sm text-muted">Keine Reaktionen mehr.</p>
    <p v-if="error" class="my-2 text-sm text-danger" role="alert">{{ error }}</p>
    <AppButton v-if="selected !== null" variant="soft" class="mt-3 w-full" :disabled="busy"
      @click="$emit('react', selected)">{{ action }}</AppButton>
  </AppSheet>
</template>
