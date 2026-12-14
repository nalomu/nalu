<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import { emit as emitTauriEvent, listen, type UnlistenFn } from "@tauri-apps/api/event";
import Sidebar from "./Sidebar.vue";
import Topbar from "./Topbar.vue";
import AiDrawer from "./AiDrawer.vue";
import MobileTabBar from "./MobileTabBar.vue";
import CommandPalette from "./CommandPalette.vue";
import { useMobile } from "$lib/composables/useMobile";
import type { CommandItem, GroupData } from "$lib/types";
import { useI18n } from "$lib/i18n";
import { initGlobalNotifications } from "$lib/utils/notifications";
import { unlockAlertAudio } from "$lib/utils/alertSound";
import { useClipboardMonitor } from "$lib/composables/useClipboardMonitor";
import { useClipboardStore } from "$lib/stores/clipboardStore";
import { useSettingsStore } from "$lib/stores/settingsStore";
import { useUiStore } from "$lib/stores/uiStore";
import { usePomodoroStore } from "$lib/stores/pomodoroStore";
import { useSyncStore } from "$lib/stores/syncStore";
import { useToastStore } from "$lib/stores/toastStore";

const router = useRouter();
const route = useRoute();
const { t, locale, version } = useI18n();
const { isMobile, isMobilePlatform, isDesktopPlatform, isClipboardSupported, modKeySymbol, isRouteEnabled } = useMobile();
const clipboardStore = useClipboardStore();
const settingsStore = useSettingsStore();
const uiStore = useUiStore();
const pomodoroStore = usePomodoroStore();
const syncStore = useSyncStore();
const toastStore = useToastStore();
const { commandPaletteOpen } = storeToRefs(uiStore);

useClipboardMonitor();

const navCommandDefs: Array<{ id: string; path: string; keywords: string[] }> = [
  { id: "dashboard", path: "/", keywords: ["dashboard", "home", "yibiaopan", "工作台", "首页"] },
  { id: "tasks", path: "/tasks", keywords: ["tasks", "todo", "kanban", "renwu", "看板", "待办"] },
  { id: "schedule", path: "/schedule", keywords: ["schedule", "calendar", "richeng", "日历", "计划"] },
  { id: "notes", path: "/notes", keywords: ["notes", "memo", "markdown", "biji", "备忘录"] },
  { id: "pomodoro", path: "/pomodoro", keywords: ["pomodoro", "timer", "focus", "fanqie", "专注"] },
  { id: "alarm", path: "/alarm", keywords: ["alarm", "clock", "naozhong", "提醒"] },
  { id: "clipboard", path: "/clipboard", keywords: ["clipboard", "copy", "jiantieban", "复制"] },
  { id: "mysql", path: "/mysql", keywords: ["mysql", "database", "db", "sql", "数据库"] },
  { id: "ai", path: "/ai", keywords: ["ai", "assistant", "chat", "copilot", "助手"] },
  { id: "settings", path: "/settings", keywords: ["settings", "preferences", "shezhi", "配置"] },
];

function todayDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function quickAddTask(title: string) {
  const today = todayDateKey();
  try {
    const groups = await invoke<GroupData[]>("get_board", { includeFutureRecurring: false });
    const todayGroup = groups.find((g) => g.project === today) ?? groups[0];
    const targetColumnId = todayGroup?.columns[0]?.column.id;
    if (targetColumnId) {
      await invoke("add_task_to_column", { title, columnId: targetColumnId });
    } else {
      await invoke("add_task", { title, project: today });
    }
    await emitTauriEvent("ai-data-changed").catch(() => {});
    toastStore.success(t("commandPalette.quickAddTaskSuccess"));
  } catch {
    toastStore.error(t("common.error"));
  }
}

async function quickAddNote() {
  try {
    const created = await invoke<{ id: string }>("add_note", {
      title: t("notes.untitled"),
      content: "",
      tags: "",
      noteType: "memo",
    });
    toastStore.success(t("commandPalette.quickAddNoteSuccess"));
    if (created?.id) {
      void router.push({ path: "/notes", query: { id: created.id } });
    } else {
      void router.push("/notes");
    }
  } catch {
    void router.push("/notes");
  }
}

