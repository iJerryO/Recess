# 从零环境到出安装包

一次走完：**空白 Windows → 装工具链 → 拿代码 → 装依赖 → 跑起来 → 出 `Recess Setup 0.1.0.exe`**。

适用场景：换了新电脑、重装了系统、把项目交接给别人、或者 `node_modules` 被误删想确认自己没漏步骤。

> 本文只讲"顺序和前置条件"。单个环节出问题的细节，分别见 [01 启动 Electron](01-run-electron.md) 与 [02 打包 EXE](02-build-exe.md)。

---

## TL;DR

| # | 做什么 | 命令 | 耗时 | 通过标准 |
|---|---|---|---|---|
| 1 | 装 Node + Git | — | 5 min | `node -v` 有输出 |
| 2 | 拿代码、装依赖 | `npm ci` | 3~8 min | `npx electron --version` 打印 `v45.x` |
| 3 | 构建自检 | `npm run app:build` | 20 s | `dist/build/h5/index.html` 存在 |
| 4 | 跑起来看界面 | `npm run desktop:run` | 15 s | 窗口显示解锁页 |
| 5 | 出安装包 | `npm run desktop:dist` | 首次 4 min / 再次 80 s | `release\` 下三个产物 |
| 6 | 验收 | 见第六节 | 1 min | 截图里能看到解锁页 |

**只需要一条命令的版本在第 7 节。**

---

## 零、本机基线

下表是本项目实际跑通的环境，不是"建议值"，是**已验证值**：

| 项 | 版本 | 备注 |
|---|---|---|
| 操作系统 | Windows 10.0.26100（Win11 24H2 内核）x64 | Win10 21H2 及以上均可 |
| Node.js | **v22.22.2** | 硬门槛 18，见第一节 |
| npm | 10.9.7 | 随 Node 附带 |
| Git | 2.55.0.windows.3 | 仅克隆代码用 |
| Electron | 45.5.0 | 由依赖自动带，不需单独装 |

**磁盘预留 3 GB**。一次全新环境装完加打包，实测占用：

| 目录 | 体积 | 说明 |
|---|---|---|
| `node_modules\` | 795 MB | 612 个顶层包 |
| `%LOCALAPPDATA%\electron\Cache` | 303 MB | Electron 运行时，跨项目共用 |
| `%LOCALAPPDATA%\electron-builder\Cache` | 17 MB | NSIS / 7zip / nsis-resources |
| `release\` | 737 MB | 安装包 + 便携版 + 绿色版目录 |
| `dist\` | 0.5 MB | 前端产物，小得可以忽略 |

---

## 一、装什么，不装什么

**要装：**

1. **Node.js 18 以上**（推荐 22 LTS）— 去 nodejs.org 下 `.msi`，一路下一步。装完**重开终端**才有 `node` 命令。
2. **Git** — 只为 `git clone`。已经有源码目录就可以跳过。

**明确不用装（能省 2~6 GB 和半小时）：**

| 常见误解 | 实际情况 |
|---|---|
| 要装 Visual Studio / VS Build Tools | **不用**。项目没有原生模块，`@noble/hashes`、`@noble/ciphers` 是纯 TS，不需要 `node-gyp` 编译 |
| 要装 Python | **不用**，同上 |
| 要单独装 Electron | **不用**。`electron` 是 devDependency，`npm ci` 时自动下载 |
| 要装 NSIS / 7zip | **不用**。`electron-builder` 打包时自己下预编译二进制到缓存 |
| 要装微信开发者工具 | **只在做小程序端时要**。只为出 Windows 安装包不需要 |

**为什么 Node 18 是硬门槛**：Vite 5 的 `engines` 明确要求 `^18.0.0 || >=20.0.0`。Node 16 会在 `npm ci` 阶段报 `EBADENGINE`，即使强装也会在构建时挂在 `crypto.hash` 之类的 API 上。Node 20 也能跑，但 22 LTS 是实测基线。

验证：

```powershell
node -v      # v22.22.2
npm -v       # 10.9.7
git --version
```

---

## 二、拿代码，装依赖

```powershell
cd E:\Work\Uni\Recess        # 换成你的路径
npm ci
```

**必须用 `npm ci`，不要用 `npm install`**，原因有三个：

| | `npm ci` | `npm install` |
|---|---|---|
| 依据 | 严格按 `package-lock.json` 还原 | 读 `package.json`，可能顺手更新 lock |
| `node_modules` | 先整个删掉，再重装，保证干净 | 增量修补，可能残留上一版的文件 |
| 结果 | 与作者机器**逐字节一致的依赖树** | 可能装出你没验证过的版本组合 |

`package-lock.json`（618 KB）是本项目最不能少的文件之一——`@dcloudio/*` 全套用的是**精确版本**（`3.0.0-5030420261029002`，没有 `^`），而 uni-app 的 alpha 通道版本之间差异很大。lock 文件保证你装到的是同一套。

**网络慢就加镜像**（两个都要设，缺一个就卡在下载）：

```powershell
npm config set registry https://registry.npmmirror.com

# Electron 二进制走镜像 —— 这一条在 npm ci 阶段就要生效
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
```

`ELECTRON_MIRROR` 是 `npm ci` 期间由 electron 包的 postinstall 脚本读的，**不是打包时才读**。所以第一次装依赖前就设好，否则会卡在 `Downloading electron` 十几分钟最后 `ETIMEDOUT`。

**装完验证：**

```powershell
npx electron --version       # 应输出 v45.5.0 左右
(ls node_modules).Count      # 约 612
```

`npx electron --version` 能打印版本，说明 electron 二进制已落盘到 `node_modules\electron\dist\`。如果它开始"下载"东西，说明本地依赖不全，`npx` 在临时拉包——回到 `npm ci` 重来。

**一条禁令**：不要在首次跑通前执行 `npm audit fix --force`。它会把被精确锁定的 `@dcloudio/*` 抬到另一个 alpha 版本，典型后果是 `uni build` 报 `Cannot find module '@dcloudio/uni-h5'` 或编译出的页面白屏。安全告警看看就好，本项目依赖面很窄（纯前端 + 加密库）。

---

## 三、构建自检（先不启动界面）

依赖装完，先确认"代码能编"，把问题隔离在编译层：

```powershell
npm run app:build
```

20 秒左右完成，产物在 `dist\build\h5\`：

```
dist\build\h5\index.html
dist\build\h5\assets\*.js  *.css
dist\build\h5\static\
```

用一条命令确认：

```powershell
Test-Path dist\build\h5\index.html      # True
```

三步分诊，出问题时先判断停在哪一层：

| 检查 | 命令 | 失败说明 |
|---|---|---|
| 依赖层 | `npx electron --version` | 包没装全，重跑 `npm ci` |
| 编译层 | `npm run app:build` | 源码或依赖版本问题，看报错里的模块名 |
| 运行层 | `npm run desktop:run` | 主进程 / 端口 / 环境变量问题，见 01 |

可选的类型检查（**打包不会跑它**，`vite build` 用 esbuild 直接剥类型，所以 TS 类型错误不阻塞出包）：

```powershell
npm run type-check
```

---

## 四、跑起来

```powershell
npm run desktop:run
```

等价于 `npm run app:build && electron .`，15 秒出窗口。看到解锁页（圆形锁图标 + 主密码输入框）即成功。

**首次启动前先清两个环境变量**，否则会白白排查半小时：

```powershell
$env:NODE_OPTIONS = ""                  # 不清会在打包阶段报 [safe-delete]
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue   # 不清会窗口闪退
```

这两个的成因、现象、以及为什么 AI 工具和 VS Code 的终端会注入它们，详见 [01 · ELECTRON_RUN_AS_NODE](01-run-electron.md#必须知道的坑electron_run_as_node) 和 [02 · 坑 1](02-build-exe.md#坑-1node_options-注入的删除拦截--本机打包失败的真正原因)。

**最省事的做法**：从开始菜单单独开一个 PowerShell 窗口，那里的环境是干净的。

---

## 五、出安装包

```powershell
npm run desktop:dist
```

它做两件事：`app:build`（编译前端）+ `electron-builder --win`（打包）。**不用手动先 build**，脚本里已经串好了。

**耗时预期**：

- 首次：约 4 分钟（含下载 240 MB Electron 运行时 + NSIS 工具链）
- 再次：约 1 分 20 秒（缓存命中）

**产物**（`release\` 下）：

| 文件 | 体积 | 用途 |
|---|---|---|
| `Recess Setup 0.1.0.exe` | 137 MB | NSIS 安装包，双击安装，可选目录 |
| `Recess 0.1.0.exe` | 117 MB | 便携版，免安装，可放 U 盘 |
| `win-unpacked\` | 715 MB | 绿色版目录，内含 `Recess.exe`，调试用 |

三个产物里**只有前两个需要分发**，`win-unpacked` 是打包过程的中间态，留着只为快速验证。

---

## 六、验收：三级确认

不要只看"命令没报错"。按这三级走，能立刻定位问题在哪一层：

**① 产物是否生成**

```powershell
Get-ChildItem release\*.exe | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB)}}
```

应有两条，137 MB 和 117 MB。体积明显偏小（比如 20 MB）说明 `files` 白名单漏了东西，asar 里没有前端产物。

**② 绿色版能否正常渲染**

```powershell
.\release\win-unpacked\Recess.exe --shot "$PWD\docs\screenshots\21-packaged.png"
```

3 秒后自动截图退出。**能截到解锁页**，说明 asar 内的资源路径、静态服务、页面加载全部通了。命令没报错但没生成图片 = 页面白屏，去 `--dev` 模式看控制台。

**③ 安装包真实装一遍**

1. 双击 `Recess Setup 0.1.0.exe` → 选目录 → 完成
2. 桌面出现「暗格」快捷方式（不是 Recess，`shortcutName` 单独配的中文）
3. 启动 → 创建密码库 → 记下恢复码
4. 数据落点：`%APPDATA%\Recess\`，卸载后仍在（这是刻意的，卸载不该销毁密码）

---

## 七、一键脚本

把第 2~5 步串起来，每步失败即停。**在新的 PowerShell 窗口里整段粘贴**：

```powershell
$ErrorActionPreference = 'Stop'
Set-Location E:\Work\Uni\Recess

# 环境清洁：清掉宿主注入的两个变量
$env:NODE_OPTIONS = ""
if (Test-Path Env:\ELECTRON_RUN_AS_NODE) { Remove-Item Env:\ELECTRON_RUN_AS_NODE }

# 镜像（已有全局配置可注释掉）
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"

Write-Host "[1/4] 安装依赖" -ForegroundColor Cyan
npm ci
if ($LASTEXITCODE -ne 0) { throw "npm ci 失败" }

Write-Host "[2/4] 校验 Electron" -ForegroundColor Cyan
npx electron --version
if ($LASTEXITCODE -ne 0) { throw "Electron 未就绪" }

Write-Host "[3/4] 编译前端" -ForegroundColor Cyan
npm run app:build
if (-not (Test-Path dist\build\h5\index.html)) { throw "H5 产物缺失" }

Write-Host "[4/4] 打包 Windows" -ForegroundColor Cyan
npx electron-builder --win
if ($LASTEXITCODE -ne 0) { throw "打包失败" }

Get-ChildItem release\*.exe | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB)}}
Write-Host "完成" -ForegroundColor Green
```

已装好依赖、只想重打包的话，只保留环境清洁 + 第 4 步即可。

---

## 八、从零环境特有的阻断点

只列"空白机器才会遇到"的问题。打包报错、EPERM、白屏等运行期问题在 02 里。

| 现象 | 原因 | 处理 |
|---|---|---|
| `'node' 不是内部或外部命令` | 装完没重开终端 | 关掉终端重新开 |
| `EBADENGINE ... required {"node":">=18"}` | Node 版本过低 | 升到 18+；别只改 `package.json` 的 engines |
| `npm ci` 报 `lock file's ... does not satisfy` | lock 与 `package.json` 被改得不一致 | 临时 `npm install` 重建 lock；**重建后确认 `@dcloudio/*` 版本没变** |
| `Downloading electron` 卡住 / `ETIMEDOUT` | 未设 `ELECTRON_MIRROR` | 设镜像；已卡过的先删 `%LOCALAPPDATA%\electron\Cache` 再重试 |
| 杀软报毒 / 打包到一半文件消失 | 安全软件拦截 `electron.exe` 与 `release\` 的批量写入 | 把 `node_modules\electron\dist`、`release` 加白名单（腾讯电脑管家尤其要加） |
| 启动报端口占用 | 41900 被上一个实例或别的程序占了 | 关掉残留 `Recess.exe` / `electron.exe`，`Get-Process` 确认 |
| `EPERM rename ... win-unpacked` | `release\` 有上次残留 | 清空 `release\` 重打，见 02 第五节 |
| 路径含中文或空格导致莫名失败 | 部分工具链对非 ASCII 路径不友好 | 项目放纯英文路径，如 `E:\Work\Uni\Recess` |
| 磁盘不足，asar 写入失败 | 需要约 3 GB | 清 `release\` 与 electron 缓存 |

---

## 九、交接给另一台机器

**要带的：**

- 源码（`git clone`，或整目录拷贝）
- `package-lock.json` ← **必须有**，缺了就不是同一套依赖
- `electron\`（主进程，容易忘，它在仓库根不是 `src\` 下）
- 目标机：Windows 10 21H2+ x64、Node 18+、3 GB 空间

**不要带的：**

- `node_modules\`（795 MB，且可能含与你机器架构不符的二进制）
- `release\`（737 MB，重新打即可）
- `dist\`（构建产物，随源码变化）

**拿到目录后的最短路径**：`npm ci` → `npm run desktop:dist`，两步。

---

## 附：整条链路的因果

```
Node 18+  ──提供──▶  npm / vite 运行时
                        │
package-lock.json ──▶ npm ci ──▶ node_modules (612 包)
                                    │            │
                                    │            └──▶ postinstall 下载 electron.exe (240 MB)
                                    │
                                    └──▶ uni build ──▶ dist/build/h5 (0.5 MB，前端全部代码)
                                                            │
electron-builder ◀── 下载 NSIS/7zip ───────────────────────┘
      │
      ├─▶ 打 asar：electron/ + dist/build/h5/ + package.json
      ├─▶ rcedit 改 exe 图标/版本/名字
      └─▶ release/Recess Setup 0.1.0.exe + Recess 0.1.0.exe
```

关键点：**`node_modules` 只在第 2 步产生，编译和打包都不会补装依赖**。所以构建报 `Cannot find module 'xxx'`，一律先怀疑 `npm ci` 没跑完，而不是去查配置。
