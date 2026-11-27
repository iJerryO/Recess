/**
 * 云端同步：GitHub 私有仓库 + 整库覆盖 + sha 乐观锁。
 *
 * 为什么不用数据库：整个库只有一个 JSON，条目数几千也才几百 KB。
 * 服务端只需要"存一个文件 + 给一个版本号"，数据库在这个规模上是纯负担。
 *
 * 安全边界：
 * - 上传的始终是本地已经加密好的 VaultFile，服务端（GitHub）拿到的只有密文；
 * - 主密码、恢复码、KEK、DEK 一律不出本机，这里连碰都不碰；
 * - 令牌只存在本机存储，权限建议只给这一个私有仓库的 Contents 读写。
 *
 * 冲突策略：绝不强制覆盖。push 时带上上次见过的 sha，
 * 远端被别人改过 GitHub 会直接返回 409，我们把它转成 SyncConflictError，
 * 交给用户决定保留哪一边 —— 静默合并密码库的后果是"某条密码消失且你不知道"。
 */
import type { VaultFile } from './types'
import { b64d, b64e, fromUtf8, utf8 } from './codec'
import { localAdapter } from './storage'

const CFG_KEY = 'pm.sync.v1'
const API_ROOT = 'https://api.github.com'

export interface SyncConfig {
  owner: string
  repo: string
  /** 建议 fine-grained token，只授这一个仓库的 Contents: Read and write */
  token: string
  /** 仓库里的文件路径，默认 vault.json */
  path: string
  /** 上次成功同步时远端文件的 sha；空串表示远端还没有这个文件 */
  sha: string
  /** 上次成功同步时本地 file.updatedAt，用来判断"本地是否被改过" */
  syncedLocalAt: number
  /** 上传时撞到远端已变更，留待用户处理 */
  conflict: boolean
  lastSyncAt: number
}

export class SyncConflictError extends Error {
  constructor() {
    super('云端已被其他设备更新')
    this.name = 'ConflictError'
  }
}

export function loadSyncConfig(): SyncConfig | null {
  try {
    const raw = uni.getStorageSync(CFG_KEY)
    if (!raw) return null
    const obj = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw))
    if (!obj || !obj.owner || !obj.repo || !obj.token) return null
    return {
      owner: String(obj.owner),
      repo: String(obj.repo),
      token: String(obj.token),
      path: typeof obj.path === 'string' && obj.path ? obj.path : 'vault.json',
      sha: typeof obj.sha === 'string' ? obj.sha : '',
      syncedLocalAt: typeof obj.syncedLocalAt === 'number' ? obj.syncedLocalAt : 0,
      conflict: obj.conflict === true,
      lastSyncAt: typeof obj.lastSyncAt === 'number' ? obj.lastSyncAt : 0,
    }
  } catch {
    return null
  }
}

export function saveSyncConfig(cfg: SyncConfig) {
  uni.setStorageSync(CFG_KEY, JSON.stringify(cfg))
}

export function clearSyncConfig() {
  uni.removeStorageSync(CFG_KEY)
}

export function hasSync(): boolean {
  return loadSyncConfig() !== null
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

interface HttpResult {
  status: number
  data: any
}

function http(opts: {
  url: string
  method: 'GET' | 'PUT'
  header: Record<string, string>
  data?: string
}): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    uni.request({
      url: opts.url,
      method: opts.method,
      header: opts.header,
      data: opts.data,
      timeout: 20000,
      success: (res) => resolve({ status: res.statusCode, data: res.data }),
      fail: (err) => reject(new Error(err.errMsg || '网络请求失败')),
    })
  })
}

