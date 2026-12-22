<script setup lang="ts">
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import {
  Search,
  Sparkles,
  Sun,
  Moon,
  Monitor,
  Timer,
  Play,
  Pause,
  Volume2,
  VolumeX,
  LayoutDashboard,
  CheckSquare,
  FileText,
  Scissors,
  Calendar,
  Database,
  AlarmClock,
  Settings,
} from "lucide-vue-next";
import { useI18n } from "$lib/i18n";
import { useMobile } from "$lib/composables/useMobile";
import { useUiStore } from "$lib/stores/uiStore";
import { useSettingsStore } from "$lib/stores/settingsStore";
import { usePomodoroStore } from "$lib/stores/pomodoroStore";
import type { ThemeMode } from "$lib/utils/theme";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { modKeySymbol } = useMobile();
const uiStore = useUiStore();
const settingsStore = useSettingsStore();
const pomodoroStore = usePomodoroStore();

const { theme } = storeToRefs(settingsStore);
const { aiDrawerOpen } = storeToRefs(uiStore);
const { state: pomodoroState, flowConfig: pomodoroFlowConfig, formattedTime, isActiveSession } = storeToRefs(pomodoroStore);

const routeMetaMap: Record<string, { labelKey: string; icon: typeof LayoutDashboard }> = {
  dashboard: { labelKey: "nav.dashboard", icon: LayoutDashboard },
  tasks: { labelKey: "nav.tasks", icon: CheckSquare },
  notes: { labelKey: "nav.notes", icon: FileText },
  clipboard: { labelKey: "nav.clipboard", icon: Scissors },
  pomodoro: { labelKey: "nav.pomodoro", icon: Timer },
  schedule: { labelKey: "nav.schedule", icon: Calendar },
  mysql: { labelKey: "nav.mysql", icon: Database },
  alarm: { labelKey: "nav.alarm", icon: AlarmClock },
  ai: { labelKey: "nav.ai", icon: Sparkles },
  settings: { labelKey: "nav.settings", icon: Settings },
};

const currentMeta = computed(() => {
  const name = String(route.name || "dashboard");
  return routeMetaMap[name] ?? routeMetaMap.dashboard;
});

const themeOrder: ThemeMode[] = ["light", "dark", "system"];
function cycleTheme() {
  const idx = themeOrder.indexOf(theme.value);
  const next = themeOrder[(idx + 1) % themeOrder.length];
  settingsStore.setThemeMode(next);
}

const themeTitle = computed(() => {
  if (theme.value === "light") return `${t("shell.themeCycle")} · ${t("settings.themeLight")}`;
  if (theme.value === "dark") return `${t("shell.themeCycle")} · ${t("settings.themeDark")}`;
  return `${t("shell.themeCycle")} · ${t("settings.themeSystem")}`;
});

function handleAiToggle() {
  if (route.name === "ai") {
    uiStore.closeAiDrawer();
    return;
  }
  uiStore.toggleAiDrawer();
}
</script>

