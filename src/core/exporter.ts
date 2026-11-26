import type { VaultFile } from './types'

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
 */
export function downloadBackup(content: string, filename = backupFileName()) {
  // #ifdef H5
  // Electron 桌面壳：走原生保存对话框，用户能自己选位置
  const desktop = (window as any).recessDesktop
  if (desktop && typeof desktop.saveText === 'function') {
    desktop.saveText(filename, content).then((res: any) => {
      if (res && res.ok) {
        uni.showToast({ title: '备份已保存', icon: 'none' })
      } else if (res && res.canceled) {
        // 用户主动取消，不提示
      } else {
        uni.showToast({ title: '保存失败', icon: 'none' })
      }
    })
    return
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
    return
  } catch (e) {
    uni.showToast({ title: '导出失败', icon: 'none' })
    return
  }
  // #endif

  // #ifdef MP-WEIXIN
  try {
    const fs = wx.getFileSystemManager()
    const filePath = `${wx.env.USER_DATA_PATH}/${filename}`
    fs.writeFileSync(filePath, content, 'utf8')
    wx.shareFileMessage({
      filePath,
      fileName: filename,
      fail: () => {
        uni.showToast({ title: '已保存到小程序目录，可转发给自己', icon: 'none' })
      },
    })
  } catch (e) {
    uni.showToast({ title: '导出失败', icon: 'none' })
  }
  // #endif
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
  return obj as VaultFile
}
