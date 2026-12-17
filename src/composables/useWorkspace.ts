import { ref, computed, watch, onUnmounted } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'

export interface FileEntry {
  name: string
  path: string
  is_dir: boolean
  children?: FileEntry[] | null
}

export interface WebDavConfig {
  url: string
  username: string
  password: string
  base_path: string | null
}

export interface Settings {
  workspace_dir: string | null
  backend_type: string
  webdav: WebDavConfig | null
}

/** 一处内容匹配（含两行左右预览上下文） */
export interface SearchMatch {
  line: number
  text: string
  next_line?: string | null
}

/** 单个文件的内容搜索结果 */
export interface SearchFileResult {
  path: string
  name: string
  matches: SearchMatch[]
  match_count: number
}

/** 一次全文搜索的结果 */
export interface SearchResponse {
  files: SearchFileResult[]
  total_matches: number
  scanned_files: number
  truncated: boolean
}

/** 需要在编辑器中定位到的目标（seq 保证同一行重复打开也能触发） */
export interface RevealTarget {
  line: number
  seq: number
}

export function useWorkspace() {
  const settings = ref<Settings>({
    workspace_dir: null,
    backend_type: 'Local',
    webdav: null,
  })
  const workspaceDir = computed(() => settings.value.workspace_dir)
  const backendType = computed(() => settings.value.backend_type)
  const isWebDAV = computed(() => settings.value.backend_type === 'WebDAV')
  const isLocal = computed(() => settings.value.backend_type === 'Local')

  const workspaceLabel = computed(() => {
    if (isWebDAV.value && settings.value.webdav) {
      return settings.value.webdav.url
    }
    if (workspaceDir.value) {
      const parts = workspaceDir.value.replace(/\\/g, '/').split('/')
      return parts[parts.length - 1] || workspaceDir.value
    }
    return '项目文件'
  })

  const files = ref<FileEntry[]>([])
  const currentFilePath = ref<string | null>(null)
  const currentContent = ref('')
  const lastSavedContent = ref('')
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const fileIndex = ref<FileEntry[]>([])
  const isIndexing = ref(false)

  // --- 全文搜索状态 ---
  const searchResults = ref<SearchFileResult[]>([])
  const searchTotalMatches = ref(0)
  const searchScannedFiles = ref(0)
  const searchTruncated = ref(false)
  const isContentSearching = ref(false)
  /** 搜索已完成过至少一次（用于区分「没有匹配」与「还没搜」） */
  const hasSearched = ref(false)
  /** 编辑器需要定位到的行；seq 递增以支持重复定位同一行 */
  const revealTarget = ref<RevealTarget | null>(null)
  let revealSeq = 0
  /** 用于丢弃过期的搜索响应（用户快速输入时） */
  let searchToken = 0

  const isDirty = computed(() => currentContent.value !== lastSavedContent.value)

  // Auto-save: 30s timer after content changes
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
  const AUTO_SAVE_DELAY = 30_000 // 30 seconds

  function clearAutoSaveTimer() {
    if (autoSaveTimer !== null) {
      clearTimeout(autoSaveTimer)
      autoSaveTimer = null
    }
  }

  function scheduleAutoSave() {
    clearAutoSaveTimer()
    if (!isDirty.value) return
    autoSaveTimer = setTimeout(() => {
      saveCurrentFile()
    }, AUTO_SAVE_DELAY)
  }

  // When file becomes dirty, start the auto-save timer
  watch(isDirty, (dirty) => {
    if (dirty) {
      scheduleAutoSave()
    } else {
      clearAutoSaveTimer()
    }
  })

  // When switching files, cancel any pending auto-save
  watch(currentFilePath, () => {
    clearAutoSaveTimer()
  })

  onUnmounted(() => {
    clearAutoSaveTimer()
  })

  const demoFiles: FileEntry[] = [
    { name: '欢迎文档.adoc', path: '__demo__/欢迎文档.adoc', is_dir: false, children: null },
    { name: '学习笔记.adoc', path: '__demo__/学习笔记.adoc', is_dir: false, children: null },
  ]

  const demoContents: Record<string, string> = {
    '__demo__/欢迎文档.adoc': `== 欢迎使用 Asciidoc 编辑器

这是一个功能完整的 Asciidoc 编辑器，支持实时预览。

=== 功能特点

* 实时预览 - 编辑同时查看效果
* 多文件管理 - 轻松切换不同文档

=== 示例代码

[source,javascript]
----
function greeting(name) {
  return 'Hello, ' + name + '!'
}
----

[NOTE]
这是一条提示信息。

----
祝你写作愉快！
`,
    '__demo__/学习笔记.adoc': `== 学习笔记

[quote, 孔子]
====
学而不思则罔，思而不学则殆。
====

=== 学习计划

. 学习 Asciidoc 语法
. 掌握常用标记

[IMPORTANT]
请确保语法正确。
`,
  }

  function hasWorkspace(): boolean {
    if (isWebDAV.value && settings.value.webdav) return true
    if (isLocal.value && workspaceDir.value) return true
    return false
  }

  async function init() {
    try {
      const loadedSettings = await invoke<Settings>('load_settings')
      settings.value = loadedSettings

      if (hasWorkspace()) {
        await loadWorkspace()
        if (files.value.length > 0) {
          const firstFile = findFirstFile(files.value)
          if (firstFile) {
            await openFile(firstFile.path)
          }
        }
      } else {
        files.value = [...demoFiles]
        currentFilePath.value = demoFiles[0].path
        currentContent.value = demoContents[demoFiles[0].path] || ''
        lastSavedContent.value = currentContent.value
      }
    } catch (e) {
      error.value = `初始化失败: ${e}`
      files.value = [...demoFiles]
      currentFilePath.value = demoFiles[0].path
      currentContent.value = demoContents[demoFiles[0].path] || ''
      lastSavedContent.value = currentContent.value
    }
  }

  function findFirstFile(entries: FileEntry[]): FileEntry | null {
    for (const entry of entries) {
      if (!entry.is_dir) return entry
      if (entry.children && entry.children.length > 0) {
        const found = findFirstFile(entry.children)
        if (found) return found
      }
    }
    return null
  }

  async function pickAndSetDirectory() {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: '选择本地仓库目录',
      })

      if (!selected) return

      const dirPath = selected as string
      const newSettings: Settings = {
        workspace_dir: dirPath,
        backend_type: 'Local',
        webdav: null,
      }
      await invoke('save_settings', { settings: newSettings })
      settings.value = newSettings
      // 工作区已切换，旧的搜索结果不再适用
      clearSearchResults()
      await loadWorkspace()

      if (files.value.length > 0) {
        const firstFile = findFirstFile(files.value)
        if (firstFile) {
          await openFile(firstFile.path)
        }
      }
    } catch (e) {
      error.value = `打开目录失败: ${e}`
    }
  }

  async function connectWebDAV(config: WebDavConfig) {
    error.value = null
    isLoading.value = true

    try {
      const newSettings = await invoke<Settings>('connect_webdav', { config })
      settings.value = newSettings
      // 工作区已切换，旧的搜索结果不再适用
      clearSearchResults()
      await loadWorkspace()

      if (files.value.length > 0) {
        const firstFile = findFirstFile(files.value)
        if (firstFile) {
          await openFile(firstFile.path)
        }
      }
    } catch (e) {
      error.value = `连接 WebDAV 失败: ${e}`
      throw e
    } finally {
      isLoading.value = false
    }
  }

  async function loadWorkspace() {
    if (!hasWorkspace()) return

    isLoading.value = true
    error.value = null

    try {
      const path = isWebDAV.value ? '' : (workspaceDir.value || '')
      const newEntries = await invoke<FileEntry[]>('list_directory', { path })

      if (files.value.length > 0) {
        // Always preserve children cache for already expanded directories
        // This keeps the expansion state after refresh
        // (`children != null` counts as expanded even when the directory is empty)
        const mergedEntries = newEntries.map(newEntry => {
          const oldEntry = files.value.find(e => e.path === newEntry.path)
          if (oldEntry && oldEntry.is_dir && oldEntry.children != null) {
            return { ...newEntry, children: oldEntry.children }
          }
          return newEntry
        })
        files.value = mergedEntries
      } else {
        files.value = newEntries
      }
    } catch (e) {
      error.value = `加载文件列表失败: ${e}`
      files.value = []
    } finally {
      isLoading.value = false
    }

    // Build file index in the background (non-blocking)
    // so the file tree renders immediately
    if (hasWorkspace()) {
      buildFileIndex().then(() => {
        // After index is updated, refresh all expanded directories' children from cache
        // This ensures new files/dirs appear immediately in expanded parent directories
        refreshExpandedDirectories(files.value)
      }).catch(() => {})
    }
  }

  async function buildFileIndex() {
    if (!hasWorkspace()) {
      fileIndex.value = [...files.value]
      return
    }

    isIndexing.value = true
    try {
      const path = isWebDAV.value ? '' : (workspaceDir.value || '')
      const entries = await invoke<FileEntry[]>('list_all_files_recursive', { path })
      fileIndex.value = entries
      // Refresh any already-expanded directories from the new cache
      refreshExpandedDirectories(files.value)
    } catch (e) {
      error.value = `构建文件索引失败: ${e}`
      fileIndex.value = []
    } finally {
      isIndexing.value = false
    }
  }

  /**
   * Find direct children of a directory from the cached fileIndex.
   * Works for both local (absolute paths) and WebDAV (relative paths).
   */
  function findDirectChildren(dirPath: string): FileEntry[] {
    const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/$/, '')
    const normalizedDir = normalize(dirPath)
    const prefix = normalizedDir + '/'

    const children: FileEntry[] = []
    for (const entry of fileIndex.value) {
      const entryPath = normalize(entry.path)
      if (entryPath.startsWith(prefix)) {
        const rest = entryPath.slice(prefix.length)
        // Only direct children: no more slashes in the remaining path
        if (rest && !rest.includes('/')) {
          // Index entries are flat (children always null), so freshly built nodes
          // must start collapsed. Expansion state is tracked solely by
          // `children != null` — never initialize directories with `[]`,
          // otherwise the arrow shows "expanded" while nothing is rendered.
          children.push({ ...entry, children: null })
        }
      }
    }

    // Sort: directories first, then alphabetical
    children.sort((a, b) =>
      Number(b.is_dir) - Number(a.is_dir) ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    )

    return children
  }

  async function expandDirectory(entry: FileEntry) {
    if (!entry.is_dir) return

    if (entry.children != null) {
      entry.children = null
      return
    }

    // Try cache first — no network request needed
    if (fileIndex.value.length > 0) {
      entry.children = findDirectChildren(entry.path)
      return
    }

    // Fallback: fetch from network if cache is empty
    try {
      const children = await invoke<FileEntry[]>('list_directory', { path: entry.path })
      entry.children = children
    } catch (e) {
      error.value = `展开目录失败: ${e}`
    }
  }

  /**
   * Refresh all currently expanded directories in the file tree
   * using the latest fileIndex cache.
   */
  function refreshExpandedDirectories(entries: FileEntry[]) {
    for (const entry of entries) {
      if (!entry.is_dir || entry.children == null || fileIndex.value.length === 0) continue

      // 重建子节点前，先记住哪些子目录处于展开状态，刷新后需要还原
      const expandedChildPaths = new Set<string>()
      for (const child of entry.children) {
        if (child.is_dir && child.children != null) {
          expandedChildPaths.add(child.path.replace(/\\/g, '/'))
        }
      }

      // Update children from the latest cache
      entry.children = findDirectChildren(entry.path)

      // Restore the expansion state of nested directories
      for (const child of entry.children) {
        if (child.is_dir && expandedChildPaths.has(child.path.replace(/\\/g, '/'))) {
          child.children = findDirectChildren(child.path)
        }
      }

      // Recursively refresh any expanded subdirectories
      refreshExpandedDirectories(entry.children)
    }
  }

  async function openFile(path: string) {
    if (path.startsWith('__demo__/')) {
      currentFilePath.value = path
      currentContent.value = demoContents[path] || ''
      lastSavedContent.value = currentContent.value
      return
    }

    error.value = null

    try {
      const content = await invoke<string>('read_file', { path })
      currentFilePath.value = path
      currentContent.value = content
      lastSavedContent.value = content
    } catch (e) {
      error.value = `打开文件失败: ${e}`
    }
  }

  /**
   * 打开文件并（可选）把编辑器定位到指定行。
   * 定位请求通过 revealTarget 传递给编辑器组件，避免直接操作 DOM。
   */
  async function openFileAtLine(path: string, line?: number | null) {
    if (path !== currentFilePath.value) {
      await openFile(path)
    }
    if (line && line > 0) {
      revealSeq += 1
      revealTarget.value = { line, seq: revealSeq }
    }
  }

  /**
   * 在当前工作区中全文搜索文件内容。
   *
   * 结果按文件分组，每个文件带少量匹配行预览；快速连续输入时旧响应会被丢弃。
   */
  async function searchContent(query: string, caseSensitive = false) {
    const keyword = query.trim()
    const token = ++searchToken

    if (!keyword) {
      searchResults.value = []
      searchTotalMatches.value = 0
      searchScannedFiles.value = 0
      searchTruncated.value = false
      hasSearched.value = false
      isContentSearching.value = false
      return
    }

    if (!hasWorkspace()) {
      error.value = '请先打开文件夹或连接 WebDAV'
      return
    }

    isContentSearching.value = true
    error.value = null

    try {
      const path = isWebDAV.value ? '' : (workspaceDir.value || '')
      const result = await invoke<SearchResponse>('search_workspace', {
        path,
        query: keyword,
        caseSensitive,
      })

      // 已被更新的搜索取代，丢弃这次结果
      if (token !== searchToken) return

      searchResults.value = result.files
      searchTotalMatches.value = result.total_matches
      searchScannedFiles.value = result.scanned_files
      searchTruncated.value = result.truncated
      hasSearched.value = true
    } catch (e) {
      if (token !== searchToken) return
      error.value = `搜索失败: ${e}`
      searchResults.value = []
      searchTotalMatches.value = 0
      searchTruncated.value = false
      hasSearched.value = true
    } finally {
      if (token === searchToken) {
        isContentSearching.value = false
      }
    }
  }

  function clearSearchResults() {
    searchToken += 1
    searchResults.value = []
    searchTotalMatches.value = 0
    searchScannedFiles.value = 0
    searchTruncated.value = false
    hasSearched.value = false
    isContentSearching.value = false
  }

  async function saveCurrentFile() {
    if (!currentFilePath.value) return
    if (currentFilePath.value.startsWith('__demo__/')) {
      error.value = '请先打开本地文件夹或连接 WebDAV'
      return
    }

    error.value = null

    try {
      await invoke('write_file', {
        path: currentFilePath.value,
        content: currentContent.value,
      })
      lastSavedContent.value = currentContent.value
    } catch (e) {
      error.value = `保存文件失败: ${e}`
    }
  }

  async function createFile(parentPath: string, name: string) {
    if (!hasWorkspace()) {
      error.value = '请先打开文件夹或连接 WebDAV'
      return
    }

    error.value = null

    try {
      await invoke('create_file', { parentPath, name })
      await refreshFileTree()
    } catch (e) {
      error.value = `创建文件失败: ${e}`
    }
  }

  async function createDirectory(parentPath: string, name: string) {
    if (!hasWorkspace()) {
      error.value = '请先打开文件夹或连接 WebDAV'
      return
    }

    error.value = null

    try {
      await invoke('create_directory', { parentPath, name })
      await refreshFileTree()
    } catch (e) {
      error.value = `创建目录失败: ${e}`
    }
  }

  async function deleteFile(path: string) {
    error.value = null

    try {
      await invoke('delete_file', { path })
      await refreshFileTree()

      if (currentFilePath.value === path) {
        currentFilePath.value = null
        currentContent.value = ''
        lastSavedContent.value = ''
      }
    } catch (e) {
      error.value = `删除失败: ${e}`
    }
  }

  async function copyEntry(sourcePath: string, destPath: string) {
    error.value = null

    try {
      await invoke('copy_entry', { sourcePath, destPath })
      await refreshFileTree()
    } catch (e) {
      error.value = `复制失败: ${e}`
    }
  }

  async function renameEntry(path: string, newName: string) {
    error.value = null

    try {
      const result = await invoke<FileEntry>('rename_entry', { path, newName })
      await refreshFileTree()

      if (currentFilePath.value === path) {
        currentFilePath.value = result.path
      }
    } catch (e) {
      error.value = `重命名失败: ${e}`
    }
  }

  async function refreshFileTree() {
    await loadWorkspace()
  }

  function getParentPath(entryPath: string): string {
    const normalized = entryPath.replace(/\\/g, '/')
    const lastSlash = normalized.lastIndexOf('/')
    return lastSlash >= 0 ? normalized.substring(0, lastSlash) : workspaceDir.value || ''
  }

  function getFileName(path: string | null): string {
    if (!path) return '未命名'
    if (path.startsWith('__demo__/')) {
      return path.replace('__demo__/', '')
    }
    const parts = path.replace(/\\/g, '/').split('/')
    return parts[parts.length - 1] || '未命名'
  }

  function isDemoMode(): boolean {
    return currentFilePath.value !== null && currentFilePath.value.startsWith('__demo__/')
  }

  return {
    // State
    settings,
    workspaceDir,
    backendType,
    isWebDAV,
    isLocal,
    workspaceLabel,
    files,
    currentFilePath,
    currentContent,
    lastSavedContent,
    isDirty,
    isLoading,
    error,
    fileIndex,
    isIndexing,
    // 全文搜索
    searchResults,
    searchTotalMatches,
    searchScannedFiles,
    searchTruncated,
    isContentSearching,
    hasSearched,
    revealTarget,
    // Methods
    init,
    pickAndSetDirectory,
    connectWebDAV,
    loadWorkspace,
    buildFileIndex,
    expandDirectory,
    openFile,
    openFileAtLine,
    searchContent,
    clearSearchResults,
    saveCurrentFile,
    createFile,
    createDirectory,
    deleteFile,
    copyEntry,
    renameEntry,
    getFileName,
    getParentPath,
    isDemoMode,
    refreshFileTree,
    clearAutoSaveTimer,
    scheduleAutoSave,
  }
}
