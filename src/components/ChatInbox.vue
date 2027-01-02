<script setup>
import { computed, reactive } from 'vue';
import { latestReaction, unreadActivity } from '../chat-activity.js';
import Icon from '../Icon.vue';
import UnreadBadge from './UnreadBadge.vue';
import { memberColor } from '../member-color.js';

const props = defineProps({ crews: Array, events: Array, labelDate: Function });
defineEmits(['open']);
const collapsed = reactive({ Crews: false, Termine: false });
const sections = computed(() => [
  { title: 'Crews', rows: props.crews },
  { title: 'Termine', rows: props.events }
].filter(section => section.rows.length));
</script>

<template>
  <p v-if="!sections.length" class="text-sm text-muted">Sobald du zu einem Termin eingeladen bist oder selbst einen erstellst, erscheint hier der Chat.</p>
  <section v-for="{ title, rows } in sections" :key="title" :aria-label="title">
    <button v-if="crews.length" type="button" class="flex min-h-12 w-full items-center gap-2 text-left font-bold text-on-wash"
      :aria-expanded="!collapsed[title]" @click="collapsed[title] = !collapsed[title]">
      <span class="flex-1">{{ title }} <span class="text-sm font-normal">{{ rows.length }}</span></span>
      <UnreadBadge v-if="collapsed[title]" :count="rows.reduce((sum, row) => sum + unreadActivity(row), 0)" />
      <Icon name="next" :class="{ 'rotate-90': !collapsed[title] }" />
    </button>
    <div v-show="!crews.length || !collapsed[title]">
      <button v-for="row in rows" :key="row.id" type="button" class="flex min-h-20 w-full items-center gap-3 border-b border-line py-3 text-left"
        @click="$emit('open', row)">
        <template v-if="row.crew">
          <img v-if="row.cover_version" :src="'/api/crews/' + encodeURIComponent(row.id) + '/chat/cover?v=' + row.cover_version" alt="" class="size-12 shrink-0 rounded-full object-cover">
          <span v-else class="grid size-12 shrink-0 place-content-center rounded-full bg-wash text-on-wash"><Icon name="crew" /></span>
        </template>
        <img v-else-if="row.photo" :src="row.photo" alt="" class="size-12 shrink-0 rounded-xl object-cover">
        <span v-else class="grid size-12 shrink-0 place-content-center rounded-xl bg-panel text-center leading-tight">
          <strong>{{ row.date.slice(8) }}</strong><small>{{ labelDate(row.date, { month: 'short' }) }}</small>
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate" :class="unreadActivity(row) ? 'font-bold' : 'font-normal'">{{ row.title }}</span>
          <small class="block truncate text-muted"><template v-if="latestReaction(row)"><span :style="{ color: memberColor(latestReaction(row).sender_id) }">{{ latestReaction(row).sender }}</span> reagierte mit {{ latestReaction(row).emoji }}</template>
            <template v-else-if="row.latest_message"><span :style="{ color: memberColor(row.latest_message.sender_id) }">{{ row.latest_message.sender }}</span>: {{ row.latest_message.body }}</template><template v-else>Noch keine Nachrichten</template></small>
        </span>
        <span v-if="row.muted" aria-label="Stummgeschaltet"><Icon name="muted" class="size-4! text-muted" /></span>
        <UnreadBadge :count="unreadActivity(row)" /><Icon name="next" />
      </button>
    </div>
  </section>
</template>
