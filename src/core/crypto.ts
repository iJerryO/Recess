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