const commands = computed<CommandItem[]>(() => {
  void version.value;
  const list: CommandItem[] = [];

  // Quick Create
  list.push({
    id: "action-quick-task",
    name: t("commandPalette.quickAddTask"),
    description: t("nav.tasks"),
    category: t("commandPalette.quickCreate"),
    keywords: ["new task", "add task", "新建任务", "待办", "todo"],
    icon: "plus",
    action: () => {},
  });
  list.push({
    id: "action-quick-note",
    name: t("commandPalette.quickAddNote"),
    description: t("nav.notes"),
    category: t("commandPalette.quickCreate"),
    keywords: ["new note", "add note", "新建笔记", "备忘"],
    icon: "notes",
    action: () => quickAddNote(),
  });

  // Navigation
  for (const nav of navCommandDefs) {
    if (!isRouteEnabled(nav.id)) continue;
    list.push({
      id: `go-${nav.id}`,
      name: t(`nav.${nav.id}`),
      description: t("commandPalette.navigate"),
      category: t("commandPalette.navigate"),
      keywords: nav.keywords,
      icon: nav.id,
      action: () => {
        void router.push(nav.path);
      },
    });
  }

  // Quick Controls
  list.push({
    id: "ctrl-pomodoro-toggle",
    name: t("commandPalette.togglePomodoro"),
    description: pomodoroStore.state.is_running ? t("pomodoro.running") : t("pomodoro.paused"),
    category: t("commandPalette.quickControls"),
    keywords: ["pomodoro", "start", "pause", "番茄钟", "专注"],
    icon: "play",
    action: () => pomodoroStore.toggle(),
  });
  list.push({
    id: "ctrl-pomodoro-skip",
    name: t("commandPalette.skipPomodoro"),
    description: t("nav.pomodoro"),
    category: t("commandPalette.quickControls"),
    keywords: ["pomodoro", "skip", "跳过", "休息"],
    icon: "skip",
    action: () => pomodoroStore.skip(),
  });
  if (isClipboardSupported.value) {
    list.push({
      id: "ctrl-clipboard-toggle",
      name: t("commandPalette.toggleClipboard"),
      description: clipboardStore.monitoring ? t("dashboardExt.clipboardMonitoring") : t("dashboardExt.clipboardOff"),
      category: t("commandPalette.quickControls"),
      keywords: ["clipboard", "monitor", "剪贴板", "监听"],
      icon: "radio",
      action: () => clipboardStore.toggleMonitoring(),
    });
    list.push({
      id: "ctrl-clipboard-popup",
      name: t("commandPalette.openClipboardPopup"),
      description: t("clipboardExt.popup"),
      category: t("commandPalette.quickControls"),
      keywords: ["clipboard", "popup", "快窗"],
      icon: "popup",
      action: () => {
        void invoke("toggle_clipboard_popup").catch(() => {});
      },
    });
  }
  if (isDesktopPlatform.value) {
    list.push({
      id: "ctrl-ai-drawer",
      name: t("commandPalette.toggleAiDrawer"),
      description: t("shell.aiCopilot"),
      category: t("commandPalette.quickControls"),
      keywords: ["ai", "copilot", "drawer", "抽屉", "助手"],
      shortcut: `${modKeySymbol.value}J`,
      icon: "ai",
      action: () => {
        if (route.name === "ai") return;
        uiStore.toggleAiDrawer();
      },
    });
  }

  // Appearance & UI
  if (isDesktopPlatform.value) {
    list.push({
      id: "ui-sidebar-toggle",
      name: t("commandPalette.toggleSidebar"),
      description: uiStore.sidebarCollapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar"),
      category: t("commandPalette.appearance"),
      keywords: ["sidebar", "collapse", "侧边栏", "折叠"],
      shortcut: `${modKeySymbol.value}B`,
      icon: "sidebar",
      action: () => uiStore.toggleSidebar(),
    });
  }
  list.push({
    id: "theme-light",
    name: t("commandPalette.themeLight"),
    description: t("settings.themeLight"),
    category: t("commandPalette.appearance"),
    keywords: ["theme", "light", "浅色", "亮色"],
    icon: "sun",
    action: () => settingsStore.setThemeMode("light"),
  });
  list.push({
    id: "theme-dark",
    name: t("commandPalette.themeDark"),
    description: t("settings.themeDark"),
    category: t("commandPalette.appearance"),
    keywords: ["theme", "dark", "深色", "暗黑"],
    icon: "moon",
    action: () => settingsStore.setThemeMode("dark"),
  });
  list.push({
    id: "theme-system",
    name: t("commandPalette.themeSystem"),
    description: t("settings.themeSystem"),
    category: t("commandPalette.appearance"),
    keywords: ["theme", "system", "跟随系统"],
    icon: "monitor",
    action: () => settingsStore.setThemeMode("system"),
  });

  return list;
});

function handleKeydown(event: KeyboardEvent) {
  unlockAlertAudio();
  const meta = event.metaKey || event.ctrlKey;
  if (meta && event.key.toLowerCase() === "k") {
    event.preventDefault();
    uiStore.toggleCommandPalette();
    return;
  }
  if (isDesktopPlatform.value && meta && event.key.toLowerCase() === "j") {
    event.preventDefault();
    if (route.name === "ai") {
      uiStore.closeAiDrawer();
    } else {
      uiStore.toggleAiDrawer();
    }
    return;
  }
  if (isDesktopPlatform.value && meta && event.key.toLowerCase() === "b") {
    event.preventDefault();
    uiStore.toggleSidebar();
    return;
  }
  if (event.key === "Escape" && uiStore.aiDrawerOpen && !commandPaletteOpen.value) {
    uiStore.closeAiDrawer();
  }
}

function refreshClipboardPermissions() {
  if (isClipboardSupported.value && clipboardStore.monitoring) {
    clipboardStore.refreshDiskAccess().catch(console.error);
  }
}

function handlePointerdown() {
  unlockAlertAudio();
}

