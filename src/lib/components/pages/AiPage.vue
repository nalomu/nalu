<script setup lang="ts">
import { Sparkles } from "lucide-vue-next";
import AiConversation from "$lib/components/AiConversation.vue";
import { useI18n } from "$lib/i18n";

const { t } = useI18n();
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-background">
    <div class="shrink-0 border-b border-border bg-background/80 px-6 py-3.5 backdrop-blur-sm">
      <div class="mx-auto flex max-w-3xl items-center gap-2.5">
        <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-gradient shadow-xs shadow-primary/25">
          <Sparkles class="h-4 w-4 text-white" />
        </div>
        <div class="min-w-0">
          <h1 class="text-sm font-semibold tracking-tight text-foreground">{{ t("dashboardExt.aiChat") }}</h1>
          <p class="truncate text-xs text-muted-foreground">查询与执行可以连续完成，需要时会向你提问。</p>
        </div>
      </div>
    </div>

    <AiConversation class="min-h-0 flex-1" />
  </div>
</template>
