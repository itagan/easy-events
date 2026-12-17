<script setup lang="ts">
import { ref, onMounted } from "vue";
defineProps<{ title: string }>();
defineEmits(["close"]);
const el = ref<HTMLDialogElement>();
onMounted(() => el.value?.showModal());
</script>
<template>
  <dialog
    ref="el"
    class="ticketSheet"
    :aria-label="title"
    @keydown.esc.stop
    @cancel.prevent="$emit('close')"
  >
    <h3>
      {{ title }}<span class="space" /><button @click="$emit('close')">
        关闭
      </button>
    </h3>
    <slot />
  </dialog>
</template>
<style scoped>
.ticketSheet {
  border: 1px solid var(--line);
  padding: 22px;
  border-radius: 14px;
  min-width: 390px;
  max-width: 85vw;
  max-height: 85vh;
  color: #203b39;
  box-shadow: 0 16px 55px #193b4233;
}
.ticketSheet::backdrop {
  background: #16333660;
}
</style>
