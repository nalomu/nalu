<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { downloadDir } from '@tauri-apps/api/path'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { open, save } from '@tauri-apps/plugin-dialog'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import { openPath } from '@tauri-apps/plugin-opener'
import {
  Check, ChevronLeft, ChevronRight, CircleAlert, Copy, Database, Download, Eye, EyeOff,
  FileDown, FileUp, FolderOpen, KeyRound, LoaderCircle, Plus, RefreshCw, Save, Server,
  Settings, ShieldCheck, Trash2, Upload, User, Users, X
} from 'lucide-vue-next'
import type { MysqlUser } from '$lib/types'
import { Tabs, TabsList, TabsTrigger } from '$lib/components/ui/tabs'
import { Button } from '$lib/components/ui/button'
import { Input } from '$lib/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '$lib/components/ui/dialog'
import { useToastStore } from '$lib/stores/toastStore'

const toastStore = useToastStore()

type Tab = 'databases' | 'users' | 'transfer' | 'settings';
type ServerUser = { user: string; host: string; plugin: string };
type MessageType = 'success' | 'error';
type TransferKind = 'import' | 'export';
type TransferStage = 'starting' | 'transferring' | 'finalizing' | 'completed' | 'failed';
type MysqlTransferProgress = {
  operationId: string;
  kind: TransferKind;
  stage: Exclude<TransferStage, 'failed'>;
  processedBytes: number;
  totalBytes: number | null;
  percent: number | null;
};
type TransferProgress = Omit<MysqlTransferProgress, 'stage'> & { stage: TransferStage; label: string };
type MysqlImportResult = { processedBytes: number };
type MysqlExportResult = { filePath: string; processedBytes: number };
const activeTab = ref<Tab>('databases')
const config = reactive({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: '' })
const connected = ref(false)
const loading = ref(false)
const error = ref('')
const success = ref('')
const databases = ref<string[]>([])
const users = ref<MysqlUser[]>([])
const currentPage = ref(1)
const pageSize = 10
const createOpen = ref(false)
const credentialOpen = ref(false)
const selectedUser = ref<MysqlUser | null>(null)
const createForm = reactive({ database: '', username: '', password: '', host: 'localhost' })
const credentialForm = reactive({ database: '', username: '', password: '' })
const showCreatePassword = ref(false)
const showCredentialPassword = ref(false)
const showUserPassword = ref(false)
const updatedPassword = ref('')
const actionLoading = ref(false)
const selectedExportDatabase = ref('')
const exportDir = ref('')
const lastExportPath = ref('')
const selectedImportDatabase = ref('')
const importFile = ref('')
const serverUsers = ref<ServerUser[]>([])
const messageDialogOpen = ref(false)
const messageDialogType = ref<MessageType>('success')
const messageDialogTitle = ref('')
const messageDialogMessage = ref('')
const confirmOpen = ref(false)
const confirmTitle = ref('')
const confirmMessage = ref('')
let confirmResolver: ((value: boolean) => void) | null = null
const transferProgress = ref<TransferProgress | null>(null)
let activeTransferOperationId: string | null = null
let unlistenTransferProgress: UnlistenFn | null = null
const PROTECTED_USERS = ['root', 'mysql.sys', 'mysql.session', 'mysql.infoschema', 'debian-sys-maint']
const managedDatabases = computed(() => [...new Set([...databases.value, ...users.value.flatMap((item) => item.databases.split(',').map((value) => value.trim()).filter(Boolean))])].sort())
const totalPages = computed(() => Math.max(1, Math.ceil(managedDatabases.value.length / pageSize)))
const pagedDatabases = computed(() => managedDatabases.value.slice((currentPage.value - 1) * pageSize, currentPage.value * pageSize))

function clearMessages() {
  error.value = ''
  success.value = ''
}

function showSuccess(message: string, title = '操作完成') {
  success.value = message
  error.value = ''
  messageDialogType.value = 'success'
  messageDialogTitle.value = title
  messageDialogMessage.value = message
  messageDialogOpen.value = true
}

