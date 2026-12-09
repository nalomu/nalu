<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useConfirmStore } from "$lib/stores/confirmStore";
import { useI18n } from "$lib/i18n";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "$lib/components/ui/dialog";
import { Button } from "$lib/components/ui/button";

const confirmStore = useConfirmStore();
const { current } = storeToRefs(confirmStore);
const { t } = useI18n();

function onOpenChange(open: boolean) {
  if (!open) confirmStore.resolve(false);
}
</script>

<template>
  <Dialog :open="!!current" @update:open="onOpenChange">
    <DialogContent class="max-w-sm rounded-xl">
      <DialogHeader>
        <DialogTitle class="text-base font-semibold">{{ current?.title }}</DialogTitle>
      </DialogHeader>
      <p class="text-sm leading-relaxed text-muted-foreground">{{ current?.message }}</p>
      <DialogFooter class="mt-2 gap-2">
        <Button variant="outline" size="sm" @click="confirmStore.resolve(false)">
          {{ current?.cancelText ?? t("common.cancel") }}
        </Button>
        <Button
          :variant="current?.destructive ? 'destructive' : 'default'"
          size="sm"
          @click="confirmStore.resolve(true)"
        >
          {{ current?.confirmText ?? t("common.confirm") }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
