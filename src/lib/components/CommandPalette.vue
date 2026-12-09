<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
  Search,
  X,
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
  Plus,
  Sun,
  Moon,
  Monitor,
  Play,
  SkipForward,
  Radio,
  PanelLeft,
  AppWindow,
  CornerDownLeft,
  ArrowLeft,
} from "lucide-vue-next";
import type { CommandItem } from "$lib/types";
import { useI18n } from "$lib/i18n";

const props = defineProps<{
  open: boolean;
  commands: CommandItem[];
  onQuickAddTask?: (title: string) => Promise<void> | void;
}>();

const emit = defineEmits<{
  close: [];
  execute: [command: CommandItem];
}>();

const { t } = useI18n();
const search = ref("");
const selectedIndex = ref(0);
const input = ref<HTMLInputElement>();
const quickTaskMode = ref(false);
const quickTaskTitle = ref("");
const quickTaskInput = ref<HTMLInputElement>();
const submittingQuickTask = ref(false);

const iconMap: Record<string, typeof Search> = {
  dashboard: LayoutDashboard,
  tasks: CheckSquare,
  notes: FileText,
  clipboard: Scissors,
  pomodoro: Timer,
  schedule: Calendar,
  mysql: Database,
  alarm: AlarmClock,
  ai: Sparkles,
  settings: Settings,
  plus: Plus,
  sun: Sun,
  moon: Moon,
  monitor: Monitor,
  play: Play,
  skip: SkipForward,
  radio: Radio,
  sidebar: PanelLeft,
  popup: AppWindow,
};

function resolveIcon(icon?: string) {
  return (icon && iconMap[icon]) || Search;
}

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (!query) return props.commands;
  return props.commands.filter((command) => {
    const haystacks = [
      command.name,
      command.description,
      command.category ?? "",
      ...(command.keywords ?? []),
    ];
    return haystacks.some((item) => item.toLowerCase().includes(query));
  });
});

interface GroupedCommands {
  category: string;
  items: Array<{ command: CommandItem; flatIndex: number }>;
}

const grouped = computed<GroupedCommands[]>(() => {
  const map = new Map<string, Array<{ command: CommandItem; flatIndex: number }>>();
  filtered.value.forEach((command, flatIndex) => {
    const cat = command.category || t("commandPalette.navigate");
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat)!.push({ command, flatIndex });
  });
  return Array.from(map.entries()).map(([category, items]) => ({ category, items }));
});

watch(
  () => props.open,
  async (open) => {
    if (open) {
      search.value = "";
      selectedIndex.value = 0;
      quickTaskMode.value = false;
      quickTaskTitle.value = "";
      await nextTick();
      input.value?.focus();
    }
  },
);

watch(search, () => {
  selectedIndex.value = 0;
});

async function enterQuickTaskMode() {
  quickTaskMode.value = true;
  quickTaskTitle.value = "";
  await nextTick();
  quickTaskInput.value?.focus();
}

async function exitQuickTaskMode() {
  quickTaskMode.value = false;
  await nextTick();
  input.value?.focus();
}

async function submitQuickTask() {
  const title = quickTaskTitle.value.trim();
  if (!title || submittingQuickTask.value || !props.onQuickAddTask) return;
  submittingQuickTask.value = true;
  try {
    await props.onQuickAddTask(title);
    emit("close");
  } finally {
    submittingQuickTask.value = false;
  }
}

function execute(command: CommandItem) {
  if (command.id === "action-quick-task" && props.onQuickAddTask) {
    void enterQuickTaskMode();
    return;
  }
  emit("execute", command);
  emit("close");
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    if (quickTaskMode.value) {
      void exitQuickTaskMode();
    } else {
      emit("close");
    }
    return;
  }
  if (quickTaskMode.value) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (filtered.value.length > 0) {
      selectedIndex.value = (selectedIndex.value + 1) % filtered.value.length;
    }
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    if (filtered.value.length > 0) {
      selectedIndex.value = (selectedIndex.value - 1 + filtered.value.length) % filtered.value.length;
    }
  } else if (event.key === "Enter" && filtered.value[selectedIndex.value]) {
    event.preventDefault();
    execute(filtered.value[selectedIndex.value]);
  }
}
</script>

