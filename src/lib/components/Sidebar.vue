<script setup lang="ts">
import { version as packageVersion } from "../../../package.json";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import {
  LayoutDashboard,
  CheckSquare,
  FileText,
  Scissors,
  Timer,
  Calendar,
  Database,
  AlarmClock,
  Settings,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-vue-next";
import { getVersion } from "@tauri-apps/api/app";
import { useI18n } from "$lib/i18n";
import { useMobile } from "$lib/composables/useMobile";
import { useUiStore } from "$lib/stores/uiStore";
import { usePomodoroStore } from "$lib/stores/pomodoroStore";
import { useClipboardStore } from "$lib/stores/clipboardStore";
import { useSyncStore } from "$lib/stores/syncStore";

const route = useRoute();
const router = useRouter();
const { t, version } = useI18n();
const { isRouteEnabled, isMacOS, modKeySymbol } = useMobile();
const uiStore = useUiStore();
const pomodoroStore = usePomodoroStore();
const clipboardStore = useClipboardStore();
const syncStore = useSyncStore();

const { sidebarCollapsed } = storeToRefs(uiStore);
const { state: pomodoroState, formattedTime: pomodoroTime } = storeToRefs(pomodoroStore);
const { monitoring: clipboardMonitoring } = storeToRefs(clipboardStore);

const appVersion = ref("");
onMounted(async () => {
  try {
    appVersion.value = await getVersion();
  } catch {
    appVersion.value = packageVersion;
  }
});

interface NavItemDef {
  id: string;
  path: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
}

interface NavGroupDef {
  id: string;
  titleKey: string;
  items: NavItemDef[];
}

const groupDefs: NavGroupDef[] = [
  {
    id: "workspace",
    titleKey: "shell.groupWorkspace",
    items: [
      { id: "dashboard", path: "/", labelKey: "dashboard", icon: LayoutDashboard },
      { id: "tasks", path: "/tasks", labelKey: "tasks", icon: CheckSquare },
      { id: "schedule", path: "/schedule", labelKey: "schedule", icon: Calendar },
      { id: "notes", path: "/notes", labelKey: "notes", icon: FileText },
    ],
  },
  {
    id: "focus",
    titleKey: "shell.groupFocus",
    items: [
      { id: "pomodoro", path: "/pomodoro", labelKey: "pomodoro", icon: Timer },
      { id: "alarm", path: "/alarm", labelKey: "alarm", icon: AlarmClock },
    ],
  },
  {
    id: "utilities",
    titleKey: "shell.groupUtilities",
    items: [
      { id: "clipboard", path: "/clipboard", labelKey: "clipboard", icon: Scissors },
      { id: "mysql", path: "/mysql", labelKey: "mysql", icon: Database },
      { id: "ai", path: "/ai", labelKey: "ai", icon: Sparkles },
    ],
  },
];

const navGroups = computed(() => {
  void version.value;
  return groupDefs
    .map((group) => ({
      ...group,
      title: t(group.titleKey),
      items: group.items
        .filter((item) => isRouteEnabled(item.id))
        .map((item) => ({
          ...item,
          label: t(`nav.${item.labelKey}`),
        })),
    }))
    .filter((group) => group.items.length > 0);
});

const settingsEnabled = computed(() => isRouteEnabled("settings"));
const settingsLabel = computed(() => {
  void version.value;
  return t("nav.settings");
});

const syncDotClass = computed(() => {
  if (!syncStore.isConfigured) return "bg-muted-foreground/35";
  if (syncStore.statusText === "syncing") return "bg-warning animate-pulse";
  if (syncStore.statusText === "error") return "bg-destructive";
  return "bg-success";
});

const syncTooltip = computed(() => {
  if (!syncStore.isConfigured) return t("shell.syncOff");
  if (syncStore.statusText === "syncing") return t("shell.syncSyncing");
  if (syncStore.statusText === "error") return t("shell.syncError");
  return t("shell.syncConnected");
});
</script>

<template>
  <aside
    class="flex h-full shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out select-none"
    :class="sidebarCollapsed ? 'w-[58px]' : 'w-[224px]'"
  >
    <!-- Traffic-lights drag strip (macOS) + Brand header -->
    <div
      data-tauri-drag-region
      class="flex shrink-0 items-center justify-between pb-2.5"
      :class="[
        isMacOS ? 'pt-9' : 'pt-3',
        sidebarCollapsed ? 'flex-col gap-2 px-2' : 'px-3.5',
      ]"
    >
      <button
        type="button"
        class="flex min-w-0 items-center gap-2 rounded-lg p-0.5 text-left transition-opacity hover:opacity-90"
        :title="sidebarCollapsed ? 'Nalu' : undefined"
        @click="router.push('/')"
      >
        <div
          class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-gradient text-xs font-bold text-white shadow-xs shadow-primary/25"
        >
          N
        </div>
        <div v-if="!sidebarCollapsed" class="flex min-w-0 items-baseline gap-1.5">
          <span class="truncate text-sm font-semibold tracking-tight text-foreground">Nalu</span>
          <span v-if="appVersion" class="text-[10px] font-mono tabular-nums text-subtle-foreground">
            v{{ appVersion }}
          </span>
        </div>
      </button>

      <button
        type="button"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        :title="`${sidebarCollapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')} (${modKeySymbol}B)`"
        :aria-label="sidebarCollapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')"
        @click="uiStore.toggleSidebar()"
      >
        <PanelLeftOpen v-if="sidebarCollapsed" class="h-3.5 w-3.5" />
        <PanelLeftClose v-else class="h-3.5 w-3.5" />
      </button>
    </div>

    <!-- Single <nav> enclosing both grouped links and pinned Settings footer -->
    <nav class="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto px-2 py-2">
      <div class="space-y-4">
        <div v-for="(group, groupIdx) in navGroups" :key="group.id">
          <div
            v-if="!sidebarCollapsed"
            class="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-subtle-foreground"
          >
            {{ group.title }}
          </div>
          <div v-else-if="groupIdx > 0" class="mx-2 mb-2 border-t border-border/80" />

          <div class="space-y-0.5">
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              :title="sidebarCollapsed ? item.label : undefined"
              :aria-label="item.label"
              class="group relative flex w-full items-center rounded-lg text-[13px] transition-colors"
              :class="[
                sidebarCollapsed ? 'justify-center px-0 py-2' : 'gap-2.5 px-2.5 py-1.5',
                route.name === item.id
                  ? 'bg-accent font-medium text-accent-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-secondary/80 hover:text-foreground',
              ]"
              @click="router.push(item.path)"
            >
              <span
                v-if="route.name === item.id"
                class="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary"
              />
              <component
                :is="item.icon"
                class="h-4 w-4 shrink-0 transition-colors"
                :class="route.name === item.id ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'"
              />
              <span v-if="!sidebarCollapsed" class="truncate">{{ item.label }}</span>

              <!-- Live status badges (aria-hidden so button accessible name remains clean) -->
              <template v-if="item.id === 'pomodoro' && pomodoroState.is_running">
                <span
                  v-if="!sidebarCollapsed"
                  aria-hidden="true"
                  class="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums"
                  :class="pomodoroState.is_break ? 'bg-success/15 text-success' : 'bg-primary/15 text-primary'"
                >
                  <span
                    class="h-1.5 w-1.5 rounded-full animate-pulse"
                    :class="pomodoroState.is_break ? 'bg-success' : 'bg-primary'"
                  />
                  {{ pomodoroTime }}
                </span>
                <span
                  v-else
                  aria-hidden="true"
                  class="absolute right-2 top-2 h-1.5 w-1.5 rounded-full animate-pulse"
                  :class="pomodoroState.is_break ? 'bg-success' : 'bg-primary'"
                />
              </template>

              <template v-else-if="item.id === 'clipboard' && clipboardMonitoring">
                <span
                  aria-hidden="true"
                  class="h-1.5 w-1.5 rounded-full bg-success"
                  :class="sidebarCollapsed ? 'absolute right-2 top-2' : 'ml-auto'"
                />
              </template>
            </button>
          </div>
        </div>
      </div>

      <!-- Bottom pinned Settings + Sync indicator -->
      <div v-if="settingsEnabled" class="mt-3 border-t border-border/80 pt-2">
        <button
          type="button"
          :title="sidebarCollapsed ? `${settingsLabel} · ${syncTooltip}` : undefined"
          :aria-label="settingsLabel"
          class="group relative flex w-full items-center rounded-lg text-[13px] transition-colors"
          :class="[
            sidebarCollapsed ? 'justify-center px-0 py-2' : 'gap-2.5 px-2.5 py-1.5',
            route.name === 'settings'
              ? 'bg-accent font-medium text-accent-foreground shadow-xs'
              : 'text-muted-foreground hover:bg-secondary/80 hover:text-foreground',
          ]"
          @click="router.push('/settings')"
        >
          <span
            v-if="route.name === 'settings'"
            class="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary"
          />
          <Settings
            class="h-4 w-4 shrink-0"
            :class="route.name === 'settings' ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'"
          />
          <span v-if="!sidebarCollapsed" class="truncate">{{ settingsLabel }}</span>
          <span
            aria-hidden="true"
            :title="syncTooltip"
            class="h-2 w-2 shrink-0 rounded-full"
            :class="[syncDotClass, sidebarCollapsed ? 'absolute right-2 top-2' : 'ml-auto']"
          />
        </button>
      </div>
    </nav>
  </aside>
</template>
