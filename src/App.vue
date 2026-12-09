<script setup lang="ts">
import { onMounted } from "vue";
import { RouterView } from "vue-router";
import AlertModal from "$lib/components/AlertModal.vue";
import GlobalToast from "$lib/components/GlobalToast.vue";
import ConfirmDialog from "$lib/components/ConfirmDialog.vue";
import { initAlertAudioStopListener } from "$lib/utils/alertSound";

onMounted(() => {
  void initAlertAudioStopListener();
});
</script>

<template>
  <RouterView />
  <AlertModal />
  <ConfirmDialog />
  <GlobalToast />
</template>