<template>
  <Transition name="modal">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[13vh]"
      role="dialog"
      aria-modal="true"
      @keydown="handleKeydown"
    >
      <div class="absolute inset-0 bg-black/40 backdrop-blur-[2px]" @click="emit('close')" />
      <div class="modal-card-inner surface-overlay relative w-full max-w-xl overflow-hidden rounded-xl">
        <!-- Quick Add Task inline mode -->
        <template v-if="quickTaskMode">
          <div class="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
              @click="exitQuickTaskMode"
            >
              <ArrowLeft class="h-3.5 w-3.5" />
            </button>
            <CheckSquare class="h-4 w-4 shrink-0 text-primary" />
            <input
              ref="quickTaskInput"
              v-model="quickTaskTitle"
              class="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              :placeholder="t('commandPalette.quickAddTaskPlaceholder')"
              :disabled="submittingQuickTask"
              @keydown.enter.prevent="submitQuickTask"
            />
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-45"
              :disabled="!quickTaskTitle.trim() || submittingQuickTask"
              @click="submitQuickTask"
            >
              <CornerDownLeft class="h-3 w-3" />
              {{ t("common.add") }}
            </button>
          </div>
          <div class="flex items-center justify-between bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
            <span>{{ t("commandPalette.quickAddTask") }}</span>
            <span class="flex items-center gap-2">
              <kbd class="kbd-chip">↵</kbd> {{ t("common.add") }}
              <kbd class="kbd-chip">Esc</kbd> {{ t("common.cancel") }}
            </span>
          </div>
        </template>

        <!-- Default command search mode -->
        <template v-else>
          <div class="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              ref="input"
              v-model="search"
              class="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              :placeholder="t('commandPalette.search')"
            />
            <button
              v-if="search"
              type="button"
              class="rounded-md p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              @click="search = ''"
            >
              <X class="h-3.5 w-3.5" />
            </button>
            <kbd class="kbd-chip">Esc</kbd>
          </div>

          <div class="max-h-[360px] overflow-y-auto p-1.5">
            <template v-if="grouped.length > 0">
              <div v-for="group in grouped" :key="group.category" class="mb-2 last:mb-0">
                <div class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-subtle-foreground">
                  {{ group.category }}
                </div>
                <button
                  v-for="{ command, flatIndex } in group.items"
                  :key="command.id"
                  type="button"
                  class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors"
                  :class="
                    flatIndex === selectedIndex
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-secondary/70'
                  "
                  @mouseenter="selectedIndex = flatIndex"
                  @click="execute(command)"
                >
                  <component
                    :is="resolveIcon(command.icon)"
                    class="h-4 w-4 shrink-0"
                    :class="flatIndex === selectedIndex ? 'text-primary' : 'text-muted-foreground'"
                  />
                  <span class="min-w-0 truncate font-medium">{{ command.name }}</span>
                  <span class="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {{ command.description }}
                  </span>
                  <kbd v-if="command.shortcut" class="kbd-chip ml-1 shrink-0">{{ command.shortcut }}</kbd>
                </button>
              </div>
            </template>

            <div v-else class="px-4 py-10 text-center text-sm text-muted-foreground">
              {{ t("commandPalette.noResults") }}
            </div>
          </div>

          <div class="flex items-center justify-between border-t border-border bg-muted/35 px-4 py-2 text-[11px] text-muted-foreground">
            <div class="flex items-center gap-3">
              <span class="flex items-center gap-1">
                <kbd class="kbd-chip">↑</kbd><kbd class="kbd-chip">↓</kbd>
                {{ t("commandPalette.hintNavigate") }}
              </span>
              <span class="flex items-center gap-1">
                <kbd class="kbd-chip">↵</kbd>
                {{ t("commandPalette.hintRun") }}
              </span>
            </div>
            <span class="flex items-center gap-1">
              <kbd class="kbd-chip">Esc</kbd>
              {{ t("commandPalette.hintClose") }}
            </span>
          </div>
        </template>
      </div>
    </div>
  </Transition>
</template>
