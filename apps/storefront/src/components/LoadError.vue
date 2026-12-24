<script setup>
defineProps({
  message: { type: String, required: true },
})
defineEmits(["retry"])
</script>

<template>
  <div class="load-error">
    <p class="err">{{ message }}</p>
    <button class="btn" type="button" @click="$emit('retry')">Повторить</button>
  </div>
</template>
