<script setup lang="ts">
import { useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { Sparkles, Maximize2, X } from "lucide-vue-next";
import AiConversation from "./AiConversation.vue";
import { useUiStore } from "$lib/stores/uiStore";
import { useI18n } from "$lib/i18n";

const router = useRouter();
const uiStore = useUiStore();
const { aiDrawerOpen } = storeToRefs(uiStore);
const { t } = useI18n();

function openFullPage() {
  uiStore.closeAiDrawer();
  void router.push("/ai");
}
</script>

<template>
  <Transition name="drawer">
    <aside
      v-if="aiDrawerOpen"
      class="flex h-full w-[380px] max-w-[44vw] shrink-0 flex-col border-l border-border bg-card shadow-xl"
      aria-label="AI Copilot Drawer"
    >
      <div class="flex h-11 shrink-0 items-center justify-between border-b border-border px-3.5">
        <div class="flex items-center gap-2">
          <div class="flex h-6 w-6 items-center justify-center rounded-md bg-brand-gradient">
            <Sparkles class="h-3.5 w-3.5 text-white" />
          </div>
          <span class="text-xs font-semibold text-foreground">{{ t("shell.aiCopilot") }}</span>
        </div>
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            :title="t('shell.expandToPage')"
            @click="openFullPage"
          >
            <Maximize2 class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            :title="`${t('shell.closeDrawer')} (Esc)`"
            @click="uiStore.closeAiDrawer()"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <AiConversation class="min-h-0 flex-1" />
    </aside>
  </Transition>
</template>
