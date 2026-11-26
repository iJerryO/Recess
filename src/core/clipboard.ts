/**
 * 复制敏感内容到剪贴板，并定时清空。
 * 注意：小程序无法真正"清除"系统剪贴板，只能覆盖为一个空格，
 * 桌面壳里可以接入原生剪贴板 API 做得更彻底。
 */
export function copySecret(text: string, clearAfterMs = 25000) {
  uni.setClipboardData({
    data: text,
    showToast: false,
    success: () => {
      uni.showToast({
        title: clearAfterMs > 0 ? `已复制，${Math.round(clearAfterMs / 1000)} 秒后清除` : '已复制',
        icon: 'none',
      })
      if (clearAfterMs > 0) {
        setTimeout(() => {
          try {
            uni.setClipboardData({ data: ' ', showToast: false })
          } catch (e) {
            // 忽略：部分平台不允许后台覆盖剪贴板
          }
        }, clearAfterMs)
      }
    },
    fail: () => {
      uni.showToast({ title: '复制失败', icon: 'none' })
    },
  })
}
