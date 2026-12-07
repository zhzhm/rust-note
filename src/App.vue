<template>
  <div class="app-container">
    <!-- 顶部菜单栏 -->
    <header class="menu-bar">
      <div class="menu-items">
        <div class="menu-item" @click="toggleMenu('file')">
          <span class="menu-label">文件</span>
          <div v-if="activeMenu === 'file'" class="dropdown">
            <div class="dropdown-item" @click.stop="createNewFile">新建文件</div>
            <div class="dropdown-item" @click.stop="openFolder">打开本地文件夹</div>
            <div class="dropdown-item" @click.stop="showWebDavDialog = true; activeMenu = null">连接 WebDAV...</div>
            <div class="dropdown-item" @click.stop="saveFile">保存 <span class="shortcut-hint">Ctrl+S</span></div>
            <div class="dropdown-item" @click.stop="exportFile">导出 HTML</div>
            <div class="dropdown-sep"></div>
            <div class="dropdown-item" @click.stop="handleClose">关闭</div>
          </div>
        </div>
        <div class="menu-item" @click="toggleMenu('view')">
          <span class="menu-label">视图</span>
          <div v-if="activeMenu === 'view'" class="dropdown">
            <div class="dropdown-item" @click="toggleSidebar">切换侧边栏</div>
            <div class="dropdown-item" @click="togglePreview">切换预览</div>
          </div>
        </div>
        <div class="menu-item" @click="toggleMenu('search')">
          <span class="menu-label">搜索</span>
          <div v-if="activeMenu === 'search'" class="dropdown">
            <div class="dropdown-item" @click.stop="focusContentSearch">
              搜索文件内容 <span class="shortcut-hint">Ctrl+Shift+F</span>
            </div>
            <div class="dropdown-item" @click.stop="focusFileNameSearch">搜索文件名</div>
          </div>
        </div>
        <div class="menu-item" @click="toggleMenu('help')">
          <span class="menu-label">帮助</span>
          <div v-if="activeMenu === 'help'" class="dropdown">
            <div class="dropdown-item" @click="openAsciiDocGuide">Asciidoc 语法指南</div>
            <div class="dropdown-item" @click="showAbout = true">关于</div>
          </div>
        </div>
      </div>
    </header>

    <div class="main-content">
      <!-- 左侧目录树 -->
      <Sidebar
        v-if="showSidebar"
        ref="sidebarRef"
        :files="ws.files.value"
        :current-file-path="ws.currentFilePath.value"
        :workspace-dir="ws.workspaceDir.value"
        :workspace-label="ws.workspaceLabel.value"
        :is-web-d-a-v="ws.isWebDAV.value"
        :is-loading="ws.isLoading.value"
        :error="ws.error.value"
        :file-index="ws.fileIndex.value"
        :is-indexing="ws.isIndexing.value"
        :content-results="ws.searchResults.value"
        :content-total-matches="ws.searchTotalMatches.value"
        :content-truncated="ws.searchTruncated.value"
        :is-content-searching="ws.isContentSearching.value"
        :has-content-searched="ws.hasSearched.value"
        @select-file="handleFileSelect"
        @expand-directory="ws.expandDirectory"
        @create-file="handleSidebarCreateFile"
        @create-directory="handleSidebarCreateDirectory"
        @delete-file="handleDeleteFile"
        @copy-file="handleCopyFile"
        @rename-file="handleRenameFile"
        @open-folder="openFolder"
        @clear-error="ws.error.value = null"
        @refresh-index="ws.buildFileIndex()"
        @search-content="handleSearchContent"
        @open-match="handleOpenMatch"
      />

      <!-- 主编辑区域 -->
      <main class="editor-container">
        <!-- 左侧编辑区 -->
        <div class="editor-panel" :style="{ width: editorWidth + '%' }">
          <div class="panel-header">
            <span class="panel-title">
              {{ ws.getFileName(ws.currentFilePath.value) }}
              <span v-if="ws.isDirty.value" class="dirty-indicator">*</span>
            </span>
          </div>
          <textarea
            ref="editorRef"
            v-model="currentContent"
            class="editor-textarea"
            placeholder="输入 Asciidoc 语法..."
            spellcheck="false"
            @scroll="syncPreviewScroll"
            @click="syncCursorToPreview"
            @keydown="onEditorKeydown"
          ></textarea>
        </div>

        <!-- 可拖拽分隔条 -->
        <div v-if="showPreview" class="divider" @mousedown="startDrag">
          <div class="divider-handle"></div>
        </div>

        <!-- 右侧预览区 -->
        <div v-if="showPreview" class="preview-panel" :style="{ width: (100 - editorWidth - 4) + '%' }">
          <div class="panel-header">
            <span class="panel-title">实时预览</span>
          </div>
          <div ref="previewRef" class="preview-content" v-html="renderedHtml" @scroll="syncEditorScroll"></div>
        </div>
      </main>
    </div>

    <!-- WebDAV 连接对话框 -->
    <WebDavDialog
      :visible="showWebDavDialog"
      :connecting="webDavConnecting"
      :error="webDavError"
      @close="showWebDavDialog = false; webDavError = null"
      @connect="handleWebDavConnect"
    />

    <!-- 关于对话框 -->
    <div v-if="showAbout" class="modal-overlay" @click="showAbout = false">
      <div class="modal-content about-modal" @click.stop>
        <div class="modal-header">
          <h2 class="modal-title">关于 rust-note</h2>
          <button @click="showAbout = false" class="close-btn">✕</button>
        </div>
        <div class="modal-body about-body">
          <p class="about-name"><strong>rust-note</strong></p>
          <p class="about-version">版本 0.1.0</p>
          <p class="about-desc">基于 Tauri + Vue 3 的 AsciiDoc 编辑器，支持实时预览与文件管理。</p>
          <div class="about-divider"></div>
          <p class="about-contact">
            开发者：Zhiming Zhang<br />
            邮箱：<a href="mailto:bearzzm@163.com" class="about-email">bearzzm@163.com</a>
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import Asciidoctor from 'asciidoctor'
import hljs from 'highlight.js'
import { ElMessageBox } from 'element-plus'
import Sidebar from './components/Sidebar.vue'
import WebDavDialog from './components/WebDavDialog.vue'
import { useWorkspace, type WebDavConfig } from './composables/useWorkspace'
import { openUrl } from '@tauri-apps/plugin-opener'
import { getCurrentWindow } from '@tauri-apps/api/window'