function showError(exception: unknown, title = '操作失败') {
  const message = String(exception)
  error.value = message
  success.value = ''
  messageDialogType.value = 'error'
  messageDialogTitle.value = title
  messageDialogMessage.value = message
  messageDialogOpen.value = true
}

function requestConfirm(title: string, message: string) {
  confirmTitle.value = title
  confirmMessage.value = message
  confirmOpen.value = true
  return new Promise<boolean>((resolve) => {
    confirmResolver = resolve
  })
}

function resolveConfirm(value: boolean) {
  confirmOpen.value = false
  confirmResolver?.(value)
  confirmResolver = null
}

function createOperationId() {
  return crypto.randomUUID()
}

function startTransfer(kind: TransferKind, label: string) {
  activeTransferOperationId = createOperationId()
  transferProgress.value = {
    operationId: activeTransferOperationId,
    kind,
    label,
    stage: 'starting',
    processedBytes: 0,
    totalBytes: null,
    percent: kind === 'import' ? 0 : null,
  }
  return activeTransferOperationId
}

function finishTransfer(successful: boolean) {
  if (transferProgress.value) {
    transferProgress.value.stage = successful ? 'completed' : 'failed'
    transferProgress.value.label = successful
      ? `${transferProgress.value.kind === 'import' ? '导入' : '导出'}完成`
      : `${transferProgress.value.kind === 'import' ? '导入' : '导出'}失败`
    if (successful) transferProgress.value.percent = 100
  }
  activeTransferOperationId = null
  if (successful) setTimeout(() => {
    if (transferProgress.value?.stage === 'completed') transferProgress.value = null
  }, 1200)
}

function isTransferRunning(kind: TransferKind) {
  return transferProgress.value?.kind === kind
    && ['starting', 'transferring', 'finalizing'].includes(transferProgress.value.stage)
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** unitIndex
  return `${value.toFixed(unitIndex === 0 || value >= 100 ? 0 : 1)} ${units[unitIndex]}`
}

function transferAmount(progress: TransferProgress) {
  if (progress.totalBytes !== null) {
    return `${formatBytes(progress.processedBytes)} / ${formatBytes(progress.totalBytes)}`
  }
  return `已处理 ${formatBytes(progress.processedBytes)}`
}

function userForDatabase(database: string) { return users.value.find((item) => item.databases.split(',').map((value) => value.trim()).includes(database)) }

function formatDate(value?: string) {
  if (!value) return '服务器已有'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(date)
}

function saveConfig() { localStorage.setItem('nalu-mysql-config', JSON.stringify(config)) }

async function loadUsers() { users.value = await invoke('get_mysql_users') }

async function testConnection(showMessage = true) {
  loading.value = true
  clearMessages()
  try {
    connected.value = await invoke('mysql_test_connection', { config })
    saveConfig()
    if (showMessage) showSuccess('MySQL 连接成功')
    if (connected.value) await Promise.all([refreshDatabases(), loadServerUsers()])
  } catch (exception) {
    connected.value = false
    showError(exception, '连接失败')
  } finally {
    loading.value = false
  }
}

async function refreshDatabases() {
  try {
    const [serverDatabases, managedUsers] = await Promise.all([invoke<string[]>('mysql_list_databases', { config }), invoke<MysqlUser[]>('get_mysql_users')])
    databases.value = serverDatabases
    users.value = managedUsers
    selectedExportDatabase.value ||= serverDatabases[0] || ''
    selectedImportDatabase.value ||= serverDatabases[0] || ''
  } catch (exception) {
    showError(exception, '刷新数据库失败')
  }
}

function openCreate() {
  Object.assign(createForm, { database: '', username: '', password: '', host: 'localhost' })
  createOpen.value = true
}

async function loadServerUsers() {
  clearMessages()
  try {
    serverUsers.value = await invoke<ServerUser[]>('mysql_list_server_users', { config })
  } catch (exception) {
    showError(exception, '读取用户失败')
  }
}