function syncTrayMenu() {
  if (!isDesktopPlatform.value) return;
  const labels: Record<string, string> = {
    open: t("tray.open"),
    dashboard: t("nav.dashboard"),
    tasks: t("nav.tasks"),
    notes: t("nav.notes"),
    clipboard: t("nav.clipboard"),
    pomodoro: t("nav.pomodoro"),
    schedule: t("nav.schedule"),
    alarm: t("nav.alarm"),
    ai: t("nav.ai"),
    mysql: t("nav.mysql"),
    settings: t("nav.settings"),
    clipboardPopup: t("tray.clipboardPopup"),
    quit: t("tray.quit"),
  };
  invoke("update_tray_menu", { labels }).catch(() => {});
}

let unlistenTrayNav: UnlistenFn | null = null;
let unlistenMobileBack: UnlistenFn | null = null;
const mobileRouteStack: string[] = [];
let restoringMobileRoute = false;

function pushMobileRoute(path: string) {
  if (!isMobilePlatform.value) return;
  if (restoringMobileRoute) {
    restoringMobileRoute = false;
    return;
  }
  if (mobileRouteStack[mobileRouteStack.length - 1] === path) return;
  mobileRouteStack.push(path);
  if (mobileRouteStack.length > 30) mobileRouteStack.shift();
}

function handleMobileBack() {
  if (commandPaletteOpen.value) {
    uiStore.closeCommandPalette();
    return;
  }
  if (mobileRouteStack.length > 1) {
    mobileRouteStack.pop();
    const previous = mobileRouteStack[mobileRouteStack.length - 1] ?? "/";
    restoringMobileRoute = true;
    void router.replace(previous);
    return;
  }
  if (route.path !== "/") {
    restoringMobileRoute = true;
    void router.replace("/");
  }
}

async function ensureMobileBackListener() {
  if (!isMobilePlatform.value || unlistenMobileBack) return;
  pushMobileRoute(route.fullPath);
  unlistenMobileBack = await listen("nalu-back-requested", handleMobileBack);
}

watch(
  () => route.name,
  (name) => {
    if (name === "ai" && uiStore.aiDrawerOpen) {
      uiStore.closeAiDrawer();
    }
  },
);

onMounted(async () => {
  window.addEventListener("focus", refreshClipboardPermissions);
  window.addEventListener("keydown", handleKeydown);
  window.addEventListener("pointerdown", handlePointerdown);
  void initGlobalNotifications();
  void pomodoroStore.init();
  void syncStore.loadConfig();
  syncTrayMenu();
  if (isDesktopPlatform.value) {
    unlistenTrayNav = await listen<string>("tray-navigate", ({ payload }) => {
      if (typeof payload === "string" && payload.startsWith("/")) {
        void router.push(payload);
      }
    });
  }
  await ensureMobileBackListener();
  if (isClipboardSupported.value && clipboardStore.monitoring) {
    invoke("register_clipboard_shortcut", { shortcut: settingsStore.clipboardShortcut }).catch(() => {});
  }
});

watch(locale, syncTrayMenu);
watch(() => route.fullPath, pushMobileRoute, { immediate: true });
watch(
  isMobilePlatform,
  () => {
    void ensureMobileBackListener();
  },
  { immediate: true },
);
watch(
  [() => clipboardStore.monitoring, isClipboardSupported],
  ([enabled, supported]) => {
    if (!supported) return;
    if (enabled) {
      invoke("register_clipboard_shortcut", { shortcut: settingsStore.clipboardShortcut }).catch(() => {});
    } else {
      invoke("unregister_clipboard_shortcut").catch(() => {});
    }
  },
);

onBeforeUnmount(() => {
  window.removeEventListener("focus", refreshClipboardPermissions);
  window.removeEventListener("keydown", handleKeydown);
  window.removeEventListener("pointerdown", handlePointerdown);
  unlistenTrayNav?.();
  unlistenMobileBack?.();
});
</script>

<template>
  <!-- Desktop layout (Linear / Raycast Workbench Shell) -->
  <div v-if="!isMobile" class="flex h-screen overflow-hidden bg-background text-foreground">
    <Sidebar />

    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <Topbar />

      <div class="flex min-h-0 flex-1 overflow-hidden">
        <main class="min-w-0 flex-1 overflow-y-auto">
          <p v-if="clipboardStore.monitorError" role="alert" class="mx-6 mt-4 text-xs font-medium text-destructive">
            {{ t("clipboard.monitorFailed") }}
          </p>

          <RouterView />
        </main>

        <AiDrawer />
      </div>
    </div>
  </div>

  <!-- Mobile layout (preserved unchanged) -->
  <div v-if="isMobile" class="mobile-shell flex h-screen flex-col overflow-hidden bg-background text-foreground">
    <main class="mobile-main flex-1 overflow-y-auto">
      <RouterView v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
    </main>
    <MobileTabBar />
  </div>

  <CommandPalette
    :open="commandPaletteOpen"
    :commands="commands"
    :on-quick-add-task="quickAddTask"
    @close="uiStore.closeCommandPalette()"
    @execute="(command) => command.action()"
  />
</template>
