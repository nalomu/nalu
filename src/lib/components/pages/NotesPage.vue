<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ChevronDown,
  Plus,
  Trash2,
  FileText,
  Search,
  Tag,
  Eye,
  Pencil,
  Columns2,
  X,
  Check,
} from "lucide-vue-next";
import type { Note } from "$lib/types";
import { useI18n } from "$lib/i18n";
import { useAiRefresh } from "$lib/composables/useAiRefresh";
import { renderMarkdown } from "$lib/utils/markdown";
import { useMobile } from "$lib/composables/useMobile";
import { useConfirmStore } from "$lib/stores/confirmStore";
import EmptyState from "$lib/components/ui/EmptyState.vue";

type DesktopViewMode = "edit" | "split" | "preview";

const route = useRoute();
const { t } = useI18n();
const { isMobilePlatform } = useMobile();
const confirmStore = useConfirmStore();

const notes = ref<Note[]>([]);
const selectedNote = ref<Note | null>(null);
const searchQuery = ref("");
const filterType = ref("all");
const selectedTag = ref("");
const preview = ref(false);
const desktopViewMode = ref<DesktopViewMode>("edit");
const showMobileTypePicker = ref(false);
const saveStatusVisible = ref(false);
let saveStatusTimer: ReturnType<typeof setTimeout> | null = null;

// Tag editor state
const tagInput = ref("");
const showTagSuggestions = ref(false);
const tagInputRef = ref<HTMLInputElement>();

function parseTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

const allTags = computed(() => {
  const set = new Set<string>();
  for (const note of notes.value) {
    for (const tag of parseTags(note.tags)) set.add(tag);
  }
  return [...set].sort();
});

const currentNoteTags = computed(() => {
  if (!selectedNote.value) return [] as string[];
  return parseTags(selectedNote.value.tags);
});

const tagSuggestions = computed(() => {
  const current = new Set(currentNoteTags.value);
  const query = tagInput.value.toLowerCase();
  return allTags.value.filter((tag) => !current.has(tag) && (!query || tag.toLowerCase().includes(query)));
});

const filteredNotes = computed(() =>
  notes.value.filter((note) => {
    const query = searchQuery.value.toLowerCase();
    if (query && !note.title.toLowerCase().includes(query) && !note.content.toLowerCase().includes(query)) return false;
    if (filterType.value !== "all" && note.note_type !== filterType.value) return false;
    if (selectedTag.value && !parseTags(note.tags).includes(selectedTag.value)) return false;
    return true;
  }),
);

const renderedContent = computed(() => renderMarkdown(selectedNote.value?.content ?? ""));
const charCount = computed(() => (selectedNote.value?.content ?? "").replace(/\s/g, "").length);

function flashSaved() {
  saveStatusVisible.value = true;
  if (saveStatusTimer) clearTimeout(saveStatusTimer);
  saveStatusTimer = setTimeout(() => {
    saveStatusVisible.value = false;
  }, 1600);
}

function setNoteTags(tags: string[]) {
  if (!selectedNote.value) return;
  selectedNote.value.tags = tags.join(",");
  void updateNote();
}

function addTag(tag: string) {
  const normalized = tag.trim();
  if (!normalized || !selectedNote.value) return;
  const tags = currentNoteTags.value;
  if (!tags.includes(normalized)) {
    setNoteTags([...tags, normalized]);
  }
  tagInput.value = "";
  showTagSuggestions.value = false;
}

function removeTag(tag: string) {
  setNoteTags(currentNoteTags.value.filter((item) => item !== tag));
}

function onTagInputKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "Enter" || event.key === ",") {
    event.preventDefault();
    if (tagInput.value.trim()) {
      addTag(tagInput.value);
    }
  }
  if (event.key === "Backspace" && !tagInput.value && currentNoteTags.value.length) {
    removeTag(currentNoteTags.value[currentNoteTags.value.length - 1]);
  }
}

function onTagInputBlur() {
  setTimeout(() => {
    if (tagInput.value.trim()) addTag(tagInput.value);
    showTagSuggestions.value = false;
  }, 150);
}

async function focusTagInput() {
  showTagSuggestions.value = true;
  await nextTick();
  tagInputRef.value?.focus();
}

async function loadNotes() {
  try {
    notes.value = await invoke("get_notes");
    const queryId = typeof route.query.id === "string" ? route.query.id : "";
    if (queryId && !selectedNote.value) {
      const target = notes.value.find((item) => item.id === queryId);
      if (target) selectNote(target);
    }
  } catch (error) {
    console.error(error);
  }
}

