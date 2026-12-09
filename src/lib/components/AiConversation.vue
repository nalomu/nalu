<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { Send, LoaderCircle, Bot, User, Brain, Wrench, Square, Sparkles, ArrowUpRight } from "lucide-vue-next";
import { useSettingsStore } from "$lib/stores/settingsStore";
import { useI18n } from "$lib/i18n";
import { actionLabel, createAiHarness } from "$lib/ai/harness";

const props = defineProps<{ compact?: boolean }>();
const { t } = useI18n();
const { aiConfig } = storeToRefs(useSettingsStore());
const configError = computed(() => !aiConfig.value.api_key?.trim());

const harness = createAiHarness({
  chat: (messages, context) => invoke("ai_chat", { config: { ...aiConfig.value }, messages, context }),
  invoke: (command, params) => invoke(command, params),
  changed: () => emit("ai-data-changed"),
});

const { messages, busy, pending, status } = harness;
const inputText = ref("");
const messagesContainer = ref<HTMLDivElement>();
const textareaRef = ref<HTMLTextAreaElement>();

const starterPrompts = computed(() => [
  t("shell.aiStarter1"),
  t("shell.aiStarter2"),
  t("shell.aiStarter3"),
]);

function resizeTextarea() {
  const textarea = textareaRef.value;
  if (!textarea) return;
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, 144)}px`;
}

async function sendMessage(answer = inputText.value) {
  if (!answer.trim() || busy.value || configError.value) return;
  inputText.value = "";
  await harness.send(answer);
  await nextTick();
  resizeTextarea();
}

function keydown(event: KeyboardEvent) {
  if (!event.isComposing && event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void sendMessage();
  }
}

watch(
  [messages, status],
  async () => {
    await nextTick();
    const container = messagesContainer.value;
    if (container) container.scrollTop = container.scrollHeight;
  },
  { deep: true },
);

onBeforeUnmount(harness.stop);
</script>

<template>
  <div class="flex min-h-0 flex-col" :class="compact ? 'h-[420px]' : 'h-full'">
    <div v-if="configError" class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
        <Sparkles class="h-5 w-5" />
      </div>
      <p class="text-xs text-muted-foreground">请先在设置中配置 AI 服务。</p>
    </div>

    <template v-else>
      <div
        ref="messagesContainer"
        class="min-h-0 flex-1 overflow-y-auto"
        :class="compact ? 'p-3' : 'px-4 py-5 sm:px-6'"
        aria-live="polite"
        aria-label="对话记录"
      >
        <div class="mx-auto space-y-4" :class="compact ? '' : 'max-w-3xl'">
          <!-- Empty state with starter prompt chips -->
          <div v-if="!messages.length" class="flex flex-col items-center justify-center py-8 text-center" :class="compact ? 'gap-2.5' : 'gap-4 py-14'">
            <div class="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-gradient shadow-sm shadow-primary/25">
              <Sparkles class="h-5 w-5 text-white" />
            </div>
            <div class="space-y-1">
              <p class="text-sm font-semibold text-foreground">{{ t("dashboardExt.aiWelcome") }}</p>
              <p class="mx-auto max-w-md text-xs leading-relaxed text-muted-foreground">
                可以帮你查询、创建和修改任务与日程。需要补充信息时，我会在这里询问你。
              </p>
            </div>
            <div class="flex flex-wrap justify-center gap-1.5 pt-1">
              <button
                v-for="prompt in starterPrompts"
                :key="prompt"
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground"
                @click="sendMessage(prompt)"
              >
                <span>{{ prompt }}</span>
                <ArrowUpRight class="h-3 w-3 shrink-0 opacity-60" />
              </button>
            </div>
          </div>

          <!-- Message list -->
          <div
            v-for="(message, index) in messages"
            :key="index"
            class="flex items-start gap-2.5"
            :class="message.role === 'user' ? 'justify-end' : ''"
          >
            <span
              v-if="message.role === 'assistant'"
              class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-primary"
            >
              <Bot class="h-3.5 w-3.5" />
            </span>

            <div class="min-w-0 space-y-2" :class="compact ? 'max-w-[88%]' : 'max-w-[84%]'">
              <details
                v-if="message.reasoning"
                class="rounded-lg border border-border bg-secondary/45 text-xs"
              >
                <summary class="flex cursor-pointer items-center gap-1.5 px-3 py-2 text-muted-foreground">
                  <Brain class="h-3.5 w-3.5 text-primary" />
                  <span>思考过程</span>
                </summary>
                <p class="max-h-48 overflow-y-auto whitespace-pre-wrap border-t border-border/60 px-3 py-2.5 leading-relaxed text-muted-foreground">
                  {{ message.reasoning }}
                </p>
              </details>

              <div
                v-if="message.content"
                class="whitespace-pre-wrap break-words rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed"
                :class="
                  message.role === 'user'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'surface-card text-foreground'
                "
              >
                {{ message.content }}
              </div>

              <details
                v-if="message.actions?.length"
                class="rounded-lg border border-border bg-card text-xs"
                :open="message.actions.some((action) => action.status === 'running' || action.status === 'error')"
              >
                <summary class="flex cursor-pointer items-center gap-1.5 px-3 py-2 text-muted-foreground">
                  <Wrench class="h-3 w-3" />
                  <span>使用了 {{ message.actions.length }} 个工具</span>
                </summary>
                <div class="space-y-2.5 border-t border-border p-3">
                  <div v-for="(action, actionIndex) in message.actions" :key="actionIndex">
                    <div class="flex items-center gap-1.5 font-medium text-foreground">
                      <LoaderCircle v-if="action.status === 'running'" class="h-3 w-3 animate-spin text-primary" />
                      <span
                        v-else
                        :class="action.status === 'error' ? 'text-destructive' : 'text-success'"
                      >
                        {{
                          action.status === "success"
                            ? "✓"
                            : action.status === "error"
                              ? "✗"
                              : action.status === "cancelled"
                                ? "−"
                                : "…"
                        }}
                      </span>
                      {{ actionLabel(action.command) }}
                    </div>
                    <p class="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                      {{ JSON.stringify(action.params) }}
                    </p>
                    <pre
                      v-if="action.result"
                      class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-secondary/50 p-2 text-[11px]"
                      :class="action.status === 'error' ? 'text-destructive' : 'text-muted-foreground'"
                    >{{ action.result }}</pre>
                  </div>
                </div>
              </details>

              <div
                v-if="message.question"
                class="space-y-2.5 rounded-xl border border-primary/35 bg-accent/60 p-3.5 text-xs"
              >
                <p class="font-semibold text-foreground">{{ message.question.question }}</p>
                <p v-if="message.question.answer" class="text-muted-foreground">
                  已回答：{{ message.question.answer }}
                </p>
                <p v-else-if="message.question.cancelled" class="text-muted-foreground">已取消</p>
                <template v-else>
                  <div class="flex flex-wrap gap-1.5">
                    <button
                      v-for="option in message.question.options"
                      :key="option"
                      type="button"
                      class="rounded-lg border border-border bg-card px-3 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:border-primary hover:bg-accent disabled:opacity-50"
                      :disabled="busy || pending !== message.question"
                      @click="sendMessage(option)"
                    >
                      {{ option }}
                    </button>
                  </div>
                  <p class="text-[11px] text-muted-foreground">也可以在下方输入你的回答。</p>
                </template>
              </div>
            </div>

            <span
              v-if="message.role === 'user'"
              class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground"
            >
              <User class="h-3.5 w-3.5" />
            </span>
          </div>
        </div>
      </div>

      <!-- Floating Composer Area -->
      <div class="shrink-0 border-t border-border bg-background/60 p-3 sm:px-4">
        <div class="mx-auto space-y-2" :class="compact ? '' : 'max-w-3xl'">
          <div v-if="status" class="flex min-h-6 items-center gap-2 text-xs text-muted-foreground" role="status">
            <LoaderCircle v-if="busy" class="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
            <span class="flex-1 truncate">{{ status }}</span>
            <button
              v-if="busy || pending"
              type="button"
              class="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
              @click="harness.stop"
            >
              <Square class="h-3 w-3" />
              {{ pending ? "取消任务" : "停止" }}
            </button>
          </div>

          <div class="surface-card flex items-end gap-2 rounded-xl p-2 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15">
            <textarea
              ref="textareaRef"
              v-model="inputText"
              rows="1"
              class="max-h-36 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-[13px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
              :placeholder="pending ? '输入回答，继续本次任务…' : t('dashboardExt.aiPlaceholder')"
              :aria-label="pending ? '回答助手' : '输入消息'"
              :disabled="busy"
              @input="resizeTextarea"
              @keydown="keydown"
            />
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-40"
              :disabled="busy || !inputText.trim()"
              aria-label="发送消息"
              @click="sendMessage()"
            >
              <Send class="h-3.5 w-3.5" />
            </button>
          </div>

          <p v-if="!compact" class="px-1 text-right text-[10px] text-subtle-foreground">
            {{ t("shell.aiEnterHint") }}
          </p>
        </div>
      </div>
    </template>
  </div>
</template>