const asciidoctor = Asciidoctor()
const ws = useWorkspace()

const showSidebar = ref(true)
const showPreview = ref(true)
const activeMenu = ref<string | null>(null)
const editorWidth = ref(50)
const showAbout = ref(false)
const showWebDavDialog = ref(false)
const webDavConnecting = ref(false)
const webDavError = ref<string | null>(null)
const isDragging = ref(false)
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null)

// --- scroll sync ---
const editorRef = ref<HTMLTextAreaElement | null>(null)
const previewRef = ref<HTMLDivElement | null>(null)
const isScrollSyncing = ref(false)
let cursorSyncTimer: ReturnType<typeof setTimeout> | null = null
let lastSyncedLine = -1

function getScrollPercent(el: HTMLElement): number {
  const maxScroll = el.scrollHeight - el.clientHeight
  if (maxScroll <= 0) return 0
  return el.scrollTop / maxScroll
}

function scrollToPercent(el: HTMLElement, percent: number) {
  const maxScroll = el.scrollHeight - el.clientHeight
  if (maxScroll <= 0) return
  // Avoid tiny adjustments that cause rounding-drift feedback loops
  const target = Math.round(percent * maxScroll)
  if (Math.abs(el.scrollTop - target) < 2) return
  el.scrollTop = target
}

