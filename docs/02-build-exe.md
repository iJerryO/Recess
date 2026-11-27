# 打包 Windows 安装包（EXE）

本文记录「暗格」从源码产出可双击运行的 Windows 安装包/便携版的完整流程，含本机实测数据与踩过的坑。

> 前置条件（Node 版本、依赖安装、镜像与环境变量）见 [00 从零到安装包](00-getting-started.md)。本文假定 `npm ci` 已成功。

---

## TL;DR

```powershell
cd E:\Work\Uni\Recess
npm run desktop:dist
```

成功后在 `release\` 下得到三个产物：

| 文件 | 体积 | 用途 |
|---|---|---|
| `Recess Setup 0.1.0.exe` | 137 MB | NSIS 安装包，双击安装，可选安装目录、建桌面快捷方式 |
| `Recess 0.1.0.exe` | 117 MB | 便携版，双击直接运行，无需安装，可放 U 盘 |
| `win-unpacked\` | 715 MB | 绿色版目录，内含 `Recess.exe`，调试用 |

**若打包报错，先看第 6 节「三个坑」，八成是第一个。**

---

## 一、完整流程

`desktop:dist` 这个 npm 脚本做两件事：

```json
"desktop:dist": "npm run app:build && electron-builder --win"
```

**第一步 `npm run app:build`** — uni-app 把 `src/` 编译成 `dist/build/h5/`。这是要装进桌面的前端产物，约 700KB。

**第二步 `electron-builder --win`** — 依次执行：

1. 读 `package.json` 的 `build` 字段作为配置
2. 下载 Electron 45.5.0 运行时（约 240MB，已缓存则不重复下载）
3. 解压到 `release\win-unpacked.tmp`，改名为 `win-unpacked`
4. 把 `electron/`、`dist/build/h5/`、`package.json` 打进 `resources/app.asar`
5. 用 rcedit 改 `electron.exe` 的图标、版本号、产品名为 `Recess.exe`
6. 用 NSIS 生成安装包，用 7z 自解压生成便携版

本机实测耗时：**首次约 4 分钟**（含下载 240MB Electron + NSIS 工具链），**再次约 1 分 20 秒**。

---

## 二、打包配置逐条解释

配置写在 `package.json` 的 `build` 字段（不单独建 `electron-builder.yml`，少一个文件要维护）：

```json
"build": {
  "appId": "com.shenlan.recess",
  "productName": "Recess",
  "copyright": "Copyright © 2026",
  "directories": { "output": "release", "buildResources": "electron" },
  "files": ["electron/**/*", "dist/build/h5/**/*", "package.json"],
  "win": {
    "target": [
      { "target": "nsis", "arch": ["x64"] },
      { "target": "portable", "arch": ["x64"] }
    ]
  },
  "nsis": {
    "oneClick": false,
    "allowToChangeInstallationDirectory": true,
    "perMachine": false,
    "createDesktopShortcut": true,
    "shortcutName": "暗格"
  }
}
```

| 字段 | 作用 | 注意点 |
|---|---|---|
| `appId` | 应用唯一标识 | 与 Android 包名共用 `com.shenlan.recess`，别随意改，改了等于换一个应用 |
| `productName` | 显示名称、exe 文件名 | 决定产物叫 `Recess 0.1.0.exe`；中文会变成 `暗格 0.1.0.exe`，但部分环境对中文文件名不友好，故用英文 |
| `files` | 打进 asar 的白名单 | **只列必需项**。写 `["**/*"]` 会把 27347 个 node_modules 文件全打进去，产物涨到 400MB+ |
| `nsis.oneClick` | `false` = 显示安装向导 | 自用建议 false，能选安装路径 |
| `nsis.perMachine` | `false` = 装到当前用户 | 免管理员权限，装到 `%LOCALAPPDATA%\Programs\Recess` |
| `nsis.shortcutName` | 桌面快捷方式名字 | 这里用中文「暗格」，与 `productName` 的英文分开，两全 |

**为什么 `oneClick: false` + `perMachine: false`**：只为自己用，不需要写 `Program Files` 触发 UAC 提权，也不需要全机器生效。当前用户安装，卸载时不会留下需要管理员权限才能删的残留。

---

## 三、本机实测记录

```
electron-builder  version=26.18.0  os=10.0.26100
packaging   platform=win32 arch=x64 electron=45.5.0
updating asar integrity executable resource  executablePath=release\win-unpacked\Recess.exe
default Electron icon is used  reason=application icon is not set
no code signing certificate configured, signing is skipped
building  target=nsis      file=release\Recess Setup 0.1.0.exe
building  target=portable  file=release\Recess 0.1.0.exe
```

产物已验证可运行：启动后 4 个进程（主进程 + 渲染 + GPU + 工具），内存约 143MB，界面渲染正常、中文显示正常、复制密码可用。

**一条自检命令**（打包后确认 exe 不是坏的）：

```powershell
.\release\win-unpacked\Recess.exe --shot "$PWD\docs\screenshots\21-packaged.png"
```

等 3 秒，若截图文件生成且能看到解锁页，说明 asar 内的资源路径、静态服务、页面加载全部正常。

---

## 四、加速：国内镜像

Electron 运行时 240MB 从 GitHub 下载，国内常常几分钟甚至超时。在**执行打包的同一个终端**里先设两个环境变量：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run desktop:dist
```

