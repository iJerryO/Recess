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