async function dropServerUser(item: ServerUser) {
  if (!await requestConfirm('删除 MySQL 用户', `确认删除用户 ${item.user}@${item.host}？此操作不可恢复。`)) return
  actionLoading.value = true
  clearMessages()
  try {
    await invoke('mysql_drop_server_user', { config, username: item.user, host: item.host })
    await loadServerUsers()
    showSuccess(`用户 ${item.user}@${item.host} 已删除`)
  } catch (exception) {
    showError(exception, '删除用户失败')
  } finally {
    actionLoading.value = false
  }
}

function openCredential(database = '') {
  Object.assign(credentialForm, { database, username: '', password: '' })
  credentialOpen.value = true
}

async function testCredential(item: { database: string; username: string; password: string }) {
  await invoke('mysql_test_connection', { config: { ...config, user: item.username, password: item.password, database: item.database } })
}

async function saveCredential() {
  actionLoading.value = true
  clearMessages()
  try {
    await testCredential(credentialForm)
    await invoke('upsert_mysql_user', { ...credentialForm })
    await loadUsers()
    credentialOpen.value = false
    showSuccess('凭据已验证并保存')
  } catch (exception) {
    showError(exception, '保存凭据失败')
  } finally {
    actionLoading.value = false
  }
}

async function createDatabase() {
  actionLoading.value = true
  clearMessages()
  try {
    await invoke('mysql_create_database_with_user', { config, databaseName: createForm.database.trim(), newUsername: createForm.username.trim(), newPassword: createForm.password, host: createForm.host.trim() || 'localhost' })
    createOpen.value = false
    await refreshDatabases()
    showSuccess(`数据库 ${createForm.database} 和管理用户已创建`)
  } catch (exception) {
    showError(exception, '创建数据库失败')
  } finally {
    actionLoading.value = false
  }
}

async function deleteDatabase(database: string) {
  const user = userForDatabase(database)
  if (!await requestConfirm('删除数据库', `确认删除数据库 ${database}？此操作不可恢复。`)) return
  try {
    await invoke('mysql_delete_database_with_user', { config, databaseName: database, username: user?.username || null })
    await refreshDatabases()
    showSuccess(`数据库 ${database} 已删除`)
  } catch (exception) {
    showError(exception, '删除数据库失败')
  }
}

async function importCredentials() {
  const path = await open({ multiple: false, filters: [{ name: 'MySQL 凭据', extensions: ['json'] }] })
  if (!path) return
  try {
    const records = JSON.parse(await readTextFile(path as string))
    let imported = 0
    for (const record of records) {
      const item = { database: String(record.database ?? record.databases ?? '').split(',')[0].trim(), username: String(record.username ?? ''), password: String(record.password ?? '') }
      if (!item.database || !item.username || !item.password) continue
      await testCredential(item)
      await invoke('upsert_mysql_user', item)
      imported++
    }
    await loadUsers()
    showSuccess(`已验证并导入 ${imported} 条凭据`)
  } catch (exception) {
    showError(exception, '导入凭据失败')
  }
}

async function exportCredentials() {
  const path = await save({ defaultPath: 'mysql-credentials.json', filters: [{ name: 'MySQL 凭据', extensions: ['json'] }] })
  if (!path) return
  await writeTextFile(path, JSON.stringify(users.value.map(({ username, password, databases: database }) => ({ database, username, password })), null, 2))
  showSuccess('凭据已导出')
}

async function exportDatabase() {
  actionLoading.value = true
  clearMessages()
  const operationId = startTransfer('export', `正在导出 ${selectedExportDatabase.value}`)
  try {
    const result = await invoke<MysqlExportResult>('mysql_export', { operationId, config: { ...config, database: selectedExportDatabase.value }, exportDir: exportDir.value, table: null })
    lastExportPath.value = result.filePath
    finishTransfer(true)
    showSuccess(`数据库已导出（${formatBytes(result.processedBytes)}）到 ${lastExportPath.value}`, '导出完成')
  } catch (exception) {
    finishTransfer(false)
    showError(exception, '导出失败')
  } finally {
    actionLoading.value = false
  }
}

