<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { useRouter } from "vue-router";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  CheckSquare,
  FileText,
  Calendar,
  Scissors,
  Timer,
  Database,
  AlarmClock,
  Settings,
  Circle,
  Radio,
  Copy,
  Type,
  Image as ImageIcon,
  Sparkles,
  Play,
  Pause,
  SkipForward,
  Clock,
  ChevronRight,
  Volume2,
  GripHorizontal,
  Plus,
  LayoutGrid,
  Check,
  RotateCcw,
} from "lucide-vue-next";
import type { Task, Note, ClipboardEntry, Alarm } from "$lib/types";
import { useClipboardStore } from "$lib/stores/clipboardStore";
import { useSettingsStore } from "$lib/stores/settingsStore";
import { usePomodoroStore } from "$lib/stores/pomodoroStore";
import { useToastStore } from "$lib/stores/toastStore";
import { useI18n } from "$lib/i18n";
import AiChatWidget from "$lib/components/AiChatWidget.vue";
import Switch from "$lib/components/ui/Switch.vue";
import Badge from "$lib/components/ui/Badge.vue";
import { useAiRefresh } from "$lib/composables/useAiRefresh";
import { useMobile } from "$lib/composables/useMobile";
import { playAlertChime } from "$lib/utils/alertSound";

const router = useRouter();
const { t, locale } = useI18n();
const { isMobile, isMobilePlatform, isClipboardSupported, isRouteEnabled } = useMobile();
const clipboard = useClipboardStore();
const settings = useSettingsStore();
const pomodoroStore = usePomodoroStore();
const toastStore = useToastStore();

const { monitoring } = storeToRefs(clipboard);
const { displayName, soundSettings } = storeToRefs(settings);
const {
  state: pomodoroState,
  formattedTime: pomodoroFormattedTime,
  progress: pomodoroProgress,
} = storeToRefs(pomodoroStore);

const tasks = ref<Task[]>([]);
const editingId = ref<string | null>(null);
const editTitle = ref("");
const quickTaskTitle = ref("");
const addingQuickTask = ref(false);
const editingDisplayName = ref(false);
const displayNameDraft = ref(displayName.value);
type NotePreview = Pick<Note, "id" | "title" | "content" | "tags">;
const overview = ref<{ total: number; recent: NotePreview[] }>({ total: 0, recent: [] });
const entries = ref<ClipboardEntry[]>([]);
const alarms = ref<Alarm[]>([]);
const pendingTasks = computed(() => tasks.value.filter((task) => !task.done));
const doneTasks = computed(() => tasks.value.filter((task) => task.done));
const animatedPendingCount = ref(0);
const soundVolumePercent = computed(() => Math.round(soundSettings.value.volume * 100));

const todayLabel = computed(() => {
  const now = new Date();
  return new Intl.DateTimeFormat(locale.value === "zh" ? "zh-CN" : "en-US", {
    month: "short",
    day: "numeric",
    weekday: "short",
  }).format(now);
});

const DASHBOARD_WIDGET_ORDER_KEY = "nalu-dashboard-widget-order-v1";
const DEFAULT_DASHBOARD_WIDGET_ORDER = [
  "focusAndNext",
  "quickControls",
  "nextTasks",
  "stats",
  "alarms",
  "clipboard",
  "recentNotes",
  "aiWidget",
  "quickNav",
] as const;

type DashboardWidgetId = (typeof DEFAULT_DASHBOARD_WIDGET_ORDER)[number];
type DashboardWidgetDefinition = {
  id: DashboardWidgetId;
  titleKey: string;
  desktopOnly?: boolean;
  mobileOnly?: boolean;
  desktopSpan: string;
};

const dashboardWidgets: DashboardWidgetDefinition[] = [
  { id: "focusAndNext", titleKey: "dashboard.upcoming", desktopOnly: true, desktopSpan: "lg:col-span-7" },
  { id: "quickControls", titleKey: "dashboardExt.quickControls", desktopSpan: "lg:col-span-5" },
  { id: "nextTasks", titleKey: "dashboard.recentTasks", desktopSpan: "lg:col-span-7" },
  { id: "stats", titleKey: "dashboardExt.stats", desktopSpan: "lg:col-span-5" },
  { id: "alarms", titleKey: "nav.alarm", desktopOnly: true, desktopSpan: "lg:col-span-6" },
  { id: "clipboard", titleKey: "dashboardExt.clipboardStatus", desktopOnly: true, desktopSpan: "lg:col-span-6" },
  { id: "recentNotes", titleKey: "dashboard.recentNotes", desktopSpan: "lg:col-span-6" },
  { id: "aiWidget", titleKey: "nav.ai", desktopSpan: "lg:col-span-6" },
  { id: "quickNav", titleKey: "dashboardExt.quickNav", mobileOnly: true, desktopSpan: "lg:col-span-12" },
];

const dashboardWidgetIds = new Set<DashboardWidgetId>(DEFAULT_DASHBOARD_WIDGET_ORDER);
const dashboardLayoutEditing = ref(false);
const widgetOrder = ref<DashboardWidgetId[]>(loadDashboardWidgetOrder());
const draggedWidgetId = ref<DashboardWidgetId | null>(null);
const widgetDropTarget = ref<{ id: DashboardWidgetId; position: "before" | "after" } | null>(null);
const widgetDrag = ref<{
  widgetId: DashboardWidgetId;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
} | null>(null);