/** 编辑器滚动 → 预览跟随 */
function syncPreviewScroll() {
  if (isScrollSyncing.value) return
  isScrollSyncing.value = true
  const editor = editorRef.value
  const preview = previewRef.value
  if (editor && preview) {
    scrollToPercent(preview, getScrollPercent(editor))
  }
  requestAnimationFrame(() => {
    isScrollSyncing.value = false
  })
}

/** 预览滚动 → 编辑器跟随 */
function syncEditorScroll() {
  if (isScrollSyncing.value) return
  isScrollSyncing.value = true
  const editor = editorRef.value
  const preview = previewRef.value
  if (editor && preview) {
    scrollToPercent(editor, getScrollPercent(preview))
  }
  requestAnimationFrame(() => {
    isScrollSyncing.value = false
  })
}

/** 仅导航键（方向键/翻页等）触发光标行同步；Ctrl+X 无选区时删除当前行 */
function onEditorKeydown(e: KeyboardEvent) {
  const navKeys = [
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'PageUp', 'PageDown', 'Home', 'End',
  ]
  if (navKeys.includes(e.key)) {
    syncCursorToPreview()
    return
  }

  // Ctrl+X / Cmd+X — 无选区时删除整行，有选区时走浏览器原生剪切
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key === 'x') {
    const editor = editorRef.value
    if (!editor) return
    // 有选区时不拦截（走原生剪切）
    if (editor.selectionStart !== editor.selectionEnd) return

    e.preventDefault()
    deleteCurrentLine()
  }
}

/** 光标行变化时 → 预览跟随滚动 */
function syncCursorToPreview() {
  if (cursorSyncTimer) clearTimeout(cursorSyncTimer)
  cursorSyncTimer = setTimeout(() => {
    const editor = editorRef.value
    const preview = previewRef.value
    if (!editor || !preview) return

    const text = editor.value
    const cursorPos = editor.selectionStart
    const textBefore = text.substring(0, cursorPos)
    const currentLine = textBefore.split('\n').length - 1 // 0-indexed

    if (currentLine === lastSyncedLine) return

    const totalLines = text.split('\n').length
    const maxScroll = preview.scrollHeight - preview.clientHeight
    if (maxScroll <= 0) return

    const linePercent = totalLines > 1 ? currentLine / (totalLines - 1) : 0
    const targetScrollTop = linePercent * maxScroll
    const lineDelta = Math.abs(currentLine - lastSyncedLine)
    lastSyncedLine = currentLine

    // Prevent the resulting preview scroll event from pulling the editor
    isScrollSyncing.value = true

    if (lineDelta === 1) {
      // One-line movement: follow proportionally so preview scrolls incrementally
      scrollToPercent(preview, linePercent)
    } else {
      // Large jump (click, page-up/down): minimal scroll to bring target into view
      const viewportTop = preview.scrollTop
      const viewportBottom = preview.scrollTop + preview.clientHeight
      if (targetScrollTop < viewportTop) {
        preview.scrollTop = targetScrollTop
      } else if (targetScrollTop > viewportBottom) {
        preview.scrollTop = targetScrollTop - preview.clientHeight + 40
      }
    }

    requestAnimationFrame(() => {
      isScrollSyncing.value = false
    })
  }, 100)
}

