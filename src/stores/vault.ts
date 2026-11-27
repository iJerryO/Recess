import { reactive } from 'vue'
import type { Vault } from '@/core/vault'
import { localAdapter } from '@/core/storage'
import { hasSync, pushQuiet } from '@/core/sync'
import type { VaultItem } from '@/core/types'

/** 不在 reactive 里放 Vault 实例：Vue 的深层代理会污染 class 内部状态 */
let instance: Vault | null = null

export const store = reactive({
  items: [] as VaultItem[],
  keyword: '',
  locked: true,
  /** 无操作多久自动锁定，默认 5 分钟 */
  autoLockMs: 5 * 60 * 1000,
  lastActive: Date.now(),
})

let timer: ReturnType<typeof setInterval> | null = null

export function getVault(): Vault | null {
  return instance
}

export function setVault(v: Vault) {
  instance = v
  store.locked = false
  store.lastActive = Date.now()
  refresh()
}

export function refresh() {
  store.items = instance ? instance.items : []
}

let pushTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 保存后延迟上传。
 *
 * 不做即时上传：编辑条目时输入框每改一个字都可能触发一次保存，
 * 逐次 PUT 会打出几十个提交，GitHub 的 contents API 也扛不住。
 * 1.5 秒内没有新改动才真正推一次。
 */
function scheduleAutoPush() {
  if (!hasSync()) return
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    pushTimer = null
    pushQuiet().catch(() => {
      // 上传失败不影响本地：条目已经在磁盘上，下次保存或手动同步会重试
    })
  }, 1500)
}

/**
 * 落盘。返回是否成功 —— 存储配额满、写入被拒时 setStorageSync 会抛异常，
 * 这里吃掉异常交给调用方提示，避免"界面说已保存、磁盘上其实没有"。
 */
export function persist(): boolean {
  if (!instance) return false
  try {
    localAdapter.save(instance.file)
    scheduleAutoPush()
    return true
  } catch (e) {
    console.error('[vault] 写入本地存储失败', e)
    return false
  }
}

export function touch() {
  store.lastActive = Date.now()
}

export function lock() {
  if (instance) {
    instance.lock()
    instance = null
  }
  store.items = []
  store.locked = true
  store.keyword = ''
}

function isExpired() {
  return Date.now() - store.lastActive > store.autoLockMs
}

/** 锁定并回到解锁页。轮询和前后台检查共用同一套动作 */
function lockAndGo() {
  lock()
  uni.reLaunch({ url: '/pages/unlock/unlock' })
}

export function startAutoLock() {
  if (timer) return
  timer = setInterval(() => {
    if (!instance) return
    if (isExpired()) lockAndGo()
  }, 15000)
}

/**
 * 回到前台时调用。
 *
 * 不能像以前那样无条件 touch()：切到后台 8 小时再回来，lastActive 被刷成"现在"，
 * 计时从零开始 —— 自动锁定对"离开座位"这个最该防的场景完全失效。
 *
 * 它同时兜住另一件事：H5 后台标签页的 setInterval 会被浏览器节流到分钟级，
 * 单靠轮询会晚锁；回到前台立刻判断一次更准。
 */
export function resumeCheck() {
  if (!instance) return
  if (isExpired()) lockAndGo()
}

/**
 * 销毁本机密码库。
 *
 * 顺序不能反：先清磁盘 + 回读确认为空，再清内存。
 * 如果先 lock() 再 clear，一旦 clear 没真生效，界面显示"已销毁"、内存也空了，
 * 但磁盘上的库还在 —— 下次启动它又冒出来，用户会以为见了鬼。
 *
 * 只是删本机这份副本，导出过的备份文件不受影响。
 */
export function destroyVault(): { ok: boolean; reason?: string } {
  try {
    localAdapter.clear()
  } catch (e) {
    console.error('[vault] 清除本地存储失败', e)
    return { ok: false, reason: '本机存储未能清除，请重试' }
  }
  // removeStorageSync 不保证真的删掉了（被打断、key 不对都会静默失败），回读一次才算数
  if (localAdapter.load() !== null) {
    return { ok: false, reason: '本机存储未能清除，请重试' }
  }
  lock()
  return { ok: true }
}

const SETTINGS_KEY = 'pm.settings.v1'

export function loadSettings() {
  try {
    const raw = uni.getStorageSync(SETTINGS_KEY)
    if (!raw) return
    const obj = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw))
    if (typeof obj.autoLockMs === 'number' && obj.autoLockMs >= 30000) {
      store.autoLockMs = obj.autoLockMs
    }
  } catch (e) {
    // 配置损坏时用默认值
  }
}

export function saveSettings() {
  uni.setStorageSync(SETTINGS_KEY, JSON.stringify({ autoLockMs: store.autoLockMs }))
}
