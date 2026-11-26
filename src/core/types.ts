/** 条目类型：登录、安全笔记、银行卡、身份信息 */
export type ItemKind = 'login' | 'note' | 'card' | 'identity'

export interface VaultItem {
  id: string
  kind: ItemKind
  title: string
  /** login / identity 共用 */
  username?: string
  password?: string
  url?: string
  note?: string
  tags: string[]
  createdAt: number
  updatedAt: number
  rev: number
  favorite?: boolean

  /** 银行卡 */
  cardNumber?: string
  cardHolder?: string
  expiry?: string
  cvv?: string

  /** 身份信息 */
  fullName?: string
  idNumber?: string
  phone?: string
  email?: string
}

export const KIND_META: Record<ItemKind, { label: string; color: string; initial: string }> = {
  login: { label: '登录', color: '#2F6FEB', initial: 'L' },
  note: { label: '笔记', color: '#3E9E6F', initial: 'N' },
  card: { label: '银行卡', color: '#C07A2B', initial: 'C' },
  identity: { label: '身份', color: '#8B5CF6', initial: 'I' },
}

/** 落盘的条目：只有密文，没有明文 */
export interface EncItem {
  id: string
  nonce: string
  ct: string
  updatedAt: number
  rev: number
}

export interface KdfParams {
  algo: 'argon2id'
  salt: string
  /** 内存开销，单位 KiB。65536 = 64MB */
  m: number
  /** 迭代次数 */
  t: number
  /** 并行度 */
  p: number
}

export interface WrappedKey {
  nonce: string
  ct: string
}

/** 整个库就是一个 JSON，可整体导出/备份/同步 */
export interface VaultFile {
  format: 1
  vaultId: string
  createdAt: number
  updatedAt: number
  kdf: KdfParams
  wrappedKey: WrappedKey
  /** 恢复码包裹的 DEK，主密码遗忘时的唯一出路 */
  recoveryKey?: WrappedKey
  /** 恢复码使用独立 KDF 参数，避免与主密码共享盐 */
  recoveryKdf?: KdfParams
  items: EncItem[]
}