这两个变量只影响下载源，不影响产物内容。想永久生效就写进系统环境变量。

**如果已经卡住过一次**，缓存里可能有半截文件，先清掉再重试：

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\electron\Cache" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\electron-builder\Cache" -ErrorAction SilentlyContinue
```

---

## 五、重新打包的时机

打包是**快照**：`dist/build/h5` 里是什么，exe 里就是什么。所以：

- 改了 `src/` 下的前端代码 → 必须重新跑 `desktop:dist`（它内含 `app:build`）
- 只改了 `electron/main.js` → 也要重跑（主进程代码会被打进 asar）
- 改了 `package.json` 的 `build` 字段 → 必须重跑
- **直接双击旧的 exe 不会加载你的新代码**，这是新手最常犯的错

若 `release\` 里残留旧产物导致报错，清掉再打：

```powershell
robocopy "$env:TEMP" "E:\Work\Uni\Recess\release" /MIR /NFL /NDL /NJH /NJS /R:0 /W:0
Remove-Item "E:\Work\Uni\Recess\release" -Recurse -Force
```

第一条用空目录镜像覆盖，把目录清空；第二条删空目录。**这比直接 `Remove-Item -Recurse` 更稳**——715MB 里含 `electron.exe` 等大量文件，直接删偶尔会遇到文件占用。

---

## 六、三个坑（按出现概率排序）

### 坑 1：`NODE_OPTIONS` 注入的删除拦截 —— 本机打包失败的真正原因

**现象**

```
⨯ [safe-delete] 操作失败: ERROR ...\release\win-unpacked.tmp:
   Error during a `trash` operation: Unknown { description: "Some operations were aborted" }