async function importDatabase() {
  if (!await requestConfirm('导入 SQL 文件', `确认导入到 ${selectedImportDatabase.value}？导入过程可能覆盖同名对象。`)) return
  actionLoading.value = true
  clearMessages()
  const operationId = startTransfer('import', `正在导入 ${selectedImportDatabase.value}`)
  try {
    const result = await invoke<MysqlImportResult>('mysql_import', { operationId, config: { ...config, database: selectedImportDatabase.value }, filePath: importFile.value })
    finishTransfer(true)
    showSuccess(`SQL 文件已导入，共传输 ${formatBytes(result.processedBytes)}`, '导入完成')
  } catch (exception) {
    finishTransfer(false)
    showError(exception, '导入失败')
  } finally {
    actionLoading.value = false
  }
}

async function updatePassword() {
  if (!selectedUser.value || !updatedPassword.value) return
  await invoke('update_mysql_user', { id: selectedUser.value.id, password: updatedPassword.value, databases: null })
  await loadUsers()
  selectedUser.value = null
  showSuccess('本地凭据密码已更新')
}

onMounted(async () => {
  unlistenTransferProgress = await listen<MysqlTransferProgress>('mysql-transfer-progress', ({ payload }) => {
    if (payload.operationId !== activeTransferOperationId || !transferProgress.value) return
    transferProgress.value = {
      ...payload,
      label: payload.stage === 'finalizing'
        ? '数据已传输，正在等待 MySQL 完成'
        : `${payload.kind === 'import' ? '正在导入' : '正在导出'} ${payload.kind === 'import' ? selectedImportDatabase.value : selectedExportDatabase.value}`,
    }
  })
  const saved = localStorage.getItem('nalu-mysql-config')
  if (saved) try {
    Object.assign(config, JSON.parse(saved))
  } catch {
    localStorage.removeItem('nalu-mysql-config')
  }
  try {
    exportDir.value = await downloadDir()
  } catch {
  }
  try {
    await loadUsers()
  } catch (exception) {
    showError(exception, '初始化 MySQL 管理器失败')
  }
  if (config.password) await testConnection(false)
})

onUnmounted(() => unlistenTransferProgress?.())
</script>

