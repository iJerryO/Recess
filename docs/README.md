# 暗格 / Recess

本地加密的个人密码库。一套 TypeScript 代码，编译到浏览器、Windows 桌面、微信小程序三个端。

**没有服务器，没有账号，不上传任何数据。** 主密码经 Argon2id 派生后只在内存里，库文件里连条目标题都是密文。

---

## 文档

| 文档 | 讲什么 | 什么时候看 |
|---|---|---|
| [00 从零到安装包](00-getting-started.md) | 空白机器完整链路：装什么不装什么、`npm ci`、环境变量清洁、一键脚本、交接清单 | 换电脑 / 重装系统 / 交接项目 / 第一次搭环境 |
| [01 启动 Electron](01-run-electron.md) | 三种启动方式、`ELECTRON_RUN_AS_NODE` 陷阱、为什么不用 `file://`、启动自检 | 想跑起来 / 窗口闪退 / 白屏 |
| [02 打包 EXE](02-build-exe.md) | 打包流程、配置逐条解释、三个坑（删除拦截 / EPERM / 无签名）、错误速查 | 想产出安装包 / 打包报错 |
| [03 开发文档](03-development.md) | 分层架构、加密设计、数据模型、API 速查、加功能的动线、多端差异 | 要改代码 |
| [04 使用说明](04-user-guide.md) | 创建库、恢复码、日常操作、备份迁移、忘记密码、安全须知、FAQ | 自己用 / 给别人用 |
| [05 P0 修复清单](05-p0-fix-list.md) | 四个 P0 问题的证据、改法与验收，含修复后的销毁密码库等补齐记录 | 准备动手改代码 / 想了解修过什么 |
| [06 变更说明](06-changelog.md) | 2026-11-26 这批改动的完整说明：问题、改法、行为变化、升级注意、验证结果 | 同步给团队 / 升级前评估影响 |
| [07 部署到 GitHub Pages](07-deploy-github-pages.md) | 建仓库、配 SSH、Actions 自动构建部署、`.nojekyll` 坑、报错速查 | 想用手机浏览器访问 / 部署上线 |

---

## 快速开始

首次在空白环境搭建（Node 版本、镜像、环境变量、一键脚本），先看 [00 从零到安装包](00-getting-started.md)。

```powershell
cd E:\Work\Uni\Recess

npm install          # 首次
npm run dev:h5       # 浏览器开发，localhost:5173
npm run desktop:run  # 桌面应用（先构建 H5 再启动）
npm run mp:build     # 微信小程序产物 → dist/build/mp-weixin
npm run desktop:dist # 打 Windows 安装包 → release/
```

发布到网页（手机浏览器可访问，推送到 GitHub 即自动构建部署），步骤见 [07 部署到 GitHub Pages](07-deploy-github-pages.md)。

生产产物位置：

- 网页：`dist/build/h5/`
- 小程序：`dist/build/mp-weixin/`（用微信开发者工具导入）
- 桌面：`release/Recess Setup 0.1.0.exe`（安装包）、`release/Recess 0.1.0.exe`（便携版）

---

## 技术栈

| 层 | 选型 |
|---|---|
| 框架 | uni-app 3 + Vue 3 + TypeScript |
| 构建 | Vite 5 |
| 加密 | `@noble/hashes`（Argon2id）+ `@noble/ciphers`（AES-256-GCM） |
| 桌面壳 | Electron 45 + electron-builder 26 |
| 存储 | `uni.setStorageSync`（三端统一） |

---

## 结构

```
electron/      主进程 + preload（窗口、静态服务、IPC）
src/core/      纯 TS 加密与数据层，不依赖 Vue
src/stores/    全局状态 + 自动锁定
src/pages/     四个页面：解锁 / 列表 / 条目 / 设置
docs/          本目录
```

`src/core/` 与界面完全解耦，这是刻意的：加密逻辑可以脱离 UI 单测，也能将来搬到 Node 脚本里批量处理。

---

## 安全模型一句话

```
主密码 ─Argon2id→ KEK ─AES-GCM 包裹→ DEK ─AES-GCM(每条独立 nonce, AAD=条目ID)→ 条目密文
```

改主密码只重新包裹 DEK（耗时恒定），条目本身不重加密。恢复码用独立盐包裹同一个 DEK，是主密码遗忘时的唯一出路。

**主密码 + 恢复码都丢失 = 数据永久消失。** 没有后门，这是特性不是缺陷。此时可以在解锁页销毁本机这份库重新开始，但已经解不开的数据找不回来。

---

## 当前限制

- 数据存在各端本地存储，四端不互通，靠导出/导入手动搬
- 清浏览器缓存会丢数据（桌面端存在 `%APPDATA%\Recess`，不受影响）
- 小程序不支持导入备份（微信无文件选择器）
- 无浏览器自动填充（1Password 的核心能力，需另做扩展）
- 无应用图标、无代码签名（前者 10 分钟可补，后者自用不必）

优先级建议见 [03 开发文档 · 路线图](03-development.md#十已知限制与路线图)。