/** 删除光标所在行（Ctrl+X 无选区时触发） */
function deleteCurrentLine() {
  const editor = editorRef.value
  if (!editor) return

  const content = editor.value
  const cursorPos = editor.selectionStart

  // 找到当前行的起始位置
  const textBefore = content.substring(0, cursorPos)
  const lineStart = textBefore.lastIndexOf('\n') + 1

  // 找到当前行结束位置（包含尾部换行符）
  const textAfter = content.substring(lineStart)
  const nextNewline = textAfter.indexOf('\n')

  let deleteFrom: number
  let deleteTo: number
  let newCursorPos: number

  if (nextNewline === -1) {
    // 最后一行，无尾部换行符
    if (lineStart === 0) {
      // 只有一行 → 清空
      deleteFrom = 0
      deleteTo = content.length
      newCursorPos = 0
    } else {
      // 多行中的最后一行 → 连带前面的换行符一起删除，避免留下空行
      deleteFrom = lineStart - 1
      deleteTo = content.length
      newCursorPos = lineStart - 1
    }
  } else {
    // 普通行 → 删除该行及尾部换行符
    deleteFrom = lineStart
    deleteTo = lineStart + nextNewline + 1
    newCursorPos = lineStart
  }

  // 更新内容
  ws.currentContent.value =
    content.substring(0, deleteFrom) + content.substring(deleteTo)

  // 更新光标位置（不超出新内容长度）
  newCursorPos = Math.min(newCursorPos, content.substring(0, deleteFrom).length)

  // Vue 更新 textarea DOM 后恢复光标
  nextTick(() => {
    editor.setSelectionRange(newCursorPos, newCursorPos)
  })

  syncCursorToPreview()
}

// v-model on textarea needs a writable ref; we bind to ws.currentContent
const currentContent = computed({
  get: () => ws.currentContent.value,
  set: (value: string) => {
    ws.currentContent.value = value
  },
})

const renderedHtml = computed(() => {
  return renderAsciiDoc(ws.currentContent.value)
})

function renderAsciiDoc(content: string): string {
  if (!content) return ''
  return asciidoctor.convert(content, { safe: 'safe' }) as string
}

// 监听预览 HTML 变化，对代码块进行语法高亮
watch(renderedHtml, () => {
  nextTick(() => {
    document.querySelectorAll('.preview-content pre code').forEach((el) => {
      hljs.highlightElement(el as HTMLElement)
    })
  })
})

function toggleMenu(menu: string) {
  activeMenu.value = activeMenu.value === menu ? null : menu
}

function openAsciiDocGuide() {
  openUrl('https://docs.asciidoctor.org/asciidoc/latest/syntax-quick-reference/')
  activeMenu.value = null
}

async function createNewFile() {
  activeMenu.value = null
  if (ws.isDemoMode()) {
    ws.error.value = '请先打开本地文件夹或连接 WebDAV'
    return
  }
  try {
    const { value } = await ElMessageBox.prompt('请输入文件名（以 .adoc 结尾）：', '新建文件', {
      inputValue: '新文档.adoc',
      confirmButtonText: '确定',
      cancelButtonText: '取消',
    })
    if (value) {
      ws.createFile(ws.workspaceDir.value || '', value)
    }
  } catch {
    // user cancelled
  }
}

function handleSidebarCreateFile(payload: { parentPath: string; name: string }) {
  ws.createFile(payload.parentPath, payload.name)
}

function handleSidebarCreateDirectory(payload: { parentPath: string; name: string }) {
  ws.createDirectory(payload.parentPath, payload.name)
}

// ---- 全文搜索 ----

function handleSearchContent(payload: { query: string; caseSensitive: boolean }) {
  ws.searchContent(payload.query, payload.caseSensitive)
}

/** 双击搜索结果：打开文件并把光标定位到匹配行 */
async function handleOpenMatch(payload: { path: string; line: number | null }) {
  if (payload.path === ws.currentFilePath.value) {
    // 已打开的文件直接定位，避免重新读取丢失未保存内容
    if (payload.line) {
      revealEditorLine(payload.line)
    }
    return
  }

  ws.clearAutoSaveTimer()
  if (ws.isDirty.value) {
    const result = await showSwitchConfirmDialog()
    if (result === 'save') {
      await ws.saveCurrentFile()
    } else if (result === 'cancel') {
      ws.scheduleAutoSave()
      return
    }
  }

  await ws.openFileAtLine(payload.path, payload.line)
}

// 搜索定位请求 → 编辑器滚动/光标
watch(
  () => ws.revealTarget.value,
  (target) => {
    if (!target) return
    nextTick(() => revealEditorLine(target.line))
  },
)