<template>
  <header
    data-tauri-drag-region
    class="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/90 px-4 backdrop-blur-md select-none"
  >
    <!-- Left: Current module context -->
    <div data-tauri-drag-region class="flex min-w-0 items-center gap-2">
      <component :is="currentMeta.icon" class="h-4 w-4 shrink-0 text-muted-foreground" />
      <span class="truncate text-[13px] font-medium text-foreground">{{ t(currentMeta.labelKey) }}</span>
    </div>

    <!-- Center: Raycast-style quick command bar -->
    <button
      type="button"
      data-tauri-drag-region="false"
      class="hidden h-7 w-full max-w-[300px] items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs text-muted-foreground shadow-xs transition-colors hover:border-primary/35 hover:text-foreground md:flex"
      @click="uiStore.openCommandPalette()"
    >
      <Search class="h-3.5 w-3.5 shrink-0 text-subtle-foreground" />
      <span class="flex-1 truncate text-left">{{ t("shell.searchPlaceholder") }}</span>
      <kbd class="kbd-chip">{{ modKeySymbol }}K</kbd>
    </button>

    <!-- Right: Status pills & global controls -->
    <div data-tauri-drag-region="false" class="flex shrink-0 items-center gap-1.5">
      <!-- Compact search icon on narrow desktop -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground md:hidden"
        :title="`${t('shell.searchPlaceholder')} (${modKeySymbol}K)`"
        @click="uiStore.openCommandPalette()"
      >
        <Search class="h-3.5 w-3.5" />
      </button>

      <!-- Live Pomodoro Status Pill -->
      <div
        class="flex h-7 items-center overflow-hidden rounded-lg border text-xs transition-colors"
        :class="
          pomodoroState.is_running
            ? pomodoroState.is_break
              ? 'border-success/35 bg-success/10 text-success'
              : 'border-primary/35 bg-accent text-accent-foreground'
            : 'border-border bg-card text-muted-foreground hover:border-border'
        "
      >
        <button
          type="button"
          class="flex h-full items-center gap-1.5 px-2 transition-colors hover:bg-secondary/60"
          :title="t('nav.pomodoro')"
          @click="router.push('/pomodoro')"
        >
          <span
            v-if="pomodoroState.is_running"
            class="h-1.5 w-1.5 rounded-full animate-pulse"
            :class="pomodoroState.is_break ? 'bg-success' : 'bg-primary'"
          />
          <Timer v-else class="h-3.5 w-3.5 shrink-0" />
          <span v-if="isActiveSession" class="font-mono text-[11px] font-semibold tabular-nums">
            {{ formattedTime }}
          </span>
        </button>
        <button
          type="button"
          class="flex h-full items-center justify-center border-l border-border/70 px-1.5 transition-colors hover:bg-secondary/80"
          :title="pomodoroState.is_running ? t('pomodoro.pause') : t('pomodoro.start')"
          :aria-label="pomodoroState.is_running ? t('pomodoro.pause') : t('pomodoro.start')"
          @click="pomodoroStore.toggle()"
        >
          <Pause v-if="pomodoroState.is_running" class="h-3 w-3" />
          <Play v-else class="h-3 w-3" />
        </button>
        <button
          type="button"
          class="flex h-full items-center justify-center border-l border-border/70 px-1.5 transition-colors hover:bg-secondary/80"
          :class="pomodoroFlowConfig.muted ? 'text-warning' : ''"
          :title="pomodoroFlowConfig.muted ? t('pomodoro.unmute') : t('pomodoro.mute')"
          :aria-label="pomodoroFlowConfig.muted ? t('pomodoro.unmute') : t('pomodoro.mute')"
          @click="pomodoroStore.toggleMute()"
        >
          <VolumeX v-if="pomodoroFlowConfig.muted" class="h-3 w-3" />
          <Volume2 v-else class="h-3 w-3" />
        </button>
      </div>

      <!-- Theme cycle -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        :title="themeTitle"
        :aria-label="themeTitle"
        @click="cycleTheme"
      >
        <Sun v-if="theme === 'light'" class="h-3.5 w-3.5" />
        <Moon v-else-if="theme === 'dark'" class="h-3.5 w-3.5" />
        <Monitor v-else class="h-3.5 w-3.5" />
      </button>

      <!-- Global AI Drawer toggle -->
      <button
        type="button"
        class="flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors"
        :class="
          aiDrawerOpen || route.name === 'ai'
            ? 'border-primary/40 bg-accent text-accent-foreground'
            : 'border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground'
        "
        :title="`${t('shell.aiCopilot')} (${modKeySymbol}J)`"
        @click="handleAiToggle"
      >
        <Sparkles class="h-3.5 w-3.5 text-primary" />
        <span class="hidden sm:inline">{{ t("shell.aiCopilot") }}</span>
        <kbd class="kbd-chip hidden lg:inline-flex">{{ modKeySymbol }}J</kbd>
      </button>
    </div>
  </header>
</template>