<template>
  <div>
    <div class="min-h-full bg-background">
      <div class="max-w-6xl mx-auto px-6 py-7">
        <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary">
              <Database class="h-4 w-4" />
            </div>
            <div>
              <h1 class="text-lg font-semibold tracking-tight text-foreground">MySQL 管理器</h1>
              <p class="text-xs text-muted-foreground">管理数据库、独立用户和数据迁移</p>
            </div>
          </div>
          <span
            class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs"
            :class="connected ? 'border-success/30 bg-success/10 text-success' : 'border-border bg-card text-muted-foreground'"
          >
            <span class="h-1.5 w-1.5 rounded-full" :class="connected ? 'bg-success' : 'bg-muted-foreground/50'" />
            {{ connected ? `${config.user}@${config.host}:${config.port}` : '未连接' }}
          </span>
        </div>
        <Tabs v-model="activeTab" class="mb-6 w-fit">
          <TabsList>
            <TabsTrigger v-for="tab in [{ id: 'databases', text: '数据库管理', icon: Database }, { id: 'users', text: '用户管理', icon: Users }, { id: 'transfer', text: '导入导出', icon: FileUp }, { id: 'settings', text: '系统配置', icon: Settings }]" :key="tab.id" :value="tab.id">
              <component :is="tab.icon" class="w-4 h-4" />
              {{ tab.text }}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div v-if="error" class="message-box bg-red-50 text-red-700">
          <CircleAlert class="w-4 h-4" />
          <span class="flex-1">{{ error }}</span>
          <button class="rounded p-0.5 transition-colors hover:bg-red-100" @click="error = ''">
            <X class="w-4 h-4" />
          </button>
        </div>
        <div v-if="success" class="message-box bg-emerald-50 text-emerald-700">
          <Check class="w-4 h-4" />
          <span class="flex-1">{{ success }}</span>
          <button class="rounded p-0.5 transition-colors hover:bg-emerald-100" @click="success = ''">
            <X class="w-4 h-4" />
          </button>
        </div>

        <section v-if="activeTab === 'databases'">
          <div class="flex justify-between gap-4 mb-5">
            <div><h2 class="text-xl font-bold">数据库管理</h2>
              <p class="text-sm text-muted-foreground">创建数据库，或导入已有数据库凭据。</p></div>
            <div class="flex gap-2 flex-wrap">
              <Button variant="outline" @click="importCredentials">
                <Upload class="w-4 h-4" />
                导入凭据
              </Button>
              <Button variant="outline" :disabled="!users.length" @click="exportCredentials">
                <Download class="w-4 h-4" />
                导出凭据
              </Button>
              <Button variant="outline" @click="openCredential()">
                <KeyRound class="w-4 h-4" />
                手动录入
              </Button>
              <Button variant="outline" :disabled="!connected" @click="refreshDatabases">
                <RefreshCw class="w-4 h-4" />
                刷新
              </Button>
              <button class="primary-button" :disabled="!connected" @click="openCreate">
                <Plus class="w-4 h-4" />
                创建数据库
              </button>
            </div>
          </div>
          <div v-if="!connected && !managedDatabases.length" class="empty-state">
            <Server class="w-10 h-10 text-primary" />
            <h3>连接 MySQL 或导入旧系统凭据</h3>
            <button class="primary-button mt-4" @click="activeTab = 'settings'">前往系统配置</button>
          </div>
          <div v-else class="panel overflow-hidden">
            <table class="w-full">
              <thead>
              <tr>
                <th>数据库名</th>
                <th>管理用户</th>
                <th>创建时间</th>
                <th>操作</th>
              </tr>
              </thead>
              <tbody>
              <tr v-for="database in pagedDatabases" :key="database">
                <td class="font-medium">{{ database }}</td>
                <td>
                  <button v-if="userForDatabase(database)" class="user-chip" @click="selectedUser = userForDatabase(database)!">
                    <User class="w-3.5 h-3.5" />
                    {{ userForDatabase(database)?.username }}
                  </button>
                  <button v-else class="action-link" @click="openCredential(database)">录入凭据</button>
                </td>
                <td>{{ formatDate(userForDatabase(database)?.created_at) }}</td>
                <td>
                  <button v-if="connected" class="action-link text-red-500" @click="deleteDatabase(database)">
                    <Trash2 class="w-3.5 h-3.5" />
                    删除
                  </button>
                </td>
              </tr>
              </tbody>
            </table>
            <div class="flex justify-between px-4 py-3 border-t"><span class="text-xs">共 {{ managedDatabases.length }} 个数据库</span>
              <div class="flex items-center">
                <button class="rounded-md p-1 transition-colors hover:bg-secondary disabled:opacity-30 disabled:hover:bg-transparent" :disabled="currentPage === 1" @click="currentPage--">
                  <ChevronLeft class="w-4 h-4" />
                </button>
                <span class="px-3">{{ currentPage }} / {{ totalPages }}</span>
                <button class="rounded-md p-1 transition-colors hover:bg-secondary disabled:opacity-30 disabled:hover:bg-transparent" :disabled="currentPage === totalPages" @click="currentPage++">
                  <ChevronRight class="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="activeTab === 'users'">
          <div class="flex justify-between gap-4 mb-5">
            <div><h2 class="text-xl font-bold">用户管理</h2>
              <p class="text-sm text-muted-foreground">服务器上的所有 MySQL 用户，可删除多余或错误的用户。</p></div>
            <button class="secondary-button" :disabled="!connected" @click="loadServerUsers">
              <RefreshCw class="w-4 h-4" />
              刷新
            </button>
          </div>
          <div v-if="!connected" class="empty-state">
            <Server class="w-10 h-10 text-muted-foreground/50 mb-3" />
            <p class="text-sm text-muted-foreground">请先连接 MySQL 服务器</p>
            <button class="primary-button mt-4" @click="activeTab = 'settings'">前往系统配置</button>
          </div>
          <div v-else class="panel overflow-hidden">
            <table class="w-full">
              <thead>
              <tr>
                <th>用户名</th>
                <th>主机 (Host)</th>
                <th>认证插件</th>
                <th>操作</th>
              </tr>
              </thead>
              <tbody>
              <tr v-for="su in serverUsers" :key="`${su.user}@${su.host}`">
                <td class="font-medium">{{ su.user }}</td>
                <td>{{ su.host }}</td>
                <td class="text-xs text-muted-foreground">{{ su.plugin }}</td>
                <td>
                  <button
                    v-if="!PROTECTED_USERS.includes(su.user)"
                    class="action-link text-red-500"
                    :disabled="actionLoading"
                    @click="dropServerUser(su)"
                  >
                    <Trash2 class="w-4 h-4" />
                    删除
                  </button>
                  <span v-else class="text-xs text-muted-foreground">系统用户</span>
                </td>
              </tr>
              </tbody>
            </table>
            <div class="px-4 py-3 border-t"><span class="text-xs">共 {{ serverUsers.length }} 个用户</span></div>
          </div>
        </section>

        <section v-else-if="activeTab === 'transfer'"><h2 class="text-xl font-bold mb-5">数据库导入导出</h2>
          <div class="grid md:grid-cols-2 gap-5">
            <div class="panel p-5">
              <h3 class="font-semibold flex gap-2 mb-4">
                <FileDown class="w-4 h-4" />
                导出数据库
              </h3>
              <label class="field-label"><span>数据库</span><select v-model="selectedExportDatabase">
                <option v-for="database in databases" :key="database">{{ database }}</option>
              </select></label>
              <button class="path-picker mt-4" @click="open({ directory: true }).then(path => { if (path) exportDir = path as string })">
                <FolderOpen class="w-4 h-4" />
                {{ exportDir || '选择目录' }}
              </button>
              <button class="primary-button mt-4" :disabled="!selectedExportDatabase || !exportDir || actionLoading" @click="exportDatabase">
                <LoaderCircle v-if="isTransferRunning('export')" class="w-4 h-4 animate-spin" />
                <Download v-else class="w-4 h-4" />
                {{ isTransferRunning('export') ? '导出中' : '导出' }}
              </button>
              <button v-if="lastExportPath" class="action-link ml-3" @click="openPath(exportDir)">打开目录</button>
              <div v-if="transferProgress?.kind === 'export'" class="transfer-progress mt-4">
                <div class="flex items-center justify-between text-xs">
                  <span>{{ transferProgress.label }}</span>
                  <span>{{ transferProgress.percent === null ? transferAmount(transferProgress) : `${transferProgress.percent}% · ${transferAmount(transferProgress)}` }}</span>
                </div>
                <div class="progress-track" :class="{ 'progress-track-indeterminate': transferProgress.percent === null }">
                  <div v-if="transferProgress.percent !== null" class="progress-bar" :style="{ width: `${transferProgress.percent}%` }" />
                  <div v-else class="progress-bar progress-bar-indeterminate" />
                </div>
              </div>
            </div>
            <div class="panel p-5">
              <h3 class="font-semibold flex gap-2 mb-4">
                <FileUp class="w-4 h-4" />
                导入数据库
              </h3>
              <label class="field-label"><span>目标数据库</span><select v-model="selectedImportDatabase">
                <option v-for="database in databases" :key="database">{{ database }}</option>
              </select></label>
              <button class="upload-zone mt-4" @click="open({ filters: [{ name: 'SQL', extensions: ['sql'] }] }).then(path => { if (path) importFile = path as string })">
                <Upload class="w-8 h-8" />
                <span>{{ importFile || '选择 SQL 文件' }}</span></button>
              <button class="primary-button mt-4" :disabled="!selectedImportDatabase || !importFile || actionLoading" @click="importDatabase">
                <LoaderCircle v-if="isTransferRunning('import')" class="w-4 h-4 animate-spin" />
                <Upload v-else class="w-4 h-4" />
                {{ isTransferRunning('import') ? '导入中' : '开始导入' }}
              </button>
              <div v-if="transferProgress?.kind === 'import'" class="transfer-progress mt-4">
                <div class="flex items-center justify-between text-xs">
                  <span>{{ transferProgress.label }}</span>
                  <span>{{ transferProgress.percent === null ? transferAmount(transferProgress) : `${transferProgress.percent}% · ${transferAmount(transferProgress)}` }}</span>
                </div>
                <div class="progress-track">
                  <div class="progress-bar" :style="{ width: `${transferProgress.percent}%` }" />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section v-else><h2 class="text-xl font-bold mb-5">系统配置</h2>
          <div class="panel max-w-3xl p-5">
            <div v-if="connected" class="flex gap-3 p-4 mb-6 rounded-xl bg-emerald-50 text-emerald-800">
              <ShieldCheck class="w-5 h-5" />
              <span>连接正常</span></div>
            <div class="grid gap-4 sm:grid-cols-2">
              <label class="field-label sm:col-span-2"><span>主机地址</span><input v-model="config.host" /></label><label class="field-label"><span>端口</span><input
              v-model.number="config.port"
              type="number"
            /></label><label class="field-label"><span>管理用户</span><input v-model="config.user" /></label><label class="field-label sm:col-span-2"><span>管理密码</span><input
              v-model="config.password"
              type="password"
            /></label></div>
            <button class="primary-button mt-6" :disabled="loading" @click="testConnection(true)">
              <LoaderCircle v-if="loading" class="w-4 h-4 animate-spin" />
              <Save v-else class="w-4 h-4" />
              保存并测试
            </button>
          </div>
        </section>
      </div>
    </div>

    <Dialog :open="createOpen || credentialOpen" @update:open="(v) => { if (!v) createOpen = credentialOpen = false }">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ createOpen ? '创建数据库和用户' : '录入已有数据库凭据' }}</DialogTitle>
        </DialogHeader>
        <div class="space-y-4">
          <label class="field-label"><span>数据库名</span><Input v-model="(createOpen ? createForm : credentialForm).database" /></label>
          <label class="field-label"><span>用户名</span><Input v-model="(createOpen ? createForm : credentialForm).username" /></label>
          <label class="field-label"><span>密码</span>
            <div class="password-field"><Input v-model="(createOpen ? createForm : credentialForm).password" :type="(createOpen ? showCreatePassword : showCredentialPassword) ? 'text' : 'password'" />
              <button type="button" @click="createOpen ? showCreatePassword = !showCreatePassword : showCredentialPassword = !showCredentialPassword">
                <Eye class="w-4 h-4" />
              </button>
            </div>
          </label>
          <label v-if="createOpen" class="field-label"><span>主机 (Host)</span>
            <select v-model="createForm.host">
              <option value="localhost">localhost (仅本机)</option>
              <option value="%">% (任意主机)</option>
            </select>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="createOpen = credentialOpen = false">取消</Button>
          <Button :disabled="actionLoading" @click="createOpen ? createDatabase() : saveCredential()">{{ createOpen ? '创建' : '测试并保存' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog :open="!!selectedUser" @update:open="(v) => { if (!v) selectedUser = null }">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>数据库用户信息</DialogTitle>
        </DialogHeader>
        <div v-if="selectedUser" class="space-y-4">
          <div
            v-for="[label, value] in [['数据库', selectedUser.databases], ['用户名', selectedUser.username], ['密码', showUserPassword ? selectedUser.password : '••••••••']]"
            :key="label"
            class="credential-row"
          >
            <div><span>{{ label }}</span><strong>{{ value }}</strong></div>
            <button class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-card hover:text-foreground" @click="writeText(String(value)); toastStore.success('已复制')">
              <Copy class="w-4 h-4" />
            </button>
          </div>
          <button class="action-link" @click="showUserPassword = !showUserPassword">
            <EyeOff v-if="showUserPassword" class="w-4 h-4" />
            <Eye v-else class="w-4 h-4" />
            显示/隐藏密码
          </button>
          <label class="field-label"><span>更新本地记录密码</span><Input v-model="updatedPassword" type="password" /></label>
          <Button :disabled="!updatedPassword" @click="updatePassword">保存本地密码</Button>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog :open="confirmOpen" @update:open="(v) => { if (!v) resolveConfirm(false) }">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ confirmTitle }}</DialogTitle>
        </DialogHeader>
        <p class="text-sm text-muted-foreground leading-6">{{ confirmMessage }}</p>
        <DialogFooter>
          <Button variant="outline" @click="resolveConfirm(false)">取消</Button>
          <Button :disabled="actionLoading" @click="resolveConfirm(true)">确认</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog :open="messageDialogOpen" @update:open="messageDialogOpen = $event">
      <DialogContent>
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Check v-if="messageDialogType === 'success'" class="w-5 h-5 text-emerald-600" />
            <CircleAlert v-else class="w-5 h-5 text-red-600" />
            {{ messageDialogTitle }}
          </DialogTitle>
        </DialogHeader>
        <p class="text-sm text-muted-foreground leading-6 break-words">{{ messageDialogMessage }}</p>
        <DialogFooter>
          <Button @click="messageDialogOpen = false">知道了</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>

