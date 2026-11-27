/**
 * 备份状态记录。
 *
 * 存在的理由：这个应用的数据只在本机浏览器里（H5 就是 localStorage），
 * 换设备、清缓存、iOS 长期不访问被系统回收，都会让库直接消失。
 * 对"自己用"的人来说，丢了还能重建；对家人朋友来说，丢了就是"这软件把我密码弄没了"。
 *
 * 所以这里不做任何加密相关的事，只回答一个问题：**上一次导出备份是什么时候？**
 * 首页据此挂提醒，设置页据此显示"上次备份 X 天前"。
 */
const KEY = 'pm.backup.v1'

/** 超过这么多天没导出就提醒。太短会烦，太长对低频用户等于从不提醒 */
export const REMIND_DAYS = 30

export interface BackupRecord {
  /** 上次导出时间戳，0 表示从未导出 */
  lastExportAt: number
  /** 累计导出次数，用于判断"是不是刚建完库就走了" */
  count: number
}

export function loadBackupRecord(): BackupRecord {
  try {
    const raw = uni.getStorageSync(KEY)
    if (!raw) return { lastExportAt: 0, count: 0 }
    const obj = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw))
    return {
      lastExportAt: typeof obj.lastExportAt === 'number' ? obj.lastExportAt : 0,
      count: typeof obj.count === 'number' ? obj.count : 0,
    }
  } catch {
    return { lastExportAt: 0, count: 0 }
  }
}

/** 导出成功后调用。写失败不影响主流程 —— 提醒少一次，好过导出报错 */
export function markExported(): void {
  const rec = loadBackupRecord()
  try {
    uni.setStorageSync(
      KEY,
      JSON.stringify({ lastExportAt: Date.now(), count: rec.count + 1 })
    )
  } catch {
    /* 存储写不进去时静默：导出本身已经成功了 */
  }
}

/** 距上次导出的天数；从未导出返回 -1 */
export function daysSinceExport(): number {
  const t = loadBackupRecord().lastExportAt
  if (!t) return -1
  return Math.floor((Date.now() - t) / 86400000)
}

/**
 * 首页提醒文案。空字符串表示不用提醒。
 * 空库不提醒 —— 一条都没有的时候弹"记得备份"只会让人莫名其妙。
 */
export function backupNotice(itemCount: number): string {
  if (itemCount <= 0) return ''
  const d = daysSinceExport()
  if (d < 0) return '还没有备份过，换手机或清缓存会全部丢失'
  if (d >= REMIND_DAYS) return `上次备份是 ${d} 天前，建议再导出一份`
  return ''
}

/** 设置页的"上次备份"文案 */
export function lastExportText(): string {
  const d = daysSinceExport()
  if (d < 0) return '从未导出'
  if (d === 0) return '今天'
  if (d === 1) return '昨天'
  return `${d} 天前`
}
