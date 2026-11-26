import { randomBytes } from './codec'

export interface GenOptions {
  length: number
  upper: boolean
  lower: boolean
  digits: boolean
  symbols: boolean
  /** 排除 0O1lI 这类易混字符，抄写时不容易错 */
  avoidAmbiguous: boolean
}

export const DEFAULT_GEN: GenOptions = {
  length: 20,
  upper: true,
  lower: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: true,
}

const SETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/',
}

const AMBIGUOUS = /[0O1lI|`'"{}[\]()\/\\]/g

export function generatePassword(opt: Partial<GenOptions> = {}): string {
  const o = { ...DEFAULT_GEN, ...opt }
  let pools: string[] = []
  if (o.upper) pools.push(SETS.upper)
  if (o.lower) pools.push(SETS.lower)
  if (o.digits) pools.push(SETS.digits)
  if (o.symbols) pools.push(SETS.symbols)
  if (!pools.length) pools = [SETS.lower]

  if (o.avoidAmbiguous) pools = pools.map((p) => p.replace(AMBIGUOUS, '')).filter(Boolean)
  if (!pools.length) pools = [SETS.lower]

  const all = pools.join('')
  const chars: string[] = []

  // 先每类各取一个，保证字符多样性
  for (const p of pools) chars.push(p[randomBytes(1)[0] % p.length])

  while (chars.length < o.length) chars.push(all[randomBytes(1)[0] % all.length])

  // Fisher-Yates 洗牌，避免前几位固定来自同一字符集
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBytes(1)[0] % (i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('').slice(0, o.length)
}

export interface Strength {
  score: 0 | 1 | 2 | 3 | 4
  label: string
  color: string
  bits: number
}

export function scorePassword(pwd: string): Strength {
  if (!pwd) return { score: 0, label: '待输入', color: '#C9D0DA', bits: 0 }

  let pool = 0
  if (/[a-z]/.test(pwd)) pool += 26
  if (/[A-Z]/.test(pwd)) pool += 26
  if (/[0-9]/.test(pwd)) pool += 10
  if (/[^A-Za-z0-9]/.test(pwd)) pool += 33

  let bits = pwd.length * Math.log2(pool || 1)

  // 重复与顺序序列惩罚
  const unique = new Set(pwd).size
  bits *= 0.4 + 0.6 * (unique / pwd.length)
  if (/^(.)\1+$/.test(pwd)) bits = 0
  if (/(012|123|234|345|456|567|678|789|abc|qwe|asd|zxc)/i.test(pwd)) bits *= 0.7

  let score: Strength['score'] = 0
  if (bits >= 100) score = 4
  else if (bits >= 70) score = 3
  else if (bits >= 45) score = 2
  else if (bits >= 25) score = 1

  const labels = ['很弱', '弱', '一般', '强', '很强']
  const colors = ['#D64545', '#E08B3E', '#D9B300', '#3E9E6F', '#2F6FEB']

  return { score, label: labels[score], color: colors[score], bits: Math.round(bits) }
}