<style scoped>
@reference "../../../app.css";
.tab-button {
  @apply inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-muted-foreground;
}

.tab-active {
  @apply bg-accent text-accent-foreground font-medium;
}

.primary-button {
  @apply inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium transition-colors hover:bg-primary/90 disabled:opacity-40 disabled:hover:bg-primary;
}

.secondary-button {
  @apply inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border bg-card text-sm transition-colors hover:bg-secondary disabled:opacity-40 disabled:hover:bg-card;
}

.panel {
  @apply rounded-xl border border-border bg-card shadow-xs;
}

.field-label {
  @apply flex flex-col gap-1.5 text-xs font-medium text-muted-foreground;
}

.field-label input {
  @apply h-9 w-full rounded-lg border border-input bg-background px-3 text-xs text-foreground outline-none focus:border-ring;
}

.field-label select {
  @apply h-9 w-full rounded-lg border border-input bg-background px-3 text-xs text-foreground outline-none focus:border-ring;
}

.message-box {
  @apply mb-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs;
}

.empty-state {
  @apply flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/60 p-8;
}

table th {
  @apply border-b border-border bg-muted/50 px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground;
}

table td {
  @apply border-b border-border/70 px-4 py-3 text-xs;
}

.user-chip, .action-link {
  @apply inline-flex items-center gap-1.5 text-xs font-medium text-primary transition-colors hover:text-primary/70;
}