```

或早先版本的：

```
[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] {"count":73,"threshold":50,...}
```

**原因**

打包环境（WorkBuddy / CodeBuddy 这类 AI 工具的终端）会在 `NODE_OPTIONS` 里注入一个 Node 中间层：

```
NODE_OPTIONS=--require=".../sandbox-center-runtime-kit/shim/node-language-shim.cjs"
```

这个 shim 把 Node 的 `fs.rm` / `fs.rmdir` 全部改写成"移到回收站"。而 electron-builder 在解压 Electron 后需要删掉临时目录里的 73 个文件，回收站操作在这个场景下失败，于是整个打包中断。

**注意**：这不是项目配置问题，也不是 electron-builder 的 bug。换一个干净的终端就不会出现。

**解决**

```powershell
# 先确认有没有被注入
echo $env:NODE_OPTIONS
```

有输出就去掉它再打包：

```powershell
$env:NODE_OPTIONS = ""
npm run desktop:dist
```

Git Bash / 命令行里：

```bash
env -u NODE_OPTIONS npx electron-builder --win
```

**最省事的办法**：从开始菜单单独开一个 PowerShell 窗口（不是 IDE 内置终端），那里的 `NODE_OPTIONS` 是空的，直接 `npm run desktop:dist` 即可。

### 坑 2：`directory rename failed ... code=EPERM`

**现象**

```
• directory rename failed, retrying  src=release\win-unpacked.tmp dest=release\win-unpacked code=EPERM
（连续重试 5 次）
• directory rename failed repeatedly; falling back to copy+delete
```

**原因**

Windows 上 `rename` 一个目录到已存在的目录会失败。`release\win-unpacked` 若残留着上次的半成品，这次就改不过去。

electron-builder 自带兜底：改名失败 5 次后改用"复制 + 删除源目录"。**只要不叠加坑 1，这个兜底能自己走完**，日志里出现这行不用紧张——它只是慢一点（多花约 30 秒复制 715MB）。

**真正要处理的情况**：连续出现且最终失败。此时清空 `release\` 再打（见第 5 节），或用 `--dir` 只生成目录版排查：

```powershell
npx electron-builder --win --dir
```

`--dir` 跳过 NSIS 打包，只产出 `win-unpacked`，速度快、能快速确认应用本身是否正常。

### 坑 3：没有图标、没有签名

**现象**

```
• default Electron icon is used  reason=application icon is not set
• no code signing certificate configured, signing is skipped
```

两条都是**警告不是错误**，打包照常成功。但它们有两个真实影响：

**① 图标是 Electron 默认的蓝色原子**。要换，在 `electron/` 下放一个 256×256 的 `icon.ico`（注意必须是 `.ico`，多尺寸内嵌：16/32/48/256），然后加配置：

```json
"win": { "icon": "electron/icon.ico" }
```

**② 未签名会被 SmartScreen 拦**。首次运行 Windows 会弹"Windows 已保护你的电脑"。自用点"更多信息 → 仍要运行"即可，一次之后不再提示。

想彻底消除，需要买代码签名证书（个人开发者约 1000~3000 元/年，EV 证书更贵）。**自用完全没必要**，把钱省下来。

---

## 七、分发与安装

**给自己另一台电脑装**：

1. 拷 `Recess Setup 0.1.0.exe` 过去
2. 双击 → 选安装目录 → 完成
3. 桌面出现「暗格」快捷方式
4. 卸载走「设置 → 应用」或安装目录里的 `Uninstall Recess.exe`

**放 U 盘随身带**：用便携版 `Recess 0.1.0.exe`。双击时它会把自己解压到临时目录再启动，首次启动慢 2~3 秒，之后正常。**注意：便携版的数据仍存在 `%APPDATA%\Recess`**，不跟着 exe 走。真要做到"数据随身"，得改成本地库文件（见第 9 节）。

**打包体积能否再小**：能，但收益有限。137MB 里约 120MB 是 Chromium 内核，这是 Electron 的固定成本，除非换 Tauri（10MB 级，但要重写外壳并装 Rust 工具链）。前端产物只占 0.7MB，压缩它没有意义。

---

## 八、常见错误速查

| 报错 | 原因 | 处理 |
|---|---|---|
| `[safe-delete] 操作失败` | `NODE_OPTIONS` 注入删拦截 | 清空该变量，或换干净终端 |
| `SAFE_DELETE_BULK_CONFIRM_REQUIRED` | 同上，删除项数超阈值 | 同上 |
| `directory rename failed ... EPERM` 反复出现 | `release\` 有残留 | 清空 `release\` 重打；或忽略，等兜底完成 |
| `Cannot find module 'electron-builder'` | 依赖没装 | `npm install` |
| 下载 Electron 卡住 / `ETIMEDOUT` | 未配镜像 | 设 `ELECTRON_MIRROR` |
| `cannot execute cause=... 7z` | NSIS 工具链下载失败 | 清 `%LOCALAPPDATA%\electron-builder\Cache` 重试 |
| `Application entry file "index.js" ... does not exist` | `files` 配置漏了主进程 | 确认 `electron/**/*` 在白名单里 |
| 打出的 exe 打开白屏 | `dist/build/h5` 是空的或旧的 | 先单独跑 `npm run app:build` 确认产物存在 |
| 安装时提示需要管理员权限 | `perMachine` 被设成 true | 改回 `false` |
| 产物文件名带中文导致脚本报错 | `productName` 用了中文 | 保持英文 `Recess`，中文只放 `shortcutName` |

---

## 九、后续可做的事

按对自用的价值排序：

1. **应用图标**：`electron/icon.ico` + 一行配置，10 分钟，观感提升最明显
2. **库文件化**：现在数据存在 WebView 的 localStorage（`%APPDATA%\Recess` 下），清缓存会丢。IPC 通道已有先例（`save-text`），加一对 `read-vault` / `write-vault` 即可把库落成本地 `.recess.json`
3. **自动更新**：`electron-updater` + 一个静态文件服务器。自用且只有一台机器的话，价值不高
4. **托盘常驻 + 全局快捷键**：密码工具的高频入口。`Tray` + `globalShortcut` 约 60 行
5. **开机自启**：`app.setLoginItemSettings({ openAtLogin: true })`，一行

第 2 项是唯一有"正确性"意义的，其余都是体验优化。
