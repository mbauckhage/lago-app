<script setup>
import FormField from './FormField.vue';

defineProps({
  label: { type: String, required: true },
  required: Boolean,
  max: String
});

const time = defineModel({ type: String, required: true });
</script>

<template>
  <FormField compact>
    {{ label }}
    <input v-model="time" type="time" class="appearance-none" :required="required" :max="max">
  </FormField>
</template>

<style scoped>
input {
  color: #f4f4f4;
  -webkit-text-fill-color: currentColor;
}
input::-webkit-datetime-edit {
  color: inherit;
  -webkit-text-fill-color: currentColor;
}

input::-webkit-date-and-time-value {
  color: inherit;
  -webkit-text-fill-color: currentColor;
}
</style>