.path-picker {
  @apply w-full flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-secondary;
}

.upload-zone {
  @apply w-full min-h-36 rounded-xl border border-dashed flex flex-col items-center justify-center gap-2 transition-colors hover:bg-secondary hover:border-primary/40;
}

.transfer-progress {
  @apply rounded-lg border bg-secondary/50 px-3 py-2 text-muted-foreground;
}

.progress-track {
  @apply mt-2 h-2 overflow-hidden rounded-full bg-background;
}

.progress-bar {
  @apply h-full rounded-full bg-primary transition-all duration-500;
}

.progress-track-indeterminate {
  @apply relative;
}

.progress-bar-indeterminate {
  width: 35%;
  animation: mysql-progress-indeterminate 1.2s ease-in-out infinite;
}

@keyframes mysql-progress-indeterminate {
  from { transform: translateX(-110%); }
  to { transform: translateX(310%); }
}

.password-field {
  @apply relative;
}

.password-field button {
  @apply absolute right-3 top-2.5 text-muted-foreground transition-colors hover:text-foreground;
}

.credential-row {
  @apply flex items-center justify-between gap-3 rounded-xl border bg-secondary px-4 py-3;
}

.credential-row div {
  @apply flex flex-col;
}

.credential-row span {
  @apply text-xs text-muted-foreground;
}

.credential-row strong {
  @apply font-mono text-sm;
}
</style>
