import { defineStore } from "pinia";
import { ref } from "vue";

const SIDEBAR_STORAGE_KEY = "nalu-sidebar-collapsed";

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export const useUiStore = defineStore("ui", () => {
  const sidebarCollapsed = ref<boolean>(readSidebarCollapsed());
  const aiDrawerOpen = ref(false);
  const commandPaletteOpen = ref(false);

  function setSidebarCollapsed(value: boolean) {
    sidebarCollapsed.value = value;
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(value));
    } catch {}
  }

  function toggleSidebar() {
    setSidebarCollapsed(!sidebarCollapsed.value);
  }

  function openAiDrawer() {
    aiDrawerOpen.value = true;
  }

  function closeAiDrawer() {
    aiDrawerOpen.value = false;
  }

  function toggleAiDrawer() {
    aiDrawerOpen.value = !aiDrawerOpen.value;
  }

  function openCommandPalette() {
    commandPaletteOpen.value = true;
  }

  function closeCommandPalette() {
    commandPaletteOpen.value = false;
  }

  function toggleCommandPalette() {
    commandPaletteOpen.value = !commandPaletteOpen.value;
  }

  return {
    sidebarCollapsed,
    aiDrawerOpen,
    commandPaletteOpen,
    setSidebarCollapsed,
    toggleSidebar,
    openAiDrawer,
    closeAiDrawer,
    toggleAiDrawer,
    openCommandPalette,
    closeCommandPalette,
    toggleCommandPalette,
  };
});