/** 把编辑器的光标移动到指定行，并把该行滚动到视口上三分之一处 */
function revealEditorLine(lineNumber: number) {
  const editor = editorRef.value
  if (!editor) return

  const lines = editor.value.split('\n')
  const index = Math.max(0, Math.min(lineNumber - 1, lines.length - 1))

  let offset = 0
  for (let i = 0; i < index; i += 1) {
    offset += lines[i].length + 1
  }

  editor.focus()
  editor.setSelectionRange(offset, offset)

  const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 22
  editor.scrollTop = Math.max(0, index * lineHeight - editor.clientHeight / 3)

  // 强制重新同步预览滚动
  lastSyncedLine = -1
  syncCursorToPreview()
}

function focusContentSearch() {
  activeMenu.value = null
  showSidebar.value = true
  nextTick(() => sidebarRef.value?.focusContentSearch())
}

function focusFileNameSearch() {
  activeMenu.value = null
  showSidebar.value = true
  nextTick(() => sidebarRef.value?.focusFileNameSearch())
}

function saveFile() {
  activeMenu.value = null
  ws.saveCurrentFile()
}

function handleKeyDown(e: KeyboardEvent) {
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key === 's') {
    e.preventDefault()
    ws.saveCurrentFile()
    return
  }
  // Ctrl/Cmd+Shift+F — 工作区全文搜索
  if (mod && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault()
    focusContentSearch()
  }
}

function openFolder() {
  activeMenu.value = null
  ws.pickAndSetDirectory()
}

async function handleWebDavConnect(config: WebDavConfig) {
  webDavConnecting.value = true
  webDavError.value = null
  try {
    await ws.connectWebDAV(config)
    showWebDavDialog.value = false
  } catch (e) {
    webDavError.value = String(e)
  } finally {
    webDavConnecting.value = false
  }
}

function handleDeleteFile(path: string) {
  ws.deleteFile(path)
}

function handleCopyFile(sourcePath: string) {
  const normalized = sourcePath.replace(/\\/g, '/')
  const lastDot = normalized.lastIndexOf('.')
  const baseName = normalized.substring(normalized.lastIndexOf('/') + 1)
  let newBase: string
  if (lastDot > normalized.lastIndexOf('/')) {
    const namePart = baseName.substring(0, baseName.lastIndexOf('.'))
    const extPart = baseName.substring(baseName.lastIndexOf('.'))
    newBase = namePart + ' - 副本' + extPart
  } else {
    newBase = baseName + ' - 副本'
  }
  const destPath = normalized.substring(0, normalized.lastIndexOf('/') + 1) + newBase
  ws.copyEntry(sourcePath, destPath)
}

function handleRenameFile(payload: { path: string; newName: string }) {
  ws.renameEntry(payload.path, payload.newName)
}

