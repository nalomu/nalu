<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import { Sparkles, ChevronDown, ChevronUp, Maximize2 } from "lucide-vue-next";
import AiConversation from "./AiConversation.vue";
import { useI18n } from "$lib/i18n";

const router = useRouter();
const { t } = useI18n();
const collapsed = ref(false);
</script>

<template>
  <div class="surface-card overflow-hidden rounded-xl">
    <div class="flex items-center gap-2 px-4 py-3">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 text-left"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      >
        <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-primary">
          <Sparkles class="h-3.5 w-3.5" />
        </span>
        <span class="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {{ t("dashboardExt.aiChat") }}
        </span>
      </button>
      <button
        type="button"
        class="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        :title="t('shell.expandToPage')"
        @click="router.push('/ai')"
      >
        <Maximize2 class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        class="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      >
        <ChevronDown v-if="collapsed" class="h-3.5 w-3.5" />
        <ChevronUp v-else class="h-3.5 w-3.5" />
      </button>
    </div>
    <AiConversation v-show="!collapsed" compact class="border-t border-border" />
  </div>
</template>
