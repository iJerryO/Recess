import {
  assertKdf,
  deriveKek,
  newDek,
  newKdfParams,
  seal,
  unseal,
  unwrapDek,
  wipe,
  wrapDek,
  KDF_STRONG,
} from './crypto'
import { utf8, uuid, randomBytes, b64e, b64d } from './codec'
import type { KdfParams, VaultFile, VaultItem } from './types'

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function formatRecoveryCode(raw: string): string {
  return raw.match(/.{1,4}/g)!.join('-')
}

export function normalizeRecoveryCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

export class Vault {
  file: VaultFile
  private dek: Uint8Array | null
  private cache = new Map<string, VaultItem>()

  private constructor(file: VaultFile, dek: Uint8Array) {
    this.file = file
    this.dek = dek
    this.decryptAll()
  }

  private get key(): Uint8Array {
    if (!this.dek) throw new Error('库已锁定')
    return this.dek
  }

  private decryptAll() {
    this.cache.clear()
    for (const enc of this.file.items) {
      try {
        this.cache.set(enc.id, unseal(enc, this.key))
      } catch {
        // 单条损坏不应让整个库打不开
      }
    }
  }

  static create(password: string, profile = KDF_STRONG): { vault: Vault; recoveryCode: string } {
    const kdf = newKdfParams(profile)
    const dek = newDek()
    const kek = deriveKek(password, kdf)

    const code = Array.from(randomBytes(24), (b) => RECOVERY_ALPHABET[b % 32]).join('')
    const recKdf = newKdfParams(profile)
    const recKek = deriveKek(code, recKdf)

    const now = Date.now()
    const file: VaultFile = {
      format: 1,
      vaultId: uuid(),
      createdAt: now,
      updatedAt: now,
      kdf,
      wrappedKey: wrapDek(kek, dek),
      recoveryKey: wrapDek(recKek, dek),
      recoveryKdf: recKdf,
      items: [],
    }

    wipe(kek)
    wipe(recKek)

    return { vault: new Vault(file, dek), recoveryCode: code }
  }

  static open(file: VaultFile, password: string): Vault {
    // 放在 try 之外：参数异常的报错必须原样抛给用户，
    // 不能被下面的 catch 改写成"主密码不正确"——那会让人一直重试密码
    assertKdf(file.kdf)
    const kek = deriveKek(password, file.kdf)
    try {
      const dek = unwrapDek(kek, file.wrappedKey)
      return new Vault(file, dek)
    } catch {
      throw new Error('主密码不正确')
    } finally {
      wipe(kek)
    }
  }

  /**
   * 只校验密码对不对，不构造 Vault 实例。
   *
   * 以前用 `Vault.open(file, pwd)` 来做校验，那个临时实例带着 DEK 和全量明文缓存，
   * 谁都不会去 lock 它，只能等 GC —— 明明只是问一句"密码对不对"。
   */
  static verifyPassword(file: VaultFile, password: string): boolean {
    assertKdf(file.kdf)
    const kek = deriveKek(password, file.kdf)
    try {
      const dek = unwrapDek(kek, file.wrappedKey)
      wipe(dek)
      return true
    } catch {
      return false
    } finally {
      wipe(kek)
    }
  }

  static openWithRecovery(file: VaultFile, code: string): Vault {
    if (!file.recoveryKey) throw new Error('这个库没有设置恢复码')
    const recKdf: KdfParams = file.recoveryKdf || file.kdf
    assertKdf(recKdf, '恢复码 KDF 参数')
    const kek = deriveKek(normalizeRecoveryCode(code), recKdf)
    try {
      const dek = unwrapDek(kek, file.recoveryKey)
      return new Vault(file, dek)
    } catch {
      throw new Error('恢复码不正确')
    } finally {
      wipe(kek)
    }
  }

  get items(): VaultItem[] {
    return [...this.cache.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  find(id: string): VaultItem | undefined {
    return this.cache.get(id)
  }

  search(keyword: string): VaultItem[] {
    const k = keyword.trim().toLowerCase()
    if (!k) return this.items
    return this.items.filter(
      (it) =>
        it.title.toLowerCase().includes(k) ||
        (it.username || '').toLowerCase().includes(k) ||
        (it.url || '').toLowerCase().includes(k) ||
        it.tags.some((t) => t.toLowerCase().includes(k))
    )
  }

  /** 新增或更新。传 id 且存在则更新，否则视为新增 */
  upsert(patch: Partial<VaultItem> & { id?: string }): VaultItem {
    const now = Date.now()
    const existing = patch.id ? this.cache.get(patch.id) : undefined

    const item: VaultItem = existing
      ? { ...existing, ...patch, id: existing.id, updatedAt: now, rev: existing.rev + 1 }
      : {
          // 先铺开 patch，保证银行卡号、证件号等扩展字段不会丢
          ...patch,
          id: patch.id || uuid(),
          kind: patch.kind || 'login',
          title: patch.title?.trim() || '未命名',
          username: patch.username || '',
          password: patch.password || '',
          url: patch.url || '',
          note: patch.note || '',
          tags: patch.tags || [],
          createdAt: now,
          updatedAt: now,
          rev: 1,
        }

    this.cache.set(item.id, item)
    const enc = seal(item, this.key)
    const idx = this.file.items.findIndex((x) => x.id === item.id)
    if (idx >= 0) this.file.items[idx] = enc
    else this.file.items.push(enc)

    this.file.updatedAt = now
    return item
  }

  remove(id: string) {
    this.cache.delete(id)
    this.file.items = this.file.items.filter((x) => x.id !== id)
    this.file.updatedAt = Date.now()
  }

  changePassword(newPassword: string) {
    const kdf = newKdfParams({
      m: this.file.kdf.m,
      t: this.file.kdf.t,
      p: this.file.kdf.p,
    })
    const kek = deriveKek(newPassword, kdf)
    try {
      this.file.kdf = kdf
      this.file.wrappedKey = wrapDek(kek, this.key)
      this.file.updatedAt = Date.now()
    } finally {
      wipe(kek)
    }
  }

  /** 导出为可备份的 JSON 文本（仍是密文） */
  exportJson(): string {
    return JSON.stringify(this.file, null, 2)
  }

  lock() {
    wipe(this.dek || undefined)
    this.dek = null
    this.cache.clear()
  }
}

export { KDF_STRONG }