function exportFile() {
  activeMenu.value = null
  if (!ws.currentContent.value) return
  const html = renderedHtml.value
  const blob = new Blob([html], { type: 'text/html' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = ws.getFileName(ws.currentFilePath.value).replace(/\.adoc$/, '.html')
  a.click()
  URL.revokeObjectURL(url)
}

async function handleFileSelect(path: string) {
  // Don't prompt if clicking the same file
  if (path === ws.currentFilePath.value) return

  ws.clearAutoSaveTimer()

  if (ws.isDirty.value) {
    const result = await showSwitchConfirmDialog()
    if (result === 'save') {
      await ws.saveCurrentFile()
    } else if (result === 'cancel') {
      ws.scheduleAutoSave()
      return
    }
    // 'discard': fall through to switch without saving
  }

  ws.openFile(path)
  ws.scheduleAutoSave()
}

async function handleClose() {
  activeMenu.value = null

  // Stop auto-save timer to prevent it firing during the prompt
  ws.clearAutoSaveTimer()

  if (ws.isDirty.value) {
    const result = await showCloseConfirmDialog()
    if (result === 'save') {
      await ws.saveCurrentFile()
      getCurrentWindow().close()
    } else if (result === 'discard') {
      getCurrentWindow().close()
    }
    // 'cancel': resume auto-save and do nothing
    ws.scheduleAutoSave()
  } else {
    getCurrentWindow().close()
  }
}

function showConfirmDialog(message: string, saveLabel: string): Promise<'save' | 'discard' | 'cancel'> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div')
    overlay.className = 'modal-overlay'
    overlay.innerHTML = `
      <div class="modal-content close-confirm-modal" style="max-width:380px">
        <div class="modal-header">
          <h2 class="modal-title">文件未保存</h2>
        </div>
        <div class="modal-body" style="color:#d4d4d4;text-align:center;padding:16px 0">
          <p>${message}</p>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;padding:0 20px 16px">
          <button class="btn-cancel" id="confirm-btn-discard">不保存</button>
          <button class="btn-cancel" id="confirm-btn-cancel">取消</button>
          <button class="btn-connect" id="confirm-btn-save">${saveLabel}</button>
        </div>
      </div>
    `
    document.body.appendChild(overlay)

    const cleanup = () => {
      overlay.remove()
    }

    overlay.querySelector('#confirm-btn-save')?.addEventListener('click', () => {
      cleanup()
      resolve('save')
    })
    overlay.querySelector('#confirm-btn-discard')?.addEventListener('click', () => {
      cleanup()
      resolve('discard')
    })
    overlay.querySelector('#confirm-btn-cancel')?.addEventListener('click', () => {
      cleanup()
      resolve('cancel')
    })
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        cleanup()
        resolve('cancel')
      }
    })
  })
}

function showSwitchConfirmDialog(): Promise<'save' | 'discard' | 'cancel'> {
  return showConfirmDialog('当前文件尚未保存，是否保存后再切换？', '保存并切换')
}

function showCloseConfirmDialog(): Promise<'save' | 'discard' | 'cancel'> {
  return showConfirmDialog('当前文件尚未保存，是否保存后再关闭？', '保存并关闭')
}

function toggleSidebar() {
  showSidebar.value = !showSidebar.value
}

function togglePreview() {
  showPreview.value = !showPreview.value
}

function startDrag(e: MouseEvent) {
  e.preventDefault()
  isDragging.value = true
}

function handleMouseMove(e: MouseEvent) {
  if (!isDragging.value) return
  const container = (e.target as HTMLElement).closest('.editor-container')
  if (!container) return
  const rect = container.getBoundingClientRect()
  const newWidth = ((e.clientX - rect.left) / rect.width) * 100
  editorWidth.value = Math.max(20, Math.min(80, newWidth))
}

function handleMouseUp() {
  isDragging.value = false
}

onMounted(() => {
  document.addEventListener('mousemove', handleMouseMove)
  document.addEventListener('mouseup', handleMouseUp)
  document.addEventListener('keydown', handleKeyDown)
  ws.init()
})

onUnmounted(() => {
  document.removeEventListener('mousemove', handleMouseMove)
  document.removeEventListener('mouseup', handleMouseUp)
  document.removeEventListener('keydown', handleKeyDown)
  if (cursorSyncTimer) clearTimeout(cursorSyncTimer)
})
</script>

<style scoped>
/* -------------------------
   Global Layout and Reset
   ------------------------- */
.app-container {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100%;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  background-color: #282c34;
  color: #e0e0e0;
}

/* -------------------------
   Top Menu Bar
   ------------------------- */
.menu-bar {
  display: flex;
  padding: 0 15px;
  background-color: #3c4251;
  border-bottom: 1px solid #444;
}

.menu-items {
  display: flex;
  flex-direction: row;
}

.menu-item {
  position: relative;
  cursor: pointer;
  padding: 8px 10px;
  display: flex;
  align-items: center;
  font-size: 14px;
}

.menu-label {
  font-weight: bold;
}

.dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  background-color: #3c4251;
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.2);
  z-index: 100;
  display: flex;
  flex-direction: column;
  min-width: 150px;
}

.dropdown-item {
  padding: 8px 15px;
  cursor: pointer;
}

