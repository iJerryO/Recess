/// <reference types="vite/client" />

declare module '*.vue' {
  import { DefineComponent } from 'vue'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/ban-types
  const component: DefineComponent<{}, {}, any>
  export default component
}

/**
 * 小程序 API。只在 `// #ifdef MP-WEIXIN` 块里用到。
 * 这里只声明实际用到的几个方法，不引入完整的小程序类型包 —— H5 和桌面端
 * 编译时根本不会走到这些分支，拉全量类型只会让编辑器里到处是"不存在的接口"。
 */
declare const wx: {
  env: { USER_DATA_PATH: string }
  getFileSystemManager(): {
    writeFileSync(filePath: string, data: string, encoding: string): void
  }
  shareFileMessage(opts: { filePath: string; fileName: string; fail?: () => void }): void
}
