import { reactive } from 'vue'
import { Vault } from '@/core/vault'
import { localAdapter } from '@/core/storage'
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

export function persist() {
  if (instance) localAdapter.save(instance.file)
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

export function startAutoLock() {
  if (timer) return
  timer = setInterval(() => {
    if (!instance) return
    if (Date.now() - store.lastActive > store.autoLockMs) {
      lock()
      uni.reLaunch({ url: '/pages/unlock/unlock' })
    }
  }, 15000)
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
