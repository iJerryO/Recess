# 启动 Electron 桌面端

本文说明**在本机如何把「暗格」以桌面应用方式跑起来**。三种方式按用途区分，日常使用只需第一种。

---

## TL;DR

| 场景 | 命令 | 说明 |
|---|---|---|
| 日常启动（已构建过） | `npx electron .` | 直接加载 `dist/build/h5` 产物 |
| 改完代码启动 | `npm run desktop:run` | 先构建 H5，再启动，约 15 秒 |
| 边改边看（热更新） | 两个终端：`npm run dev:h5` + `npx electron . --dev` | 界面改动秒级生效 |

前提：依赖已安装（`node_modules` 存在）。若没有，先在项目根执行 `npm ci`；空白环境的完整搭建顺序见 [00 从零到安装包](00-getting-started.md)。

---

## 方式一：生产模式（日常使用）

这是最接近最终用户体验的启动方式：加载的是构建产物，没有开发工具窗口。

```powershell
cd E:\Work\Uni\Recess
npm run desktop:run
```

这个脚本等价于两步：

```powershell
npm run app:build      # uni build → dist/build/h5
npx electron .         # 主进程起本地静态服务，窗口加载页面
```

**什么时候必须用这个方式**：想确认"打包后的样子"。因为开发模式走 Vite 的开发服务器，和生产产物在资源路径、压缩、按需加载上有差异。

> 若 `dist/build/h5` 已存在且源码没改，可跳过 `app:build` 直接 `npx electron .`，启动只需 2~3 秒。

---

## 方式二：开发模式（改代码热更新）

开发模式把窗口指向 `http://localhost:5173`，由 uni-app 的 Vite 服务提供页面，改 `.vue` 文件保存即刷新。

**终端 A —— 常驻，不要关：**

```powershell
cd E:\Work\Uni\Recess
npm run dev:h5
```

看到 `Local: http://localhost:5173/` 才算就绪。

**终端 B —— 启动桌面窗口：**

```powershell
cd E:\Work\Uni\Recess
npx electron . --dev
```

启动后会自动弹出独立的 DevTools 窗口，可直接看控制台报错。

**关键点**：终端 A 必须先跑起来。`--dev` 只是告诉主进程"去连 5173"，它自己不会拉起 Vite。若先开终端 B，窗口会白屏并报 `ERR_CONNECTION_REFUSED`。

---

## 方式三：直接调可执行文件（排查用）

绕过 `npx` 和 npm 脚本，直接执行 Electron 二进制。当 `npx electron` 行为异常时用这个定位问题。

```powershell
cd E:\Work\Uni\Recess
.\node_modules\electron\dist\electron.exe .
```

带开发模式：

```powershell
.\node_modules\electron\dist\electron.exe . --dev
```

**为什么需要这一招**：`npx electron` 在找不到本地依赖时会去临时下载一个包，此时加载的可能是另一个版本的 Electron，报错信息会误导人。直接指定路径可以排除这个变量。

---

## 必须知道的坑：`ELECTRON_RUN_AS_NODE`

### 现象

窗口闪一下就退出，控制台报：

```
TypeError: Cannot read properties of undefined (reading 'handle')
    at Object.<anonymous> (...\electron\main.js:172)
```

或者 `require('electron')` 返回的是一个字符串路径，而不是包含 `app`、`BrowserWindow` 的对象。

### 原因

Electron 支持一个环境变量 `ELECTRON_RUN_AS_NODE=1`：一旦设置，`electron.exe` 会**退化成一个纯 Node.js 解释器**，不加载 Chromium、不初始化 Electron 的 API。此时 `require('electron')` 拿到的只是可执行文件路径字符串。

**VS Code、WorkBuddy 这类本身就是 Electron 应用的宿主，在它们的集成终端里会把这个变量设成 `1`**，目的是让子进程复用宿主自带的 Node 运行时。你的应用因此被"降级"了。

### 解决

先看当前会话里有没有这个变量：

```powershell
echo $env:ELECTRON_RUN_AS_NODE
```

有输出（通常是 `1`）就清掉，再启动：

```powershell
# 仅当前窗口生效
Remove-Item Env:\ELECTRON_RUN_AS_NODE

# CMD 用这个
set ELECTRON_RUN_AS_NODE=
```

Git Bash 里：

```bash
unset ELECTRON_RUN_AS_NODE
```

**根本办法**：换成系统自带的 PowerShell（开始菜单搜 "PowerShell" 打开一个全新窗口），那里的环境是干净的，变量不存在，一切正常。

### 已经在代码里做了兜底

`electron/main.js` 第 3~12 行有主动检查。检测到该变量时会打印中文提示并 `process.exit(1)`，不会让你面对一堆看不懂的 `undefined` 报错。看到那段提示，按上面清变量即可。

---

## 为什么加载 `http://127.0.0.1` 而不是 `file://`

这是本项目一个刻意的设计，不是绕远路。