async function addNote() {
  selectedNote.value = await invoke("add_note", {
    title: t("notes.untitled"),
    content: "",
    tags: "",
    noteType: "memo",
  });
  preview.value = false;
  if (desktopViewMode.value === "preview") desktopViewMode.value = "edit";
  tagInput.value = "";
  await loadNotes();
}

async function updateNote() {
  const note = selectedNote.value;
  if (!note) return;
  await invoke("update_note", {
    id: note.id,
    title: note.title,
    content: note.content,
    tags: note.tags,
  });
  flashSaved();
  await loadNotes();
}

async function setNoteType(type: "memo" | "note") {
  if (!selectedNote.value) return;
  selectedNote.value.note_type = type;
  showMobileTypePicker.value = false;
  await updateNote();
}

async function deleteNote(id: string) {
  if (!isMobilePlatform.value) {
    const ok = await confirmStore.confirm({
      title: t("shell.deleteNoteConfirmTitle"),
      message: t("shell.deleteNoteConfirmBody"),
      confirmText: t("common.delete"),
      destructive: true,
    });
    if (!ok) return;
  }
  await invoke("delete_note", { id });
  if (selectedNote.value?.id === id) selectedNote.value = null;
  await loadNotes();
}

function selectNote(note: Note) {
  selectedNote.value = { ...note };
  preview.value = false;
  tagInput.value = "";
  showTagSuggestions.value = false;
}

function closeMobileNote() {
  selectedNote.value = null;
  preview.value = false;
  tagInput.value = "";
  showTagSuggestions.value = false;
}

function formatDate(value?: string) {
  if (!value) return "";
  return value.split(/[T ]/)[0] || "";
}