.dropdown-item:hover {
  background-color: #4d5667;
}

.dropdown-sep {
  height: 1px;
  background-color: #555;
  margin: 3px 8px;
}

/* --------------------------
   Main Content Layout (Sidebar + Editor)
   --------------------------- */
.main-content {
  display: flex;
  flex-direction: row;
  flex-grow: 1;
  overflow: hidden;
}

/* -------------------------
   Editor Area (The main content split)
   --------------------------- */
.editor-container {
  flex-grow: 1;
  display: flex;
  flex-direction: row;
  overflow: hidden;
}

.panel-header {
  background-color: #333;
  padding: 10px 15px;
  flex-shrink: 0;
}

.panel-title {
  font-weight: bold;
}

.dirty-indicator {
  color: #ffa726;
  font-weight: bold;
  margin-left: 2px;
}

.shortcut-hint {
  color: #888;
  font-size: 11px;
  margin-left: 8px;
  float: right;
}

/* Editor Panel */
.editor-panel {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
}

/* Editor Textarea */
.editor-textarea {
  flex: 1;
  width: calc(100%);
  min-height: 0;
  border: none;
  outline: none;
  padding: 12px 12px 12px 15px;
  background-color: #1e1e1e;
  color: #d4d4d4;
  font-family: monospace;
  font-size: 14px;
  line-height: 1.6;
  resize: none;
  overflow: auto;
  box-sizing: border-box;
  scrollbar-gutter: stable;
}

/* Divider handle for resizing */
.divider {
  cursor: col-resize;
  background-color: #444;
  flex-shrink: 0;
  width: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.divider-handle {
  width: 4px;
  height: 40px;
  cursor: col-resize;
  background-color: #666;
  border-radius: 2px;
}

/* Preview Panel */
.preview-panel {
  display: flex;
  flex-direction: column;
  flex-grow: 1;
  background-color: #1a1a2e;
  box-shadow: -2px 0 5px rgba(0, 0, 0, 0.3);
}

.preview-content {
  flex-grow: 1;
  padding: 20px;
  overflow-y: auto;
  overflow-x: auto;
  color: #d4d4d4;
}


.about-body {
  text-align: center;
  color: #d4d4d4;
}

.about-name {
  font-size: 18px;
  margin-bottom: 4px;
}

.about-version {
  font-size: 13px;
  color: #888;
  margin-bottom: 12px;
}

.about-desc {
  font-size: 13px;
  color: #aaa;
  line-height: 1.5;
}

.about-divider {
  height: 1px;
  background-color: #444;
  margin: 16px 0;
}

.about-contact {
  font-size: 13px;
  color: #bbb;
  line-height: 1.8;
}

.about-email {
  color: #6db3f8;
  text-decoration: none;
}

.about-email:hover {
  text-decoration: underline;
}

</style>

<!-- Non-scoped styles for dynamically created modals and AsciiDoc rendered HTML (v-html content) -->
<style>
/* -------------------------
   Modal (used by both template About dialog and dynamic confirm dialog)
   ------------------------- */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background-color: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
}

.modal-content {
  background-color: #3c4251;
  padding: 20px;
  border-radius: 8px;
  width: 80%;
  max-width: 420px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid #444;
  padding-bottom: 10px;
  margin-bottom: 20px;
}

.modal-title {
  font-size: 16px;
  color: #e0e0e0;
}

.close-btn {
  background: none;
  border: none;
  color: #ccc;
  font-size: 20px;
  cursor: pointer;
}

.close-btn:hover {
  color: #fff;
}

.btn-cancel {
  padding: 8px 20px;
  background-color: transparent;
  border: 1px solid #555;
  border-radius: 4px;
  color: #ccc;
  cursor: pointer;
  font-size: 14px;
}

.btn-cancel:hover {
  background-color: #4a4f5a;
}

.btn-connect {
  padding: 8px 24px;
  background-color: #4caf50;
  border: none;
  border-radius: 4px;
  color: white;
  cursor: pointer;
  font-size: 14px;
}

