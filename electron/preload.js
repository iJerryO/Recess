const { contextBridge, ipcRenderer } = require('electron')

/**
 * 只暴露一个能力：把文本存到用户指定的位置。
 * 不暴露 fs / path / ipc 原始对象，渲染进程拿不到任何系统权限。
 */
contextBridge.exposeInMainWorld('recessDesktop', {
  isDesktop: true,
  platform: process.platform,
  saveText: (filename, content) => ipcRenderer.invoke('save-text', filename, content),
})