let interval: ReturnType<typeof setInterval>;
let countTimer: ReturnType<typeof setInterval> | null = null;

function isDashboardWidgetId(value: unknown): value is DashboardWidgetId {
  return typeof value === "string" && dashboardWidgetIds.has(value as DashboardWidgetId);
}

function normalizeDashboardWidgetOrder(value: unknown): DashboardWidgetId[] {
  const incoming = Array.isArray(value) ? value.filter(isDashboardWidgetId) : [];
  const seen = new Set<DashboardWidgetId>();
  const normalized = incoming.filter((id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  for (const id of DEFAULT_DASHBOARD_WIDGET_ORDER) {
    if (!seen.has(id)) normalized.push(id);
  }
  return normalized;
}

function loadDashboardWidgetOrder(): DashboardWidgetId[] {
  try {
    const saved = localStorage.getItem(DASHBOARD_WIDGET_ORDER_KEY);
    return normalizeDashboardWidgetOrder(saved ? JSON.parse(saved) : null);
  } catch {
    return [...DEFAULT_DASHBOARD_WIDGET_ORDER];
  }
}

function saveDashboardWidgetOrder(order = widgetOrder.value) {
  try {
    localStorage.setItem(DASHBOARD_WIDGET_ORDER_KEY, JSON.stringify(order));
  } catch {}
}

function resetDashboardWidgetOrder() {
  widgetOrder.value = [...DEFAULT_DASHBOARD_WIDGET_ORDER];
  try {
    localStorage.removeItem(DASHBOARD_WIDGET_ORDER_KEY);
  } catch {}
}

function widgetDefinition(id: DashboardWidgetId) {
  return dashboardWidgets.find((widget) => widget.id === id);
}

function isWidgetVisible(widget: DashboardWidgetDefinition) {
  if (widget.desktopOnly && isMobile.value) return false;
  if (widget.mobileOnly && !isMobile.value) return false;
  if (widget.id === "clipboard" && !isClipboardSupported.value) return false;
  return true;
}

const visibleDashboardWidgets = computed(() =>
  widgetOrder.value
    .map((id) => widgetDefinition(id))
    .filter((widget): widget is DashboardWidgetDefinition => widget !== undefined && isWidgetVisible(widget)),
);

function moveDashboardWidget(sourceId: DashboardWidgetId, targetId: DashboardWidgetId, position: "before" | "after") {
  if (sourceId === targetId) return;
  const visibleIds = visibleDashboardWidgets.value.map((widget) => widget.id);
  const fromIndex = visibleIds.indexOf(sourceId);
  const targetIndex = visibleIds.indexOf(targetId);
  if (fromIndex === -1 || targetIndex === -1) return;

  const [moved] = visibleIds.splice(fromIndex, 1);
  const adjustedTargetIndex = visibleIds.indexOf(targetId);
  visibleIds.splice(adjustedTargetIndex + (position === "after" ? 1 : 0), 0, moved);

  const visibleSet = new Set(visibleIds);
  const reorderedVisible = [...visibleIds];
  widgetOrder.value = widgetOrder.value.map((id) => (visibleSet.has(id) ? (reorderedVisible.shift() ?? id) : id));
  saveDashboardWidgetOrder();
}

function clearWidgetDropTarget() {
  widgetDropTarget.value = null;
}

function setWidgetDropTargetFromPoint(x: number, y: number) {
  const drag = widgetDrag.value;
  if (!drag) return;
  const element = document.elementFromPoint(x, y) as HTMLElement | null;
  const target = element?.closest<HTMLElement>("[data-dashboard-widget]");
  const targetId = target?.dataset.dashboardWidget;
  if (!target || !isDashboardWidgetId(targetId) || targetId === drag.widgetId) {
    clearWidgetDropTarget();
    return;
  }
  const rect = target.getBoundingClientRect();
  widgetDropTarget.value = {
    id: targetId,
    position: y > rect.top + rect.height / 2 ? "after" : "before",
  };
}

function stopWidgetDrag() {
  window.removeEventListener("pointermove", onWidgetPointerMove);
  window.removeEventListener("pointerup", onWidgetPointerUp);
  window.removeEventListener("pointercancel", onWidgetPointerCancel);
  document.body.style.userSelect = "";
  widgetDrag.value = null;
}

function onWidgetPointerDown(event: PointerEvent, widgetId: DashboardWidgetId) {
  if (!dashboardLayoutEditing.value || event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  document.body.style.userSelect = "none";
  widgetDrag.value = {
    widgetId,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
  };
  window.addEventListener("pointermove", onWidgetPointerMove);
  window.addEventListener("pointerup", onWidgetPointerUp);
  window.addEventListener("pointercancel", onWidgetPointerCancel);
}

function onWidgetPointerMove(event: PointerEvent) {
  const drag = widgetDrag.value;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
  if (!drag.active) {
    if (distance < 6) return;
    drag.active = true;
    draggedWidgetId.value = drag.widgetId;
    vibrate(12);
  }
  event.preventDefault();
  setWidgetDropTargetFromPoint(event.clientX, event.clientY);
}

function onWidgetPointerUp(event: PointerEvent) {
  const drag = widgetDrag.value;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const wasActive = drag.active;
  const sourceId = drag.widgetId;
  const target = widgetDropTarget.value;
  if (wasActive) event.preventDefault();
  stopWidgetDrag();
  draggedWidgetId.value = null;
  clearWidgetDropTarget();
  if (wasActive && target) {
    moveDashboardWidget(sourceId, target.id, target.position);
  }
}

function onWidgetPointerCancel() {
  stopWidgetDrag();
  draggedWidgetId.value = null;
  clearWidgetDropTarget();
}

function toggleDashboardLayoutEditing() {
  dashboardLayoutEditing.value = !dashboardLayoutEditing.value;
  if (!dashboardLayoutEditing.value) onWidgetPointerCancel();
}

function onDashboardWidgetClick(event: MouseEvent) {
  if (!dashboardLayoutEditing.value) return;
  event.preventDefault();
  event.stopPropagation();
}

function parseTime(value: string | null | undefined) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function taskActivityTime(task: Task) {
  return parseTime(task.updated_at) ?? parseTime(task.created_at) ?? 0;
}

function taskProcessingTime(task: Task) {
  return parseTime(task.scheduled_start_at);
}

function taskDisplayTime(task: Task) {
  const value = task.scheduled_start_at || task.updated_at || task.created_at;
  return value ? formatScheduleTime(value) : "";
}

const nextProcessingTasks = computed(() =>
  tasks.value
    .filter((task) => !task.done)
    .slice()
    .sort((a, b) => {
      const aScheduled = taskProcessingTime(a);
      const bScheduled = taskProcessingTime(b);
      if (aScheduled !== null && bScheduled !== null) return aScheduled - bScheduled;
      if (aScheduled !== null) return -1;
      if (bScheduled !== null) return 1;
      return taskActivityTime(b) - taskActivityTime(a);
    }),
);

const completionRate = computed(() => {
  const total = tasks.value.length;
  if (!total) return 0;
  return Math.round((doneTasks.value.length / total) * 100);
});

function vibrate(pattern: number | number[]) {
  if (!isMobilePlatform.value || typeof navigator === "undefined" || !navigator.vibrate) return;
  try {
    navigator.vibrate(pattern);
  } catch {}
}

const quickNav = [
  ["tasks", "nav.tasks", CheckSquare, "text-blue-500"],
  ["notes", "nav.notes", FileText, "text-green-500"],
  ["clipboard", "nav.clipboard", Scissors, "text-purple-500"],
  ["pomodoro", "nav.pomodoro", Timer, "text-red-500"],
  ["schedule", "nav.schedule", Calendar, "text-orange-500"],
  ["mysql", "nav.mysql", Database, "text-cyan-500"],
  ["alarm", "nav.alarm", AlarmClock, "text-yellow-500"],
  ["ai", "nav.ai", Sparkles, "text-violet-500"],
  ["settings", "nav.settings", Settings, "text-slate-500"],
] as const;

const upcomingProcessingTasks = computed(() => nextProcessingTasks.value.slice(0, 4));
const nextAlarms = computed(() => alarms.value.filter((alarm) => alarm.active).slice(0, 4));

function formatScheduleTime(value: string) {
  const date = new Date(value);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow = date.toDateString() === tomorrow.toDateString();
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  if (isToday) return `${t("dashboardExt.today")} ${time}`;
  if (isTomorrow) return `${t("dashboardExt.tomorrow")} ${time}`;
  return `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${time}`;
}

let refreshing = false;
let pendingRefresh = false;
let refreshFailed = false;
let disposed = false;
let stopClipboard: UnlistenFn | undefined;

async function loadClipboard() {
  entries.value = isClipboardSupported.value
    ? await invoke<ClipboardEntry[]>("get_clipboard_history", { limit: 5 })
    : [];
}

async function loadData() {
  if (disposed || document.hidden) return;
  if (refreshing) {
    pendingRefresh = true;
    return;
  }
  refreshing = true;
  try {
    const results = await Promise.allSettled([
      invoke<Task[]>("get_tasks").then(value => tasks.value = value),
      invoke<typeof overview.value>("get_note_overview").then(value => overview.value = value),
      loadClipboard(),
      invoke<Alarm[]>("get_alarms").then(value => alarms.value = value),
      pomodoroStore.refresh(),
    ]);
    const failures = results.filter(result => result.status === "rejected");
    if (failures.length && !refreshFailed && !disposed) {
      console.error("[Dashboard] refresh failed", failures);
      toastStore.error(t("common.error"));
    }
    refreshFailed = failures.length > 0;
  } finally {
    refreshing = false;
    if (pendingRefresh) {
      pendingRefresh = false;
      void loadData();
    }
  }
}

async function addQuickTask() {
  const title = quickTaskTitle.value.trim();
  if (!title || addingQuickTask.value) return;
  addingQuickTask.value = true;
  try {
    await invoke("add_task", { title });
    quickTaskTitle.value = "";
    toastStore.success(t("commandPalette.quickAddTaskSuccess"));
    await loadData();
  } catch {
    toastStore.error(t("common.error"));
  } finally {
    addingQuickTask.value = false;
  }
}

async function toggleTask(id: string) {
  vibrate(10);
  await invoke("toggle_task", { id });
  await loadData();
}

function startEdit(task: Task) {
  editingId.value = task.id;
  editTitle.value = task.title;
  vibrate(8);
  nextTick(() => {
    const input = document.querySelector(`[data-dashboard-task-input="${task.id}"]`) as HTMLInputElement;
    input?.focus();
    input?.select();
  });
}

async function saveEdit() {
  if (!editingId.value || !editTitle.value.trim()) return;
  await invoke("update_task", { id: editingId.value, title: editTitle.value.trim() });
  editingId.value = null;
  await loadData();
}

function cancelEdit() {
  editingId.value = null;
}

function onEditKeydown(e: KeyboardEvent) {
  if (e.key === "Enter") void saveEdit();
  else if (e.key === "Escape") cancelEdit();
}

function startDisplayNameEdit() {
  editingDisplayName.value = true;
  displayNameDraft.value = displayName.value;
  nextTick(() => {
    const input = document.querySelector("[data-dashboard-display-name]") as HTMLInputElement;
    input?.focus();
    input?.select();
  });
}

function saveDisplayNameDraft() {
  settings.setDisplayName(displayNameDraft.value);
  displayNameDraft.value = displayName.value;
}

function stopDisplayNameEdit() {
  saveDisplayNameDraft();
  editingDisplayName.value = false;
}

function onDisplayNameInput(event: Event) {
  displayNameDraft.value = event.target instanceof HTMLInputElement ? event.target.value : displayNameDraft.value;
  if (displayNameDraft.value.trim()) settings.setDisplayName(displayNameDraft.value);
}

function onDisplayNameKeydown(event: KeyboardEvent) {
  if (event.key === "Enter") stopDisplayNameEdit();
  else if (event.key === "Escape") {
    displayNameDraft.value = displayName.value;
    editingDisplayName.value = false;
  }
}

async function toggleAlarm(id: string) {
  await invoke("toggle_alarm", { id });
  alarms.value = await invoke("get_alarms");
}

async function copyClipboardEntry(entry: ClipboardEntry) {
  try {
    await writeText(entry.content);
    toastStore.success(t("shell.copiedToClipboard"));
  } catch {
    try {
      await invoke("write_clipboard_entry_to_system", {
        content: entry.content,
        contentType: entry.content_type,
      });
      toastStore.success(t("shell.copiedToClipboard"));
    } catch {}
  }
}

function openNote(note: NotePreview) {
  void router.push({ path: "/notes", query: { id: note.id } });
}

function parseTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function noteSnippet(content?: string) {
  const normalized = (content ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return t("notes.empty");
  return normalized.length > 96 ? `${normalized.slice(0, 96)}…` : normalized;
}

function setDashboardSoundVolume(event: Event) {
  const value = event.target instanceof HTMLInputElement ? Number(event.target.value) : soundVolumePercent.value;
  soundSettings.value.volume = Math.min(1, Math.max(0, value / 100));
  settings.saveSoundSettings();
}

function previewDashboardSound() {
  playAlertChime(soundSettings.value.alarm, soundSettings.value.volume);
}

onMounted(() => {
  void loadData();
  interval = setInterval(loadData, 60_000);
  window.addEventListener("focus", loadData);
  document.addEventListener("visibilitychange", loadData);
  if (isClipboardSupported.value) {
    void listen("clipboard-history-changed", () => {
      if (!document.hidden) void loadClipboard().catch(error => console.error("[Dashboard] clipboard", error));
    }).then(stop => {
      if (disposed) stop();
      else stopClipboard = stop;
    }).catch(error => console.error("[Dashboard] clipboard listener", error));
  }
});
onBeforeUnmount(() => {
  disposed = true;
  clearInterval(interval);
  stopClipboard?.();
  window.removeEventListener("focus", loadData);
  document.removeEventListener("visibilitychange", loadData);
  if (countTimer) clearInterval(countTimer);
  onWidgetPointerCancel();
});
useAiRefresh(loadData);

watch(
  () => pendingTasks.value.length,
  (next) => {
    if (countTimer) clearInterval(countTimer);
    const start = animatedPendingCount.value;
    const diff = next - start;
    if (diff === 0) return;
    const steps = Math.min(12, Math.max(4, Math.abs(diff) * 4));
    let step = 0;
    countTimer = setInterval(() => {
      step += 1;
      animatedPendingCount.value = Math.round(start + diff * (step / steps));
      if (step >= steps && countTimer) {
        clearInterval(countTimer);
        countTimer = null;
        animatedPendingCount.value = next;
      }
    }, 28);
  },
  { immediate: true },
);
</script>

<template>
  <div :class="isMobile ? 'mx-auto max-w-4xl px-5 py-6' : 'mx-auto max-w-[1280px] px-6 py-5'">
    <!-- Compact Workbench Header -->
    <header class="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="text-xl font-semibold tracking-tight text-foreground">{{ t("dashboard.title") }}</h1>
          <Badge variant="outline" class="font-normal text-muted-foreground">{{ todayLabel }}</Badge>
        </div>
        <div class="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          <span>{{ t("dashboard.welcome") }},</span>
          <input
            v-if="editingDisplayName"
            data-dashboard-display-name
            class="h-6 w-32 rounded-md border border-primary bg-card px-2 text-xs font-medium text-foreground outline-none ring-2 ring-primary/20"
            :value="displayNameDraft"
            maxlength="40"
            aria-label="Display name"
            @input="onDisplayNameInput"
            @blur="stopDisplayNameEdit"
            @keydown="onDisplayNameKeydown"
          />
          <button
            v-else
            class="rounded-md px-1.5 py-0.5 font-medium text-foreground transition-colors hover:bg-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            type="button"
            :title="displayName"
            @click="startDisplayNameEdit"
          >
            {{ displayName }}
          </button>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          v-if="dashboardLayoutEditing"
          type="button"
          class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          @click="resetDashboardWidgetOrder"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          {{ t("dashboard.resetLayout") }}
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors"
          :class="
            dashboardLayoutEditing
              ? 'bg-primary text-primary-foreground hover:bg-primary/90'
              : 'border border-border bg-card text-foreground hover:bg-secondary'
          "
          @click="toggleDashboardLayoutEditing"
        >
          <Check v-if="dashboardLayoutEditing" class="h-3.5 w-3.5" />
          <LayoutGrid v-else class="h-3.5 w-3.5 text-muted-foreground" />
          {{ dashboardLayoutEditing ? t("dashboard.doneLayout") : t("dashboard.editLayout") }}
        </button>
      </div>
    </header>

    <!-- 12-column Bento Grid on Desktop / Single Stack on Mobile -->
    <TransitionGroup
      name="dashboard-widget"
      tag="div"
      data-dashboard-widget-list
      :class="isMobile ? 'space-y-6' : 'grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12'"
    >
      <div
        v-for="widget in visibleDashboardWidgets"
        :key="widget.id"
        :data-dashboard-widget="widget.id"
        class="relative flex flex-col transition-all"
        :class="[
          !isMobile ? widget.desktopSpan : '',
          {
            'rounded-xl bg-primary/5 p-2 ring-1 ring-primary/35': dashboardLayoutEditing,
            'opacity-45': draggedWidgetId === widget.id,
          },
        ]"
        @click.capture="onDashboardWidgetClick"
      >
        <div
          v-if="widgetDropTarget?.id === widget.id && widgetDropTarget.position === 'before'"
          class="mb-2 h-1.5 rounded-full bg-primary/60"
        />

        <div
          v-if="dashboardLayoutEditing"
          class="mb-2 flex items-center justify-between gap-2 rounded-lg border border-dashed border-primary/35 bg-card/90 px-3 py-1.5"
        >
          <span class="min-w-0 truncate text-[11px] font-medium text-muted-foreground">{{ t(widget.titleKey) }}</span>
          <button
            type="button"
            class="inline-flex h-7 w-7 touch-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:cursor-grabbing"
            :aria-label="`${t('dashboard.moveWidget')} ${t(widget.titleKey)}`"
            @pointerdown="onWidgetPointerDown($event, widget.id)"
          >
            <GripHorizontal class="h-4 w-4" />
          </button>
        </div>

        <!-- 1. Focus Timer + Upcoming (Hero Bento Card) -->
        <section v-if="widget.id === 'focusAndNext' && !isMobile" class="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
          <!-- Real-time Pomodoro Focus Card -->
          <div
            class="surface-card group relative flex flex-col justify-between overflow-hidden rounded-xl p-4 transition-colors hover:border-primary/30"
          >
            <div class="flex items-center justify-between gap-2">
              <button
                type="button"
                class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
                :class="pomodoroState.is_break ? 'text-success' : 'text-primary'"
                @click="router.push('/pomodoro')"
              >
                <Timer class="h-3.5 w-3.5" />
                {{ t("nav.pomodoro") }}
              </button>
              <Badge :variant="pomodoroState.is_running ? (pomodoroState.is_break ? 'success' : 'accent') : 'secondary'">
                {{ pomodoroState.is_running ? t("pomodoro.running") : t("pomodoro.paused") }}
              </Badge>
            </div>

            <div class="my-3 flex items-end justify-between gap-3">
              <div>
                <button
                  type="button"
                  class="font-mono text-4xl font-bold tracking-tight tabular-nums text-foreground transition-colors hover:text-primary"
                  @click="router.push('/pomodoro')"
                >
                  {{ pomodoroFormattedTime }}
                </button>
                <div class="mt-1 text-xs text-muted-foreground">
                  {{ pomodoroState.is_break ? t("pomodoro.break") : t("pomodoro.focus") }} ·
                  {{ pomodoroState.completed_count }} {{ t("pomodoro.completed") }}
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
                  :title="pomodoroState.is_running ? t('pomodoro.pause') : t('pomodoro.start')"
                  @click="pomodoroStore.toggle()"
                >
                  <Pause v-if="pomodoroState.is_running" class="h-4 w-4" />
                  <Play v-else class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  class="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-secondary/60 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  :title="t('pomodoro.skip')"
                  @click="pomodoroStore.skip()"
                >
                  <SkipForward class="h-4 w-4" />
                </button>
              </div>
            </div>

            <!-- Thin progress bar -->
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="pomodoroState.is_break ? 'bg-success' : 'bg-primary'"
                :style="{ width: `${(pomodoroProgress * 100).toFixed(1)}%` }"
              />
            </div>
          </div>

          <!-- Upcoming Scheduled Tasks Card -->
          <div class="surface-card flex flex-col justify-between rounded-xl p-4">
            <div class="mb-3 flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Calendar class="h-3.5 w-3.5 text-warning" />
                {{ t("dashboard.upcoming") }}
              </div>
              <button
                type="button"
                class="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-primary"
                @click="router.push('/schedule')"
              >
                {{ t("nav.schedule") }}
                <ChevronRight class="h-3.5 w-3.5" />
              </button>
            </div>

            <div v-if="upcomingProcessingTasks.length === 0" class="flex flex-1 items-center justify-center py-6 text-xs text-muted-foreground">
              {{ t("dashboard.noProcessingTasks") }}
            </div>

            <div v-else class="space-y-1.5">
              <button
                v-for="task in upcomingProcessingTasks.slice(0, 4)"
                :key="task.id"
                type="button"
                class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-secondary/75"
                @click="router.push('/tasks')"
              >
                <Clock class="h-3 w-3 shrink-0 text-subtle-foreground" />
                <span class="min-w-0 flex-1 truncate font-medium text-foreground">{{ task.title }}</span>
                <span class="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {{ taskDisplayTime(task) }}
                </span>
              </button>
            </div>
          </div>
        </section>

        <!-- 2. Quick Controls Card -->
        <section v-else-if="widget.id === 'quickControls'" class="surface-card flex-1 rounded-xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {{ t("dashboardExt.quickControls") }}
            </h2>
            <button
              type="button"
              class="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-primary"
              @click="router.push('/settings')"
            >
              {{ t("dashboardExt.allSettings") }}
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="space-y-3">
            <!-- Volume control -->
            <div class="rounded-lg border border-border-subtle bg-background/60 px-3 py-2.5">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Volume2 class="h-3.5 w-3.5 text-primary" />
                  {{ t("sound.volume") }}
                </div>
                <div class="flex items-center gap-2">
                  <span class="font-mono text-xs font-semibold tabular-nums text-foreground">{{ soundVolumePercent }}%</span>
                  <button
                    type="button"
                    class="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    @click="previewDashboardSound"
                  >
                    <Play class="h-2.5 w-2.5" />
                    {{ t("sound.preview") }}
                  </button>
                </div>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                class="mt-2 h-2 w-full accent-primary"
                :value="soundVolumePercent"
                :aria-label="t('sound.volume')"
                @input="setDashboardSoundVolume"
              />
            </div>

            <!-- Clipboard Monitor Switch -->
            <div
              v-if="isClipboardSupported"
              class="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-background/60 px-3 py-2.5"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Radio class="h-3.5 w-3.5" :class="monitoring ? 'text-success' : 'text-muted-foreground'" />
                  {{ t("dashboardExt.clipboardStatus") }}
                </div>
                <p class="mt-0.5 text-[11px] text-muted-foreground">
                  {{ monitoring ? t("dashboardExt.clipboardMonitoring") : t("dashboardExt.clipboardOff") }}
                </p>
              </div>
              <Switch
                :model-value="monitoring"
                size="sm"
                :aria-label="t('dashboardExt.clipboardStatus')"
                @update:model-value="clipboard.toggleMonitoring()"
              />
            </div>

            <!-- Mobile Pomodoro quick toggle -->
            <button
              v-if="isMobile"
              type="button"
              class="flex w-full items-center justify-between gap-3 rounded-lg border border-border-subtle bg-background/60 px-3 py-2.5 text-left"
              @click="pomodoroStore.toggle()"
            >
              <div>
                <div class="flex items-center gap-1.5 text-xs font-medium">
                  <Timer class="h-3.5 w-3.5" :class="pomodoroState.is_running ? 'text-primary' : 'text-muted-foreground'" />
                  {{ t("nav.pomodoro") }}
                </div>
                <p class="mt-0.5 text-[11px] text-muted-foreground">
                  {{ pomodoroState.is_running ? t("pomodoro.running") : t("pomodoro.paused") }}
                </p>
              </div>
              <span class="rounded-md bg-secondary p-1.5">
                <Pause v-if="pomodoroState.is_running" class="h-3.5 w-3.5" />
                <Play v-else class="h-3.5 w-3.5" />
              </span>
            </button>
          </div>
        </section>

        <!-- 3. Next Tasks with Inline Quick-Add -->
        <section v-else-if="widget.id === 'nextTasks'" class="surface-card flex-1 rounded-xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {{ t("dashboard.recentTasks") }}
              </h2>
              <Badge variant="secondary">{{ pendingTasks.length }}</Badge>
            </div>
            <button
              type="button"
              class="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-primary"
              @click="router.push('/tasks')"
            >
              {{ t("shell.viewBoard") }}
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <!-- Inline quick-add input -->
          <form class="mb-3 flex items-center gap-2 rounded-lg border border-border bg-background/70 px-2.5 py-1.5 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15" @submit.prevent="addQuickTask">
            <Plus class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              v-model="quickTaskTitle"
              type="text"
              class="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
              :placeholder="t('shell.quickTaskPlaceholder')"
              :disabled="addingQuickTask"
            />
            <button
              v-if="quickTaskTitle.trim()"
              type="submit"
              class="rounded-md bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              :disabled="addingQuickTask"
            >
              {{ t("common.add") }}
            </button>
          </form>

          <div v-if="nextProcessingTasks.length === 0" class="py-6 text-center text-xs text-muted-foreground">
            {{ t("dashboard.noProcessingTasks") }}
          </div>

          <TransitionGroup v-else name="task-row" tag="div" class="space-y-1">
            <div
              v-for="task in nextProcessingTasks.slice(0, 6)"
              :key="task.id"
              class="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-secondary/70"
            >
              <button
                type="button"
                class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-primary"
                @click="toggleTask(task.id)"
              >
                <CheckSquare v-if="task.done" class="h-4 w-4 text-success" />
                <Circle v-else class="h-4 w-4 text-muted-foreground/55 group-hover:text-primary" />
              </button>

              <input
                v-if="editingId === task.id"
                v-model="editTitle"
                :data-dashboard-task-input="task.id"
                class="min-w-0 flex-1 border-b border-primary bg-transparent px-1 text-sm outline-none"
                @keydown="onEditKeydown"
                @blur="saveEdit"
              />
              <span
                v-else
                class="min-w-0 flex-1 cursor-text truncate text-[13px] text-foreground transition-colors"
                :class="{ 'line-through text-muted-foreground': task.done }"
                @click="startEdit(task)"
              >
                {{ task.title }}
              </span>

              <span
                v-if="taskDisplayTime(task)"
                class="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground"
              >
                {{ taskDisplayTime(task) }}
              </span>
            </div>
          </TransitionGroup>
        </section>

        <!-- 4. Stats KPI Block -->
        <section v-else-if="widget.id === 'stats'" class="surface-card flex flex-1 flex-col justify-between rounded-xl p-4">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {{ t("dashboardExt.stats") }}
            </h2>
            <span class="font-mono text-[11px] tabular-nums text-muted-foreground">{{ completionRate }}%</span>
          </div>

          <div class="grid gap-2.5" :class="isMobile ? 'grid-cols-2' : 'grid-cols-3'">
            <button
              type="button"
              class="rounded-lg border border-border-subtle bg-background/60 p-3 text-left transition-colors hover:border-primary/35 hover:bg-secondary/40"
              @click="router.push('/tasks')"
            >
              <div class="text-[11px] font-medium text-muted-foreground">{{ t("dashboard.pendingTasks") }}</div>
              <div class="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground" :key="animatedPendingCount">
                {{ animatedPendingCount }}
              </div>
              <div class="mt-0.5 text-[10px] text-muted-foreground">
                {{ doneTasks.length }} {{ t("dashboard.completed") }}
              </div>
            </button>

            <button
              type="button"
              class="rounded-lg border border-border-subtle bg-background/60 p-3 text-left transition-colors hover:border-primary/35 hover:bg-secondary/40"
              @click="router.push('/notes')"
            >
              <div class="text-[11px] font-medium text-muted-foreground">{{ t("nav.notes") }}</div>
              <div class="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">{{ overview.total }}</div>
              <div class="mt-0.5 text-[10px] text-muted-foreground">{{ t("nav.notes") }}</div>
            </button>

            <button
              v-if="!isMobile"
              type="button"
              class="rounded-lg border border-border-subtle bg-background/60 p-3 text-left transition-colors hover:border-primary/35 hover:bg-secondary/40"
              @click="router.push('/alarm')"
            >
              <div class="text-[11px] font-medium text-muted-foreground">{{ t("nav.alarm") }}</div>
              <div class="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">{{ nextAlarms.length }}</div>
              <div class="mt-0.5 text-[10px] text-muted-foreground">{{ t("alarm.activeCount") }}</div>
            </button>
          </div>

          <div class="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div class="h-full rounded-full bg-primary transition-all duration-300" :style="{ width: `${completionRate}%` }" />
          </div>
        </section>

        <!-- 5. Active Alarms Card -->
        <section v-else-if="widget.id === 'alarms' && !isMobile" class="surface-card flex-1 rounded-xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <h2 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <AlarmClock class="h-3.5 w-3.5" />
              {{ t("nav.alarm") }}
            </h2>
            <button
              type="button"
              class="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-primary"
              @click="router.push('/alarm')"
            >
              {{ t("alarm.allAlarms") }}
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <div v-if="nextAlarms.length === 0" class="py-5 text-center text-xs text-muted-foreground">
            {{ t("alarm.noAlarms") }}
          </div>

          <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="alarm in nextAlarms"
              :key="alarm.id"
              class="flex items-center justify-between gap-2.5 rounded-lg border border-border-subtle bg-background/60 px-3 py-2.5"
            >
              <div class="min-w-0">
                <div class="font-mono text-lg font-bold leading-none tabular-nums text-foreground">{{ alarm.time }}</div>
                <div class="mt-1 truncate text-[11px] text-muted-foreground">
                  {{ alarm.label || t("alarm.title") }} · {{ t(`alarm.repeatOptions.${alarm.repeat}`) }}
                </div>
              </div>
              <Switch
                :model-value="alarm.active"
                size="sm"
                :aria-label="alarm.label || alarm.time"
                @update:model-value="toggleAlarm(alarm.id)"
              />
            </div>
          </div>
        </section>

        <!-- 6. Recent Clipboard Card -->
        <section v-else-if="widget.id === 'clipboard' && isClipboardSupported" class="surface-card flex-1 rounded-xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <h2 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Scissors class="h-3.5 w-3.5" />
              {{ t("dashboardExt.recentClipboard") }}
            </h2>
            <button
              type="button"
              class="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-primary"
              @click="router.push('/clipboard')"
            >
              {{ t("dashboardExt.openClipboardPage") }}
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <div v-if="entries.length === 0" class="py-5 text-center text-xs text-muted-foreground">
            {{ t("dashboardExt.noClipboard") }}
          </div>

          <div v-else class="space-y-1">
            <button
              v-for="entry in entries"
              :key="entry.id"
              type="button"
              class="group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-secondary/75"
              @click="copyClipboardEntry(entry)"
            >
              <ImageIcon v-if="entry.content_type.startsWith('image')" class="h-3.5 w-3.5 shrink-0 text-primary" />
              <FileText v-else-if="entry.content_type === 'file'" class="h-3.5 w-3.5 shrink-0 text-warning" />
              <Type v-else class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1 truncate text-xs text-foreground">
                {{
                  entry.content_type.startsWith("image")
                    ? t("clipboardExt.image")
                    : entry.content_type === "file"
                      ? entry.content.split("/").pop() || entry.content
                      : entry.content
                }}
              </span>
              <Copy class="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            </button>
          </div>
        </section>

        <!-- 7. Recent Notes Card (Clickable!) -->
        <section v-else-if="widget.id === 'recentNotes'" class="surface-card flex-1 rounded-xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <h2 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <FileText class="h-3.5 w-3.5" />
              {{ t("dashboard.recentNotes") }}
            </h2>
            <button
              type="button"
              class="inline-flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-primary"
              @click="router.push('/notes')"
            >
              {{ t("nav.notes") }}
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>

          <div v-if="overview.total === 0" class="py-5 text-center text-xs text-muted-foreground">
            {{ t("notes.empty") }}
          </div>

          <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="note in overview.recent"
              :key="note.id"
              role="button"
              tabindex="0"
              class="cursor-pointer rounded-lg border border-border-subtle bg-background/60 p-3 text-left transition-colors hover:border-primary/35 hover:bg-secondary/40"
              @click="openNote(note)"
              @keydown.enter.prevent="openNote(note)"
            >
              <div class="truncate text-[13px] font-medium text-foreground">{{ note.title }}</div>
              <p class="mt-1 max-h-[2.25rem] overflow-hidden line-clamp-2 text-xs leading-snug text-muted-foreground">
                {{ noteSnippet(note.content) }}
              </p>
              <div v-if="parseTags(note.tags).length" class="mt-2 flex flex-wrap gap-1">
                <span
                  v-for="tag in parseTags(note.tags).slice(0, 2)"
                  :key="tag"
                  class="rounded bg-accent px-1.5 py-0.5 text-[10px] text-accent-foreground"
                >
                  #{{ tag }}
                </span>
              </div>
            </div>
          </div>
        </section>

        <!-- 8. AI Assistant Widget -->
        <section v-else-if="widget.id === 'aiWidget'">
          <AiChatWidget />
        </section>

        <!-- 9. Mobile-only Quick Nav -->
        <section v-else-if="widget.id === 'quickNav' && isMobile">
          <h2 class="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {{ t("dashboardExt.quickNav") }}
          </h2>
          <div class="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            <button
              v-for="[id, label, icon, color] in quickNav.filter(([id]) => isRouteEnabled(id))"
              :key="id"
              type="button"
              class="surface-card flex flex-col items-center gap-2 rounded-xl px-3 py-3.5 transition-all hover:border-primary/40"
              @click="router.push(`/${id}`)"
            >
              <component :is="icon" class="h-5 w-5" :class="color" />
              <span class="text-xs text-muted-foreground">{{ t(label) }}</span>
            </button>
          </div>
        </section>

        <div
          v-if="widgetDropTarget?.id === widget.id && widgetDropTarget.position === 'after'"
          class="mt-2 h-1.5 rounded-full bg-primary/60"
        />
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.task-row-enter-active,
.task-row-leave-active,
.task-row-move {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.task-row-enter-from,
.task-row-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
.dashboard-widget-move {
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
</style>