.btn-connect:hover:not(:disabled) {
  background-color: #45a049;
}

.btn-connect:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* -------------------------
   Asciidoc Rendering Styles (For Preview)
   ------------------------------- */
/* Soft wrap for all rendered preview content so wide text never overflows the pane */
.preview-content * {
  overflow-wrap: break-word;
  word-wrap: break-word;
}

.preview-content h1,
.preview-content h2,
.preview-content h3,
.preview-content h4,
.preview-content h5,
.preview-content h6 {
  color: #e0e0e0;
}

.preview-content p,
.preview-content li,
.preview-content td,
.preview-content th {
  color: #d4d4d4;
}

.preview-content a {
  color: #6db3f8;
}

.preview-content table {
  border-collapse: collapse;
  margin: 15px 0;
  max-width: 100%;
}

.preview-content img {
  max-width: 100%;
  height: auto;
}

.preview-content th,
.preview-content td {
  border: 1px solid #555;
  padding: 8px 12px;
}

.preview-content th {
  background-color: #2a2a3e;
}

.preview-content hr {
  border-color: #444;
}

.admonition {
  padding: 10px 20px;
  margin: 15px 0;
  border-radius: 4px;
  border-left: 5px solid;
}

.admonition-title {
  font-weight: bold;
  display: block;
  margin-bottom: 5px;
}

.admonition-content {
  padding-left: 10px;
}

.admonition.note {
  border-color: #42a5f5;
  background-color: #1a2332;
  color: #bbdefb;
}

.admonition.tip {
  border-color: #66bb6a;
  background-color: #1a2e1f;
  color: #c8e6c9;
}

.admonition.important {
  border-color: #ffa726;
  background-color: #2e2618;
  color: #ffe0b2;
}

.admonition.warning {
  border-color: #ffd54f;
  background-color: #2e2a18;
  color: #fff9c4;
}

.admonition.caution {
  border-color: #ce93d8;
  background-color: #261e2e;
  color: #e1bee7;
}

.quote {
  border-left: 4px solid #666;
  padding-left: 20px;
  margin: 15px 0;
  color: #aaa;
}

.preview-content pre {
  white-space: pre-wrap;
}

.code-block pre {
  background-color: #2d2d2d;
  padding: 15px;
  border-radius: 5px;
  overflow-x: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-wrap: break-word;
}

.code-block code {
  font-family: monospace;
  color: #ffffff;
}

/* Font-based icon fallback using emoji (no Font Awesome dependency) */
.admonitionblock td.icon i.fa {
  font-style: normal;
  font-size: 1.2em;
}

.admonitionblock td.icon i.fa::before {
  display: inline;
}

.admonitionblock td.icon .icon-tip::before {
  content: '💡';
}
.admonitionblock td.icon .icon-note::before {
  content: 'ℹ️';
}
.admonitionblock td.icon .icon-important::before {
  content: '❗';
}
.admonitionblock td.icon .icon-warning::before {
  content: '⚠️';
}
.admonitionblock td.icon .icon-caution::before {
  content: '🔥';
}
.admonitionblock td.icon .icon-bulb::before {
  content: '💡';
}
.admonitionblock td.icon .icon-info::before {
  content: 'ℹ️';
}
.admonitionblock td.icon .icon-exclamation::before {
  content: '❗';
}
.admonitionblock td.icon .icon-fire::before {
  content: '🔥';
}

/* Hide Font Awesome icon font text (empty boxes) */
.admonitionblock td.icon i.fa {
  font-family: inherit;
}

/* Custom dark thin scrollbar */
::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

::-webkit-scrollbar-track {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  background-color: #555;
  border-radius: 3px;
}

::-webkit-scrollbar-thumb:hover {
  background-color: #777;
}

::-webkit-scrollbar-corner {
  background: transparent;
}

/* Firefox scrollbar */
* {
  scrollbar-width: thin;
  scrollbar-color: #555 transparent;
}
</style>