function headers(cfg: SyncConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${cfg.token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

function apiUrl(cfg: SyncConfig): string {
  return `${API_ROOT}/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path}`
}

function explain(status: number, fallback: string): string {
  if (status === 401) return '令牌无效或已过期，请重新生成'
  if (status === 403) return '令牌权限不足，或被 GitHub 限流，稍后再试'
  if (status === 404) return '仓库不存在，或令牌没有这个仓库的权限'
  if (status === 422) return '提交被拒绝：检查仓库是否为空、文件是否被分支保护'
  return `${fallback}（HTTP ${status}）`
}

export interface RemoteSnapshot {
  text: string
  sha: string
  file: VaultFile | null
}

/** 读远端。远端还没有这个文件时返回 null（不是错误）。 */
export async function fetchRemote(cfg: SyncConfig): Promise<RemoteSnapshot | null> {
  const res = await http({ url: apiUrl(cfg), method: 'GET', header: headers(cfg) })
  if (res.status === 404) return null
  if (res.status !== 200) throw new Error(explain(res.status, '读取云端失败'))

  const body = res.data as any
  let text = ''
  if (body && typeof body.content === 'string' && body.content) {
    text = fromUtf8(b64d(body.content))
  } else if (body && typeof body.download_url === 'string' && body.download_url) {
    // 文件超过 1MB 时 Contents API 不返回 content，只给 download_url
    throw new Error('云端文件过大，请改用导出备份的方式迁移')
  }

  let file: VaultFile | null = null
  try {
    const obj = JSON.parse(text)
    if (obj && obj.format === 1) file = obj as VaultFile
  } catch {
    file = null
  }
  return { text, sha: String(body.sha || ''), file }
}

/** 写远端。带上 sha 表示"我基于这个版本修改"；远端已变则抛 SyncConflictError。 */
export async function pushRemote(cfg: SyncConfig, text: string, sha = cfg.sha): Promise<string> {
  const payload: Record<string, string> = {
    message: `vault sync ${new Date().toISOString()}`,
    content: b64e(utf8(text)),
  }
  if (sha) payload.sha = sha

  const res = await http({
    url: apiUrl(cfg),
    method: 'PUT',
    header: headers(cfg),
    data: JSON.stringify(payload),
  })
  if (res.status === 409) throw new SyncConflictError()
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(explain(res.status, '上传失败'))
  }
  const body = res.data as any
  return String((body && body.content && body.content.sha) || '')
}

/* ------------------------------------------------------------------ */
/* 同步动作                                                            */
/* ------------------------------------------------------------------ */

export type SyncOutcome = 'pulled' | 'pushed' | 'noop' | 'conflict' | 'skipped'

/** 把本地推上去（不传 sha 的强制模式先读一次拿到当前 sha） */
async function forcePush(cfg: SyncConfig, text: string): Promise<string> {
  const remote = await fetchRemote(cfg)
  return pushRemote(cfg, text, remote ? remote.sha : '')
}

/**
 * 解锁页调用：把两边拉到一致，不会丢数据。
 * - 云端更新 → 覆盖本地（此时还没解锁，覆盖最安全）
 * - 本地更新 → 推上去
 * - 不同库 / 各自都改过 → 不动，留给设置页手动处理
 */
export async function pullIfNewer(): Promise<SyncOutcome> {
  const cfg = loadSyncConfig()
  if (!cfg) return 'skipped'

  const local = localAdapter.load()
  const remote = await fetchRemote(cfg)

  if (!remote || !remote.file) {
    if (!local) return 'skipped'
    const sha = await pushRemote(cfg, JSON.stringify(local), '')
    saveSyncConfig({ ...cfg, sha, syncedLocalAt: local.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pushed'
  }

  // 不是同一个库：绝不覆盖，宁可不同步
  if (local && local.vaultId !== remote.file.vaultId) {
    saveSyncConfig({ ...cfg, conflict: true })
    return 'conflict'
  }

  const remoteChanged = remote.sha !== cfg.sha
  if (!remoteChanged) return 'noop'

  if (!local) {
    localAdapter.save(remote.file)
    saveSyncConfig({ ...cfg, sha: remote.sha, syncedLocalAt: remote.file.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pulled'
  }

  if (remote.file.updatedAt > local.updatedAt) {
    localAdapter.save(remote.file)
    saveSyncConfig({ ...cfg, sha: remote.sha, syncedLocalAt: remote.file.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pulled'
  }

  // 本地不旧于云端：推上去，让两边收敛
  try {
    const sha = await pushRemote(cfg, JSON.stringify(local), remote.sha)
    saveSyncConfig({ ...cfg, sha, syncedLocalAt: local.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pushed'
  } catch (e) {
    if (e instanceof SyncConflictError) {
      saveSyncConfig({ ...cfg, conflict: true })
      return 'conflict'
    }
    throw e
  }
}

/** 每次落盘后静默上传。撞到冲突只打标记，不覆盖。 */
export async function pushQuiet(): Promise<{ ok: boolean; reason?: string }> {
  const cfg = loadSyncConfig()
  if (!cfg) return { ok: false, reason: '未配置同步' }
  const local = localAdapter.load()
  if (!local) return { ok: false, reason: '本地没有密码库' }
  try {
    const sha = await pushRemote(cfg, JSON.stringify(local))
    saveSyncConfig({ ...cfg, sha, syncedLocalAt: local.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return { ok: true }
  } catch (e: any) {
    if (e instanceof SyncConflictError) {
      saveSyncConfig({ ...cfg, conflict: true })
      return { ok: false, reason: '云端已被其他设备更新' }
    }
    return { ok: false, reason: e && e.message ? e.message : '上传失败' }
  }
}

/** 设置页手动同步：完整对齐一次，冲突时如实返回，不擅自决定。 */
export async function syncNow(): Promise<SyncOutcome> {
  const cfg = loadSyncConfig()
  if (!cfg) throw new Error('还没有配置同步')

  const local = localAdapter.load()
  const remote = await fetchRemote(cfg)

  if (!local && !remote) throw new Error('本地和云端都没有密码库')

  if (!remote || !remote.file) {
    if (!local) throw new Error('云端文件无法解析')
    const sha = await pushRemote(cfg, JSON.stringify(local), remote ? remote.sha : '')
    saveSyncConfig({ ...cfg, sha, syncedLocalAt: local.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pushed'
  }

  if (!local) {
    localAdapter.save(remote.file)
    saveSyncConfig({ ...cfg, sha: remote.sha, syncedLocalAt: remote.file.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pulled'
  }

  if (local.vaultId !== remote.file.vaultId) {
    throw new Error('云端与本地的密码库不是同一个，已停止同步')
  }

  const remoteChanged = remote.sha !== cfg.sha
  const localChanged = local.updatedAt !== cfg.syncedLocalAt

  if (!remoteChanged && !localChanged) {
    saveSyncConfig({ ...cfg, syncedLocalAt: local.updatedAt, lastSyncAt: Date.now() })
    return 'noop'
  }
  if (!remoteChanged) {
    const sha = await pushRemote(cfg, JSON.stringify(local), remote.sha)
    saveSyncConfig({ ...cfg, sha, syncedLocalAt: local.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pushed'
  }
  if (!localChanged) {
    localAdapter.save(remote.file)
    saveSyncConfig({ ...cfg, sha: remote.sha, syncedLocalAt: remote.file.updatedAt, conflict: false, lastSyncAt: Date.now() })
    return 'pulled'
  }

  saveSyncConfig({ ...cfg, conflict: true })
  return 'conflict'
}

/** 冲突时用户选择"保留云端" */
export async function pullForce(): Promise<void> {
  const cfg = loadSyncConfig()
  if (!cfg) throw new Error('还没有配置同步')
  const remote = await fetchRemote(cfg)
  if (!remote || !remote.file) throw new Error('云端没有可用的密码库')
  localAdapter.save(remote.file)
  saveSyncConfig({ ...cfg, sha: remote.sha, syncedLocalAt: remote.file.updatedAt, conflict: false, lastSyncAt: Date.now() })
}

/** 冲突时用户选择"用本地覆盖云端" */
export async function pushForce(): Promise<void> {
  const cfg = loadSyncConfig()
  if (!cfg) throw new Error('还没有配置同步')
  const local = localAdapter.load()
  if (!local) throw new Error('本地没有密码库')
  const sha = await forcePush(cfg, JSON.stringify(local))
  saveSyncConfig({ ...cfg, sha, syncedLocalAt: local.updatedAt, conflict: false, lastSyncAt: Date.now() })
}