function noteSnippet(content?: string) {
  const normalized = (content ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return t("notes.empty");
  return normalized.length > 96 ? `${normalized.slice(0, 96)}…` : normalized;
}

watch(
  () => route.query.id,
  (id) => {
    if (typeof id === "string" && notes.value.length) {
      const target = notes.value.find((item) => item.id === id);
      if (target) selectNote(target);
    }
  },
);

onMounted(loadNotes);
useAiRefresh(loadNotes);
</script>

<template>
  <!-- Mobile layout preserved verbatim -->
  <div v-if="isMobilePlatform" class="flex h-full min-h-0 flex-col overflow-hidden">
    <div v-if="!selectedNote" class="flex h-full flex-col">
      <div class="border-b bg-background px-4 py-3">
        <div class="flex items-center gap-3">
          <div class="mobile-field flex flex-1 items-center gap-2 bg-secondary px-3">
            <Search class="h-5 w-5 shrink-0 text-muted-foreground" />
            <input v-model="searchQuery" class="min-w-0 flex-1 bg-transparent text-base outline-none" :placeholder="t('notes.search')" />
          </div>
          <button class="mobile-icon-button h-14 w-14 rounded-2xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90" @click="addNote">
            <Plus class="h-6 w-6" />
          </button>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <button
            v-for="type in ['all', 'memo', 'note']"
            :key="type"
            class="inline-flex h-10 min-w-16 items-center justify-center rounded-xl px-3 text-sm transition-colors"
            :class="filterType === type ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'"
            @click="filterType = type"
          >{{ t(`notes.${type}`) }}</button>
        </div>
        <div v-if="allTags.length" class="mt-2 flex items-center gap-1 overflow-x-auto">
          <Tag class="h-3 w-3 shrink-0 text-muted-foreground" />
          <button
            class="shrink-0 rounded px-2 py-1 text-[11px] transition-colors"
            :class="selectedTag === '' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'"
            @click="selectedTag = ''"
          >{{ t('notes.all') }}</button>
          <button
            v-for="tag in allTags"
            :key="tag"
            class="shrink-0 rounded px-2 py-1 text-[11px] transition-colors"
            :class="selectedTag === tag ? 'bg-accent text-accent-foreground' : 'bg-secondary text-muted-foreground hover:bg-secondary/70'"
            @click="selectedTag = selectedTag === tag ? '' : tag"
          >#{{ tag }}</button>
        </div>
      </div>
      <div class="flex-1 overflow-y-auto">
        <button
          v-for="note in filteredNotes"
          :key="note.id"
          class="w-full border-b px-4 py-4 text-left transition-colors active:bg-secondary"
          @click="selectNote(note)"
        >
          <div class="flex min-w-0 items-center gap-3">
            <FileText class="h-5 w-5 shrink-0 text-muted-foreground" />
            <span class="truncate text-base font-medium">{{ note.title }}</span>
          </div>
          <div class="mt-1 truncate pl-8 text-sm text-muted-foreground">{{ note.content || t('notes.empty') }}</div>
          <div v-if="parseTags(note.tags).length" class="mt-1 flex flex-wrap gap-1 pl-8">
            <span v-for="tag in parseTags(note.tags)" :key="tag" class="text-[10px] text-primary">#{{ tag }}</span>
          </div>
        </button>
        <div v-if="filteredNotes.length === 0" class="py-8 text-center text-sm text-muted-foreground">{{ t('notes.empty') }}</div>
      </div>
    </div>

    <div v-else class="flex h-full min-h-0 flex-col overflow-hidden">
      <div class="shrink-0 border-b bg-background px-4 py-3">
        <div class="flex items-center gap-2">
          <button class="mobile-icon-button rounded-xl text-muted-foreground transition-colors hover:bg-secondary" @click="closeMobileNote">
            <ArrowLeft class="h-4 w-4" />
          </button>
          <input v-model="selectedNote.title" class="min-w-0 flex-1 bg-transparent text-base font-semibold outline-none" @blur="updateNote" />
          <button
            class="mobile-icon-button rounded-xl text-muted-foreground transition-colors hover:bg-secondary"
            :class="{ 'bg-secondary text-primary': preview }"
            :title="preview ? t('notes.edit') : t('notes.preview')"
            @click="preview = !preview"
          >
            <Eye v-if="!preview" class="h-4 w-4" />
            <Pencil v-else class="h-4 w-4" />
          </button>
          <button class="mobile-icon-button rounded-xl text-muted-foreground/60 transition-colors hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10" @click="deleteNote(selectedNote.id)">
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
        <div class="mt-3 grid grid-cols-[24px_minmax(0,1fr)_88px] items-center gap-2">
          <Tag class="mx-auto h-4 w-4 shrink-0 text-muted-foreground" />
          <div class="relative min-w-0 flex-1">
            <div class="mobile-field flex flex-wrap items-center gap-1.5 border border-input bg-card px-3 py-1" @click="focusTagInput">
              <span v-for="tag in currentNoteTags" :key="tag" class="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs text-accent-foreground">
                #{{ tag }}
                <button class="transition-colors hover:text-red-500" @click.stop="removeTag(tag)">
                  <X class="h-3 w-3" />
                </button>
              </span>
              <input
                ref="tagInputRef"
                v-model="tagInput"
                class="min-w-[80px] flex-1 bg-transparent py-0.5 text-xs outline-none"
                :placeholder="currentNoteTags.length ? '' : t('notes.tagsPlaceholder')"
                @keydown="onTagInputKeydown"
                @focus="showTagSuggestions = true"
                @blur="onTagInputBlur"
              />
            </div>
            <div v-if="showTagSuggestions && tagSuggestions.length > 0" class="absolute left-0 right-0 top-full z-20 mt-1 max-h-40 overflow-y-auto rounded-lg border bg-card shadow-lg">
              <button
                v-for="tag in tagSuggestions"
                :key="tag"
                type="button"
                class="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs transition-colors hover:bg-accent"
                @mousedown.prevent="addTag(tag)"
              >
                <Tag class="h-3 w-3 text-muted-foreground" />
                #{{ tag }}
              </button>
            </div>
          </div>
          <button class="mobile-field flex items-center justify-between gap-2 bg-secondary px-3 text-sm" @click="showMobileTypePicker = true">
            <span class="truncate">{{ t(`notes.${selectedNote.note_type}`) }}</span>
            <ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        </div>
      </div>
      <div v-if="preview" class="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm leading-relaxed prose-sm" v-html="renderedContent" />
      <textarea
        v-else
        v-model="selectedNote.content"
        class="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 pb-[calc(var(--mobile-tabbar-height)+var(--mobile-safe-bottom)+24px)] font-mono text-base leading-relaxed outline-none"
        :placeholder="t('notes.startWriting')"
        @blur="updateNote"
      />
    </div>
    <Teleport to="body">
      <Transition name="modal">
        <div v-if="showMobileTypePicker" class="fixed inset-0 z-[95] flex items-end bg-black/35 p-4 backdrop-blur-sm" @click.self="showMobileTypePicker = false">
          <div class="w-full overflow-hidden rounded-2xl border bg-card shadow-2xl">
            <button
              v-for="type in ['memo', 'note'] as const"
              :key="type"
              class="flex h-14 w-full items-center justify-between border-b px-4 text-left text-base last:border-b-0"
              @click="setNoteType(type)"
            >
              <span>{{ t(`notes.${type}`) }}</span>
              <span class="h-5 w-5 rounded-full border-2" :class="selectedNote?.note_type === type ? 'border-primary ring-4 ring-primary/15' : 'border-muted-foreground/50'" />
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>

  <!-- Desktop Linear / Obsidian-inspired Notes Workspace -->
  <div v-else class="flex h-full min-h-0 overflow-hidden">
    <!-- Left note list rail -->
    <aside class="flex w-72 shrink-0 flex-col border-r border-border bg-sidebar/45">
      <div class="space-y-2.5 border-b border-border p-3">
        <div class="flex items-center gap-2">
          <div class="relative flex flex-1 items-center">
            <Search class="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              v-model="searchQuery"
              class="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-6 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/50"
              :placeholder="t('notes.search')"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="absolute right-2 text-muted-foreground hover:text-foreground"
              @click="searchQuery = ''"
            >
              <X class="h-3 w-3" />
            </button>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
            :title="t('common.add')"
            @click="addNote"
          >
            <Plus class="h-4 w-4" />
          </button>
        </div>

        <!-- Segmented type filter -->
        <div class="grid grid-cols-3 gap-0.5 rounded-lg border border-border bg-card p-0.5">
          <button
            v-for="type in ['all', 'memo', 'note']"
            :key="type"
            type="button"
            class="rounded-md py-1 text-[11px] font-medium transition-colors"
            :class="filterType === type ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
            @click="filterType = type"
          >
            {{ t(`notes.${type}`) }}
          </button>
        </div>

        <!-- Tag pills -->
        <div v-if="allTags.length" class="flex flex-wrap items-center gap-1">
          <Tag class="h-3 w-3 text-subtle-foreground" />
          <button
            type="button"
            class="rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors"
            :class="selectedTag === '' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-secondary'"
            @click="selectedTag = ''"
          >
            {{ t("notes.all") }}
          </button>
          <button
            v-for="tag in allTags"
            :key="tag"
            type="button"
            class="rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors"
            :class="selectedTag === tag ? 'bg-accent text-accent-foreground' : 'bg-secondary/80 text-muted-foreground hover:bg-secondary'"
            @click="selectedTag = selectedTag === tag ? '' : tag"
          >
            #{{ tag }}
          </button>
        </div>
      </div>

      <div class="flex-1 space-y-1 overflow-y-auto p-2">
        <div
          v-for="note in filteredNotes"
          :key="note.id"
          role="button"
          tabindex="0"
          class="group relative w-full cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors"
          :class="selectedNote?.id === note.id ? 'bg-accent/85 text-foreground shadow-xs' : 'hover:bg-secondary/70'"
          @click="selectNote(note)"
          @keydown.enter.prevent="selectNote(note)"
          @keydown.space.prevent="selectNote(note)"
        >
          <span
            v-if="selectedNote?.id === note.id"
            class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-primary"
          />
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[13px] font-medium text-foreground">{{ note.title }}</span>
            <span class="shrink-0 font-mono text-[10px] tabular-nums text-subtle-foreground">
              {{ formatDate(note.updated_at || note.created_at) }}
            </span>
          </div>
          <p class="mt-1 max-h-[2.45rem] overflow-hidden line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {{ noteSnippet(note.content) }}
          </p>
          <div v-if="parseTags(note.tags).length" class="mt-1.5 flex flex-wrap gap-1">
            <span
              v-for="tag in parseTags(note.tags).slice(0, 3)"
              :key="tag"
              class="rounded bg-card/80 px-1.5 py-0.5 text-[10px] text-primary"
            >
              #{{ tag }}
            </span>
          </div>
        </div>

        <div v-if="filteredNotes.length === 0" class="py-10 text-center text-xs text-muted-foreground">
          {{ t("notes.empty") }}
        </div>
      </div>
    </aside>

    <!-- Right editor / split / preview workspace -->
    <section class="flex min-w-0 flex-1 flex-col bg-card">
      <template v-if="selectedNote">
        <!-- Document top toolbar -->
        <div class="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
          <div class="flex items-center gap-2">
            <!-- Type switcher -->
            <div class="flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5">
              <button
                v-for="type in ['memo', 'note'] as const"
                :key="type"
                type="button"
                class="rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors"
                :class="selectedNote.note_type === type ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
                @click="setNoteType(type)"
              >
                {{ t(`notes.${type}`) }}
              </button>
            </div>

            <span class="text-[11px] font-mono tabular-nums text-subtle-foreground">
              {{ charCount }} {{ t("shell.words") }}
            </span>

            <span v-if="saveStatusVisible" class="inline-flex items-center gap-1 text-[11px] text-success">
              <Check class="h-3 w-3" />
              {{ t("shell.saved") }}
            </span>
          </div>

          <div class="flex items-center gap-2">
            <!-- 3-mode Edit / Split / Preview switcher -->
            <div class="flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                :class="desktopViewMode === 'edit' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
                @click="desktopViewMode = 'edit'"
              >
                <Pencil class="h-3 w-3" />
                {{ t("notes.edit") }}
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                :class="desktopViewMode === 'split' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
                @click="desktopViewMode = 'split'"
              >
                <Columns2 class="h-3 w-3" />
                {{ t("shell.notesSplit") }}
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                :class="desktopViewMode === 'preview' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
                @click="desktopViewMode = 'preview'"
              >
                <Eye class="h-3 w-3" />
                {{ t("notes.preview") }}
              </button>
            </div>

            <button
              type="button"
              class="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              :title="t('common.delete')"
              @click="deleteNote(selectedNote.id)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <!-- Title & Tags header -->
        <div class="shrink-0 border-b border-border/60 px-6 py-4" :class="desktopViewMode === 'split' ? '' : 'mx-auto w-full max-w-3xl'">
          <input
            v-model="selectedNote.title"
            class="w-full bg-transparent text-2xl font-bold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
            :placeholder="t('notes.untitled')"
            @blur="updateNote"
          />

          <div class="mt-2.5 flex items-start gap-2">
            <Tag class="mt-1.5 h-3.5 w-3.5 shrink-0 text-subtle-foreground" />
            <div class="relative flex-1">
              <div
                class="flex min-h-[28px] flex-wrap items-center gap-1.5 rounded-lg bg-transparent py-0.5"
                @click="focusTagInput"
              >
                <span
                  v-for="tag in currentNoteTags"
                  :key="tag"
                  class="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground"
                >
                  #{{ tag }}
                  <button type="button" class="transition-colors hover:text-destructive" @click.stop="removeTag(tag)">
                    <X class="h-3 w-3" />
                  </button>
                </span>
                <input
                  ref="tagInputRef"
                  v-model="tagInput"
                  class="min-w-[100px] flex-1 bg-transparent py-0.5 text-xs text-foreground outline-none placeholder:text-subtle-foreground"
                  :placeholder="currentNoteTags.length ? '' : t('notes.tagsPlaceholder')"
                  @keydown="onTagInputKeydown"
                  @focus="showTagSuggestions = true"
                  @blur="onTagInputBlur"
                />
              </div>
              <div
                v-if="showTagSuggestions && tagSuggestions.length > 0"
                class="surface-overlay absolute left-0 right-0 top-full z-20 mt-1 max-h-40 overflow-y-auto rounded-xl p-1"
              >
                <button
                  v-for="tag in tagSuggestions"
                  :key="tag"
                  type="button"
                  class="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                  @mousedown.prevent="addTag(tag)"
                >
                  <Tag class="h-3 w-3 text-muted-foreground" />
                  #{{ tag }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Editor / Split / Preview Body -->
        <div
          v-if="desktopViewMode === 'split'"
          class="grid min-h-0 flex-1 grid-cols-2 divide-x divide-border overflow-hidden"
        >
          <textarea
            v-model="selectedNote.content"
            class="h-full w-full resize-none bg-transparent p-6 font-mono text-[13px] leading-7 text-foreground outline-none"
            :placeholder="t('notes.startWriting')"
            @blur="updateNote"
          />
          <div class="nalu-prose h-full overflow-y-auto p-6" v-html="renderedContent" />
        </div>

        <div
          v-else-if="desktopViewMode === 'preview'"
          class="nalu-prose mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto px-6 py-5"
          v-html="renderedContent"
        />

        <div v-else class="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-6 py-5">
          <textarea
            v-model="selectedNote.content"
            class="h-full w-full flex-1 resize-none bg-transparent font-mono text-[13px] leading-7 text-foreground outline-none placeholder:text-subtle-foreground"
            :placeholder="t('notes.startWriting')"
            @blur="updateNote"
          />
        </div>
      </template>

      <div v-else class="flex flex-1 items-center justify-center p-8">
        <EmptyState :title="t('notes.selectOrCreate')" class="w-full max-w-sm">
          <template #icon>
            <FileText class="h-5 w-5" />
          </template>
          <template #action>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              @click="addNote"
            >
              <Plus class="h-3.5 w-3.5" />
              {{ t("commandPalette.quickAddNote") }}
            </button>
          </template>
        </EmptyState>
      </div>
    </section>
  </div>
</template>
