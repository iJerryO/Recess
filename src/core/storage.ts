import type { VaultFile } from './types'

const KEY = 'pm.vault.v1'

/**
 * 存储适配层。
 * 第一版统一走 uni 的同步存储（H5 落 localStorage、小程序落 wx storage、
 * 桌面壳落 WebView 的 IndexedDB）。后期接云端只换这一层。
 */
export interface StorageAdapter {
  load(): VaultFile | null
  save(file: VaultFile): void
  clear(): void
  /** 当前占用字节数，用于界面显示 */
  bytes(): number
}

export const localAdapter: StorageAdapter = {
  load() {
    const raw = uni.getStorageSync(KEY)
    if (!raw) return null
    try {
      const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
      const obj = JSON.parse(text)
      if (!obj || obj.format !== 1) return null
      return obj as VaultFile
    } catch {
      return null
    }
  },
  save(file: VaultFile) {
    uni.setStorageSync(KEY, JSON.stringify(file))
  },
  clear() {
    uni.removeStorageSync(KEY)
  },
  bytes() {
    const raw = uni.getStorageSync(KEY)
    if (!raw) return 0
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
    return text.length
  },
}

export function hasVault(): boolean {
  return localAdapter.load() !== null
}
