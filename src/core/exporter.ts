import type { VaultFile } from './types'
import { assertKdf } from './crypto'
import { b64d } from './codec'

export function backupFileName(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `recess-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
    d.getMinutes()
  )}.json`
}

/**
 * 把加密库落成本地文件。
 * H5 / Electron 走 Blob 下载；小程序走文件系统 + 转发给微信好友或自己。
 *
 * 返回是否真的导出成功：桌面壳有原生保存对话框，用户点取消时不该被记成"已备份"，
 * 否则首页那条"还没备份过"的提醒会被误清掉。
 */
export function downloadBackup(
  content: string,
  filename = backupFileName()
): Promise<boolean> {
  // #ifdef H5
  // Electron 桌面壳：走原生保存对话框，用户能自己选位置
  const desktop = (window as any).recessDesktop
  if (desktop && typeof desktop.saveText === 'function') {
    return desktop.saveText(filename, content).then((res: any) => {
      if (res && res.ok) {
        uni.showToast({ title: '备份已保存', icon: 'none' })
        return true
      }
      if (res && res.canceled) return false
      uni.showToast({ title: '保存失败', icon: 'none' })
      return false
    })
  }

  try {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    return Promise.resolve(true)
  } catch (e) {
    uni.showToast({ title: '导出失败', icon: 'none' })
    return Promise.resolve(false)
  }
  // #endif

  // #ifdef MP-WEIXIN
  return new Promise((resolve) => {
    try {
      const fs = wx.getFileSystemManager()
      const filePath = `${wx.env.USER_DATA_PATH}/${filename}`
      fs.writeFileSync(filePath, content, 'utf8')
      // 类型声明里只暴露了 fail，运行时有 success；用 any 传，避免误以为回调不生效
      const opts: any = {
        filePath,
        fileName: filename,
        success: () => resolve(true),
        fail: () => {
          uni.showToast({ title: '已保存到小程序目录，可转发给自己', icon: 'none' })
          resolve(false)
        },
      }
      wx.shareFileMessage(opts)
    } catch (e) {
      uni.showToast({ title: '导出失败', icon: 'none' })
      resolve(false)
    }
  })
  // #endif

  return Promise.resolve(false)
}

/** 仅 H5 / Electron 可用，小程序没有文件选择器 */
export function pickBackupFile(): Promise<string | null> {
  // #ifdef H5
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.style.display = 'none'
    document.body.appendChild(input)
    input.onchange = () => {
      const file = input.files && input.files[0]
      document.body.removeChild(input)
      if (!file) return resolve(null)
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => resolve(null)
      reader.readAsText(file)
    }
    input.click()
  })
  // #endif

  // #ifndef H5
  return Promise.resolve(null)
  // #endif
}

/** 包裹后的 DEK 固定是 12 字节 nonce + 48 字节密文（32 字节密钥 + 16 字节 GCM tag） */
function isWrappedKey(w: any): boolean {
  if (!w || typeof w !== 'object') return false
  try {
    return b64d(w.nonce).length === 12 && b64d(w.ct).length === 48
  } catch {
    return false
  }
}

export function parseBackup(text: string): VaultFile {
  let obj: any
  try {
    obj = JSON.parse(text)
  } catch {
    throw new Error('文件内容不是合法 JSON')
  }
  if (!obj || obj.format !== 1 || !obj.kdf || !obj.wrappedKey || !Array.isArray(obj.items)) {
    throw new Error('这不是有效的密码库备份文件')
  }

  // 这几个数字直接决定解密时要申请多少内存。备份文件是普通 JSON，谁都能改；
  // 放行一个 m=4194304 进去，用户点"解锁"的那一刻整个应用就没了。
  assertKdf(obj.kdf)
  if (obj.recoveryKdf) assertKdf(obj.recoveryKdf, '恢复码 KDF 参数')

  if (!isWrappedKey(obj.wrappedKey)) {
    throw new Error('备份里的密钥数据损坏（长度不对），无法导入')
  }
  if (obj.recoveryKey && !isWrappedKey(obj.recoveryKey)) {
    throw new Error('备份里的恢复码密钥损坏，无法导入')
  }

  return obj as VaultFile
}
