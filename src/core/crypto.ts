/**
 * 加密核心。全端共用，保证同一个密文在任何平台解出同一份字节。
 *
 * 密钥体系（双层）：
 *   password --Argon2id--> KEK --AES-GCM 包裹--> DEK
 *   DEK --AES-GCM(每条独立 nonce + AAD=条目ID)--> 条目密文
 *
 * 改主密码只需重新包裹 DEK，不需要重加密整个库。
 */
import { argon2id } from '@noble/hashes/argon2'
import { gcm } from '@noble/ciphers/aes'
import { b64d, b64e, fromUtf8, randomBytes, utf8 } from './codec'
import type { EncItem, KdfParams, VaultItem, WrappedKey } from './types'

/** 桌面 / 移动原生：64MB 内存，3 轮，4 并行 */
export const KDF_STRONG = { m: 65536, t: 3, p: 4 }
/** 小程序 / 低端机：内存受限时必须降级，否则会 OOM 或卡死 */
export const KDF_LIGHT = { m: 19456, t: 2, p: 1 }

const AAD_KEY = utf8('vault-key-v1')

/**
 * 允许的 Argon2id 参数范围。
 *
 * 这不是在限制用户，是在**分配内存之前**拦掉"文件里写着 m=4194304"这种情况。
 * 备份文件是普通 JSON，谁都能编辑；而 `deriveKek` 会照着 m 去申请内存，
 * 一个 4GB 的申请在浏览器里就是整页崩溃 —— 崩了还看不到任何提示，
 * 用户只会以为"密码库被这个文件搞坏了"。
 *
 * 上限取本项目最大档（64MB）的两倍，留出升级余地；下限 1MB 是为了不误伤
 * 将来可能出现的更轻配置。落到范围外的，只能是损坏或伪造。
 */
const KDF_LIMITS = {
  /** 单位 KiB：1MB ~ 128MB */
  m: { min: 1024, max: 131072 },
  t: { min: 1, max: 10 },
  p: { min: 1, max: 8 },
} as const

/**
 * 校验 KDF 参数。任何来自外部的库文件（导入的备份、被改过的本地存储）
 * 在拿去派生密钥之前都必须过这一关。
 */
export function assertKdf(kdf: KdfParams, label = 'KDF 参数'): void {
  if (!kdf || typeof kdf !== 'object') throw new Error(`${label}缺失，文件可能已损坏`)

  if (kdf.algo !== 'argon2id') {
    throw new Error(`${label}使用了不支持的算法：${String((kdf as any).algo)}`)
  }

  for (const key of ['m', 't', 'p'] as const) {
    const v = (kdf as any)[key]
    const lim = KDF_LIMITS[key]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < lim.min || v > lim.max) {
      throw new Error(
        `${label}异常（${key}=${String(v)}，允许 ${lim.min}–${lim.max}），文件可能已损坏`
      )
    }
  }

  let saltLen = 0
  try {
    saltLen = b64d(kdf.salt).length
  } catch {
    throw new Error(`${label}的盐值无法解码，文件可能已损坏`)
  }
  if (saltLen < 8 || saltLen > 32) {
    throw new Error(`${label}的盐值长度异常（${saltLen} 字节），文件可能已损坏`)
  }
}

export function newKdfParams(profile = KDF_STRONG): KdfParams {
  return {
    algo: 'argon2id',
    salt: b64e(randomBytes(16)),
    ...profile,
  }
}

/** 主密码派生 KEK。同步阻塞，64MB 档在手机上约 0.5~1.5 秒 */
export function deriveKek(password: string, kdf: KdfParams): Uint8Array {
  return argon2id(utf8(password), b64d(kdf.salt), {
    t: kdf.t,
    m: kdf.m,
    p: kdf.p,
    dkLen: 32,
  })
}

export function newDek(): Uint8Array {
  return randomBytes(32)
}

export function wrapDek(kek: Uint8Array, dek: Uint8Array): WrappedKey {
  const nonce = randomBytes(12)
  const ct = gcm(kek, nonce, AAD_KEY).encrypt(dek)
  return { nonce: b64e(nonce), ct: b64e(ct) }
}

/** 解包失败 = 主密码错误（GCM 认证标签校验不过） */
export function unwrapDek(kek: Uint8Array, wrapped: WrappedKey): Uint8Array {
  return gcm(kek, b64d(wrapped.nonce), AAD_KEY).decrypt(b64d(wrapped.ct))
}

export function seal(item: VaultItem, dek: Uint8Array): EncItem {
  const nonce = randomBytes(12)
  const plain = utf8(JSON.stringify(item))
  const ct = gcm(dek, nonce, utf8(item.id)).encrypt(plain)
  return {
    id: item.id,
    nonce: b64e(nonce),
    ct: b64e(ct),
    updatedAt: item.updatedAt,
    rev: item.rev,
  }
}

export function unseal(enc: EncItem, dek: Uint8Array): VaultItem {
  const plain = gcm(dek, b64d(enc.nonce), utf8(enc.id)).decrypt(b64d(enc.ct))
  return JSON.parse(fromUtf8(plain)) as VaultItem
}

/** 明文擦除。JS 里能做的只有这一步，string 无法可靠清除 */
export function wipe(buf?: Uint8Array) {
  if (buf) buf.fill(0)
}