`file://` 协议不是**安全上下文（secure context）**。浏览器的规则是：非安全上下文下，`navigator.clipboard`、`crypto.subtle` 等 API 直接不可用。而复制密码是这个工具最高频的动作——用 `file://` 会导致点"复制"没有任何反应，且很难排查（没有报错，只是 API 不存在）。

所以 `main.js` 在启动时用 Node 的 `http` 模块起一个只监听 `127.0.0.1` 的静态服务，窗口从这个地址加载。这样页面处于 `http://127.0.0.1` 下，属于安全上下文，剪贴板 API 正常工作。

**端口必须固定（`APP_PORT = 41900`），不能用 `listen(0)` 随机分配。** 原因不是洁癖：localStorage / IndexedDB 按 origin（协议 + 主机 + **端口**）隔离，端口一变就是全新的存储分区，用户重启应用会看到"库没了"，而数据其实还躺在旧的 origin 里。端口被占用时应用**直接报错退出**，不做"自动换个端口"——换端口等于把确定的数据丢失换成偶发的、更难排查的数据丢失。

这个服务只绑定回环地址，外部网络访问不到；应用退出时随窗口一起关闭。

验证方式：在窗口里按 `F12`，控制台执行 `window.isSecureContext`，应返回 `true`。

---

## 验证是否真的启动成功

启动后**不要只看窗口有没有弹出来**（白屏也是"弹出来了"）。按下面顺序确认：

**1. 进程是否存活**

```powershell
Get-Process electron -ErrorAction SilentlyContinue | Select-Object Id, MainWindowTitle
```

正常应看到 4 个左右进程：1 个主进程 + 渲染进程 + GPU 进程 + 工具进程。这是 Chromium 的多进程架构，正常现象。

**2. 窗口标题**

应为「暗格」。如果显示的是 `localhost:5173` 或空白，说明加载的地址不对。

**3. 页面内容**

应看到解锁页：圆形锁图标、主密码输入框、"创建密码库"或"解锁"按钮。白色背景 `#f4f6fa`。

**4. 控制台**

`F12` 打开，Console 里不应有红色报错。常见可忽略的黄色警告：Vue Devtools 未安装提示。

### 用一条命令截图验证

主进程支持 `--shot` 参数，加载完成后自动截图并退出，适合在改动主进程代码后快速确认没白屏：

```powershell
.\node_modules\electron\dist\electron.exe . --shot "E:\Work\Uni\Recess\docs\screenshots\20-electron.png"
```

截图会延迟 2.5 秒执行（等界面渲染完），然后自动退出。若文件没生成，说明页面没加载成功，去控制台看错误。

---

## 常见问题速查

| 现象 | 原因 | 处理 |
|---|---|---|
| 窗口闪退，报 `reading 'handle' of undefined` | `ELECTRON_RUN_AS_NODE=1` | 清除该环境变量，或换系统 PowerShell |
| 白屏，控制台 `ERR_CONNECTION_REFUSED` | 加 `--dev` 但 Vite 没启动 | 先跑 `npm run dev:h5` |
| 报「未找到 H5 构建产物」 | `dist/build/h5` 不存在 | 执行 `npm run app:build` |
| 点复制没反应 | 页面不在安全上下文 | 确认是从 `127.0.0.1` 加载，`isSecureContext` 应为 true |
| 启动两个实例 | 单实例锁生效 | 正常行为，会激活已有窗口而非新开 |
| 中文显示成方块 | 系统缺字体 | 装"思源黑体"或"微软雅黑" |
| 窗口尺寸记不住 | 未正常退出 | 尺寸存于 `%APPDATA%\Recess\window-state.json`，正常关闭时写入 |

---

## 附：主进程做了什么

启动流程一览，便于排查时定位环节：

```
electron .
  ├─ 检查 ELECTRON_RUN_AS_NODE  → 有则报错退出
  ├─ 申请单实例锁                → 已占用则激活旧窗口
  ├─ whenReady
  │   ├─ 移除系统菜单
  │   ├─ 拒绝所有权限请求（摄像头/定位等一律不授权）
  │   └─ createWindow
  │       ├─ 读 %APPDATA%\Recess\window-state.json 恢复尺寸（默认 480×820）
  │       ├─ 新建 BrowserWindow（contextIsolation 开、nodeIntegration 关）
  │       ├─ --dev ? 加载 localhost:5173 : 起静态服务加载 127.0.0.1:41900（固定端口，端口变了数据就找不到）
  │       └─ ready-to-show 时才显示窗口（避免白屏闪烁）
  └─ 窗口关闭 → 关掉静态服务 → 退出应用
```

渲染进程能用的系统能力只有一个：`window.recessDesktop.saveText(filename, content)`，用于导出备份时弹原生保存框。其余系统 API 全部拿不到，这是 `contextIsolation: true` + `nodeIntegration: false` 的安全边界设计。
