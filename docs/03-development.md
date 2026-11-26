# 开发文档

面向修改这个项目的自己（或未来的协作者）。读完应能回答三个问题：代码怎么分层、密钥怎么流转、加一个新功能该动哪几个文件。

---

## 一、项目概览

**暗格 / Recess** —— 本地优先的个人密码库。一套 TypeScript 代码，编译到三个端：浏览器（H5）、Windows 桌面（Electron）、微信小程序。

| 项 | 选择 | 为什么 |
|---|---|---|
| 框架 | uni-app 3 + Vue 3 + TypeScript | 一个工程编译多端；Vue 3 的组合式 API 对状态管理友好 |
| 构建 | Vite 5 | 冷启动快，HMR 秒级 |
| 加密 | `@noble/hashes`（Argon2id）+ `@noble/ciphers`（AES-GCM） | 纯 JS、无原生依赖、三端行为一致、经审计 |
| 桌面壳 | Electron 45 | 与前端同栈，无需引入第二语言 |
| 存储 | `uni.setStorageSync` | 三端统一 API，底层分别是 localStorage / wx storage / IndexedDB |

**没有后端**。所有密文只存在本地，密钥永不出设备。这是刻意的：密码库一旦上云，"零知识"就变成一句需要被审计的承诺。

---

## 二、目录结构

```
Recess/
├─ electron/               桌面壳（不被 uni 编译，直接给 Electron 用）
│  ├─ main.js              主进程：窗口、静态服务、IPC、单实例、窗口尺寸记忆
│  └─ preload.js           contextBridge，只暴露 saveText 一个能力
├─ src/
│  ├─ core/                纯 TS，零框架依赖，可单独测试
│  │  ├─ codec.ts          字节 / Base64 / UTF-8 / uuid / 随机数
│  │  ├─ crypto.ts         Argon2id 派生 + AES-256-GCM 封装
│  │  ├─ vault.ts          库对象：创建、打开、增删改、改密、导出
│  │  ├─ types.ts          全部类型与常量（KIND_META 等）
│  │  ├─ storage.ts        存储适配层（换云端只改这一层）
│  │  ├─ exporter.ts       备份导出/导入，含三端条件编译
│  │  ├─ password.ts       密码生成 + 强度评估
│  │  └─ clipboard.ts      复制敏感内容并定时清空
│  ├─ stores/vault.ts      全局状态 + 自动锁定
│  ├─ pages/
│  │  ├─ unlock/           解锁 / 首次创建
│  │  ├─ index/            列表 + 搜索 + 分类筛选
│  │  ├─ item/             条目新增/编辑（按类型切换字段）
│  │  └─ settings/         导出、恢复、改主密码、自动锁定
│  ├─ App.vue              全局样式变量 + 启动钩子
│  ├─ pages.json           路由声明（全部自定义导航栏）
│  └─ manifest.json        各端配置（含 mp-weixin 的 appid）
├─ docs/                   本目录
├─ dist/build/             构建产物（h5 / mp-weixin），git 忽略
└─ release/                桌面安装包产物，git 忽略
```

**分层原则**：`src/core/` 不允许 import 任何 Vue 或 uni 的东西（`storage.ts` 里的 `uni` 除外，它是存储适配层的边界）。这条线守住了，核心加密逻辑就能脱离界面单测，也能将来直接搬到 Node 脚本里用。

---

## 三、架构分层

```
┌───────────────────────────────────────────┐
│ pages/*.vue        界面，只管渲染和事件    │
└──────────────────┬────────────────────────┘
                   │ 调 store 函数，不直接碰 Vault
┌──────────────────▼────────────────────────┐
│ stores/vault.ts    单例状态 + 自动锁定     │
│  instance: Vault | null（不进 reactive）   │
└──────────────────┬────────────────────────┘
                   │
┌──────────────────▼────────────────────────┐
│ core/vault.ts     领域对象：解密缓存、增删改│
└────────┬──────────────────────┬───────────┘
         │                      │
┌────────▼─────────┐  ┌─────────▼──────────┐
│ core/crypto.ts   │  │ core/storage.ts    │
│ Argon2id + GCM   │  │ 读写 VaultFile     │
└──────────────────┘  └────────────────────┘
```

一个容易踩的点：**`Vault` 实例不能放进 Vue 的 `reactive()`**。Vue 的深层 Proxy 会包裹 `Uint8Array` 和 `Map`，导致 `crypto` 收到的密钥不是原始字节，GCM 解密直接失败。所以 `stores/vault.ts` 里用模块级变量 `let instance: Vault | null` 持有实例，`reactive` 里只放基础类型和数组。

---

## 四、加密设计（最重要的一节）

### 4.1 双层密钥

```
主密码 ──Argon2id(salt, m, t, p)──▶ KEK (32B)
                                     │
                                     ├─ AES-256-GCM 包裹 ──▶ wrappedKey（存文件里）
                                     ▼
                              DEK (32B，随机生成，永不改)
                                     │
                                     └─ 每条独立 nonce + AES-256-GCM ──▶ 条目密文
```

**为什么要有 DEK 这一层**，而不是直接用密码派生的密钥加密条目：

改主密码时，如果直接用派生密钥加密条目，改密必须**解密全部条目再用新密钥重加密**。1000 条要跑十几秒，中途崩溃可能损坏半个库。

有了 DEK，改密只需：用新密码派生新 KEK → 重新包裹那个 32 字节的 DEK → 覆盖 `wrappedKey`。**耗时恒定，与条目数量无关，且是原子操作**。本项目实测：3 条数据改密后重载，用新密码解锁正常。

### 4.2 参数

| 参数 | 桌面/移动 | 小程序/低端机 |
|---|---|---|
| 算法 | Argon2id | Argon2id |
| 内存 `m` | 65536 KiB（64 MB） | 19456 KiB（19 MB） |
| 迭代 `t` | 3 | 2 |
| 并行 `p` | 4 | 1 |
| 盐 | 16 字节随机 | 16 字节随机 |
| 输出 `dkLen` | 32 | 32 |
| 单次耗时 | 0.3~1.5 s | 0.5~2 s |

代码里对应 `KDF_STRONG` 与 `KDF_LIGHT`（`core/crypto.ts`）。

**为什么小程序必须降级**：Argon2id 的内存开销是按需真实分配的。JS 引擎跑 64MB 档，在移动端会明显卡顿甚至被系统 OOM 杀掉，用户看到的是"点了没反应然后闪退"。19MB 档在安全性上仍有约 2^17 的工作量，对自用足够。

**关键约束**：参数是**写在库文件里**的（`VaultFile.kdf`），不是写死在代码里。所以各端打开同一个库时用的是库自己的参数——小程序打开桌面创建的库，会跑 64MB 档（慢，但正确）；反向则跑 19MB 档。这一点不能反过来"按端决定"，否则同一份密文会解不出。

### 4.3 条目加密

```ts
seal(item, dek):
  nonce = randomBytes(12)                    // 每条独立，绝不复用
  aad   = utf8(item.id)                      // 绑条目 ID
  ct    = AES-256-GCM(dek, nonce, aad).encrypt(JSON.stringify(item))
```

三个细节都有实际作用：

- **独立 nonce**：GCM 下同一密钥重复 nonce 会灾难性泄露。每条都新生成，杜绝这个风险。
- **AAD 绑 `item.id`**：攻击者若把 A 条目的密文塞到 B 条目的位置，AAD 校验不过，解密失败。防的是"调包"攻击，成本几乎为零。
- **整个 item 序列化后加密**：新增字段（`cardNumber`、`idNumber` 等）天然向后兼容，旧库解出来只是缺字段，不需要迁移脚本。

### 4.4 恢复码

创建库时生成 24 个字符，字母表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`（32 个字符，剔除了 `0O1lI` 这类易混字符），显示为 `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`。

恢复码走**独立的 KDF 盐**（`recoveryKdf`），用它派生的 KEK 再包裹一次同一个 DEK，存进 `recoveryKey`。所以：

- 主密码丢了，用恢复码仍能解开同一个 DEK
- 恢复码和主密码的派生互不影响，改主密码不会让恢复码失效

**这是唯一的数据保险**。程序里没有后门、没有服务端、没有"找回密码"——丢了主密码又没有恢复码，数据就是永久消失。

### 4.5 单条容错

`Vault.decryptAll()` 里每条解密都套了 `try/catch`：

```ts
for (const enc of this.file.items) {
  try { this.cache.set(enc.id, unseal(enc, this.key)) }
  catch { /* 单条损坏不应让整个库打不开 */ }
}
```

一条密文被打断的写入损坏了，不应该导致 999 条正常记录一起打不开。损坏条目在列表里直接不出现。

### 4.6 内存擦除的边界

```ts
export function wipe(buf?: Uint8Array) { if (buf) buf.fill(0) }
```

`Uint8Array` 能被真正清零。但 **`string` 不能**——JS 里字符串不可变，GC 什么时候回收、是否搬移都不可控，`password` 变量用完只是等待回收。

这个限制无法在纯 JS 里彻底解决。缓解手段：
- 密钥全程用 `Uint8Array`，用完立即 `wipe`
- 条目明文只在下拉列表那 1~3 条里短暂存在，列表页不持有密码
- 自动锁定（默认 5 分钟）会在超时后清空 `Vault` 实例和内存缓存

不要声称"内存零残留"——那需要原生层锁定内存页（mlock），JS 做不到。

---

## 五、数据模型

### VaultFile —— 整体落盘的那个 JSON

```ts
interface VaultFile {
  format: 1                  // 版本号，加载时严格校验 === 1
  vaultId: string            // uuid
  createdAt: number
  updatedAt: number
  kdf: KdfParams             // 主密码的派生参数
  wrappedKey: WrappedKey     // DEK 被 KEK 包裹后的结果 {nonce, ct}
  recoveryKey?: WrappedKey   // DEK 被恢复码 KEK 包裹
  recoveryKdf?: KdfParams    // 恢复码独立的盐与参数
  items: EncItem[]           // 只有密文
}
```

整个库就是一个 JSON 文件，可以整体导出、拷进网盘、作为附件发给自己。**里面没有一个明文字段**——连标题都是加密的。

### EncItem —— 一条记录的落盘形态

```ts
interface EncItem {
  id: string        // 明文，作为 AAD 和索引
  nonce: string     // base64
  ct: string        // base64，含 GCM 认证标签
  updatedAt: number // 明文，用于排序（泄露"最近改过"这一事实，可接受）
  rev: number       // 版本号，为将来的冲突检测预留
}
```

`updatedAt` 和 `rev` 在明文里，是为了**不解密就能排序和比较版本**。这泄露了"某条在某个时间被修改过"，但不泄露内容。若将来要求更严，可以把它们也塞进密文，代价是列表页必须全量解密。

### VaultItem —— 内存里的明文形态

```ts
interface VaultItem {
  id, kind, title, tags, createdAt, updatedAt, rev, favorite?
  // login / identity 共用
  username?, password?, url?, note?
  // 银行卡
  cardNumber?, cardHolder?, expiry?, cvv?
  // 身份信息
  fullName?, idNumber?, phone?, email?
}
```

`kind` 四选一：`login` / `note` / `card` / `identity`，对应关系在 `KIND_META`（标签、颜色、头像字母）。

**字段是扁平的、可选的**，不是嵌套结构。好处是 `upsert({...existing, ...patch})` 一行就能合并，坏处是语义靠 `kind` 区分。条目量级是几百条，扁平结构更好维护。

---

## 六、核心 API 速查

### `core/vault.ts`

| 方法 | 说明 |
|---|---|
| `Vault.create(password, profile?)` | 建库。返回 `{vault, recoveryCode}`。`profile` 传 `KDF_LIGHT` 可让小程序的库用轻参数 |
| `Vault.open(file, password)` | 解锁。密码错抛 `主密码不正确` |
| `Vault.openWithRecovery(file, code)` | 用恢复码解锁。解锁页的「忘记主密码？用恢复码解锁」就是调它；传入的码会先归一化，大小写、连字符、空格都不影响 |
| `Vault.verifyPassword(file, password)` | 只判断密码对不对，返回 `boolean`。内部解开 DEK 后立刻 `wipe`，不留在内存里 |
| `vault.items` | 全部条目，按 `updatedAt` 倒序 |
| `vault.find(id)` | 取单条 |
| `vault.search(keyword)` | 搜标题/账号/URL/标签，空串返回全部 |
| `vault.upsert(patch)` | 有 `id` 且存在则更新（`rev+1`），否则新增 |
| `vault.remove(id)` | 删除 |
| `vault.changePassword(newPwd)` | 改主密码，只重包裹 DEK |
| `vault.exportJson()` | 序列化成可备份的 JSON 文本（仍是密文） |
| `vault.lock()` | 擦除 DEK、清空缓存 |

**注意**：`upsert` / `remove` / `changePassword` 只修改内存里的 `vault.file`，**不写盘**。落盘由 `stores/vault.ts` 的 `persist()` 负责。这是刻意的：一次界面操作可能连改多个字段，攒到最后统一写一次。

**别用 `Vault.open()` 来校验密码**。那个调用会构造一个完整的 Vault（DEK + 全部明文缓存），而"问一句密码对不对"根本不需要这些，用完也没人会去 `lock()` 它 —— 敏感数据就一直躺到 GC 才被回收。校验请用 `Vault.verifyPassword()`。

### `stores/vault.ts`

`getVault` / `setVault` / `refresh` / `persist` / `touch` / `lock` / `resumeCheck` / `startAutoLock` / `loadSettings` / `saveSettings` / `destroyVault`。

`destroyVault()` 返回 `{ok, reason?}`，**先清磁盘并回读确认为空，再清内存**。顺序反了会出这种情况：界面说"已销毁"、内存也空了，但磁盘上的库还在，下次启动它自己冒出来。`removeStorageSync` 不保证真删掉（被打断、键不对都会静默失败），所以必须 `load()` 回读一次才算数。

### `core/crypto.ts`

`deriveKek` / `newDek` / `wrapDek` / `unwrapDek` / `seal` / `unseal` / `wipe`，加常量 `KDF_STRONG`、`KDF_LIGHT`。全部是纯函数（`seal`/`unseal` 会生成随机 nonce，但无副作用）。

### `core/storage.ts`

`localAdapter: StorageAdapter`（`load` / `save` / `clear` / `bytes`，存储键 `pm.vault.v1`）、`hasVault()`。

**接云端只改这一层**：实现一个 `remoteAdapter`，把 `load/save` 换成 HTTP 请求，`Vault` 和界面一行不动。

### `core/exporter.ts`

| 函数 | 说明 |
|---|---|
| `downloadBackup(content, filename?)` | 三端适配：Electron 走原生保存框 → H5 走 Blob 下载 → 小程序写文件并转发 |
| `pickBackupFile()` | 选文件读文本，仅 H5/Electron 可用，小程序返回 null |
| `parseBackup(text)` | 校验并解析，非法格式抛中文错误。**会校验 KDF 参数范围与密钥长度**，见下 |
| `backupFileName()` | `recess-20261126-1503.json` |

**备份文件是可以被随手编辑的**，所以 `parseBackup` 不只检查字段在不在，还要检查数值合不合理：`assertKdf()` 把 m 限制在 1024–131072 KiB（1MB–128MB）、t 在 1–10、p 在 1–8，盐值长度 8–32 字节；`wrappedKey` 必须是 12 字节 nonce + 48 字节密文。越界的报错会带上实际值，例如：

```
KDF 参数异常（m=4194304，允许 1024–131072），文件可能已损坏
```

同样的校验也放在 `Vault.open` / `openWithRecovery` / `verifyPassword` 里，因为本地存储里的库同样可能被改坏 —— 导入只是入口之一。`assertKdf` 必须写在 `try` **之前**：否则它抛出的错误会被 `catch` 改写成"主密码不正确"，用户就会一直重试密码。

### `core/password.ts`

`generatePassword(opt)` —— 默认 20 位、含四类字符、排除易混字符；先每类各取一个保证多样性，再 Fisher-Yates 洗牌避免前几位固定来自同一字符集。

`scorePassword(pwd)` —— 返回 `{score 0~4, label, color, bits}`。用字符池大小 × 长度估熵，再对重复字符和 `123`/`abc`/`qwe` 序列做惩罚。**这是启发式估计，不是真实破解成本**，别当成安全结论。

### `stores/vault.ts`

`getVault` / `setVault` / `refresh` / `persist` / `touch` / `lock` / `startAutoLock` / `loadSettings` / `saveSettings`，加 `store`（reactive：`items`、`keyword`、`locked`、`autoLockMs`、`lastActive`）。

自动锁定分两条路径，缺一不可：

- **轮询**：15 秒检查一次，`now - lastActive > autoLockMs` 就 `lockAndGo()`（锁定 + `reLaunch` 到解锁页）。
- **回到前台**：`App.vue` 的 `onShow` 调 `resumeCheck()`，同样是"超时才锁"。这里**不能无条件 `touch()`** —— 那样切后台 8 小时回来会把计时起点刷成现在，自动锁定对"离开座位"这个最该防的场景完全失效。`resumeCheck` 顺带兜住了 H5 后台标签页定时器被节流的问题。

计时靠 `touch()` 续期，所以**任何会让用户"正在操作"的动作都要调 `touch()`**：页面 `onShow`、点击跳转、复制，以及每一个 `input` / `textarea` 的 `@input`。漏掉输入框的后果不是"晚锁"，而是用户认真填了 5 分钟表单、被 `reLaunch` 踢回解锁页、内容全丢。

`persist()` **返回 `boolean`**：存储配额满或写入被拒时它会吃掉异常并返回 `false`。所有写入调用点必须检查返回值——否则界面会提示"已保存"，而磁盘上什么都没写，重启即丢。

---

## 七、多端差异

### 条件编译

uni-app 用注释指令按平台裁剪代码：

```ts
// #ifdef H5
  // 只有 H5/Electron 会编译进来
// #endif

// #ifdef MP-WEIXIN
  // 只有微信小程序会编译进来
// #endif

// #ifndef H5
  // 除 H5 外都会编译进来
// #endif
```

`exporter.ts` 全靠这个把 Blob 下载、文件选择器、小程序文件系统隔离开。**注意**：条件编译是编译期裁剪，写在函数中间会让 `return` 路径变得难读，改动时要顺手确认三个端的返回值都覆盖到了。

### 能力差异表

| 能力 | H5 | 桌面（Electron） | 微信小程序 |
|---|---|---|---|
| 存储 | localStorage（约 5MB） | WebView IndexedDB | wx storage（10MB） |
| 导出备份 | Blob 下载到下载目录 | 原生保存对话框，自选位置 | 写 `USER_DATA_PATH` 后转发给好友/自己 |
| 导入备份 | `<input type="file">` | 同 H5 | **不支持**（无文件选择器） |
| 复制密码 | `navigator.clipboard`（需安全上下文） | 同 H5 | `uni.setClipboardData` |
| Argon2 参数 | 强（64MB） | 强（64MB） | 建议轻（19MB） |
| 系统托盘/快捷键 | ✗ | ✗（未实现） | ✗ |

**"安全上下文"这个坑**：`navigator.clipboard` 只在 `https://` 或 `localhost`/`127.0.0.1` 下可用。所以桌面壳不用 `file://` 加载页面，而是内置一个只监听 `127.0.0.1` 的静态服务（`electron/main.js` 的 `startStaticServer`）。改动这块之前先想清楚两件事：换回 `file://` 会让复制功能整体失效；**改端口会让 localStorage 落在另一个 origin 上**，等于用户数据凭空消失（所以端口写死为 41900，被占用就报错退出，不自动换）。

---

## 八、加功能的动线

### 加一个条目字段（例：登录条目增加"备用邮箱"）

1. `core/types.ts` → `VaultItem` 加可选字段 `backupEmail?: string`
2. `core/vault.ts` → `upsert` 的新建分支在 `...patch` 展开里已自动带上，无需特殊处理（**但如果你在新建分支手写了字段列表，记得加**）
3. `pages/item/item.vue` → 在对应 `kind` 的字段组里加一个输入框，绑定到 `form.backupEmail`
4. 无需迁移：旧库解出来该字段是 `undefined`，界面用 `v-if` 或默认值兜住

### 加一种条目类型（例：软件许可证）

1. `types.ts` → `ItemKind` 加 `'license'`；`KIND_META` 加标签、颜色、头像字母
2. `pages/item/item.vue` → 类型选择器加一项，加对应字段组
3. `pages/index/index.vue` → 筛选标签行会自动从 `KIND_META` 生成（若写死了列表则手动补），副标题函数加一个分支
4. 无需改加密层：字段是扁平可选的

### 换存储后端（接云端同步）

1. 实现 `StorageAdapter` 接口：`load` / `save` / `clear` / `bytes`
2. `stores/vault.ts` 里把 `localAdapter` 换成新实现
3. **冲突处理别做成自动 merge**。密码库自动合并 = 灾难。正确做法是 `rev` 不一致时保留双份，让人工确认

### 加页面

1. 新建 `src/pages/xxx/xxx.vue`
2. `src/pages.json` 的 `pages` 数组加一项（**第一项是启动页**，别插到最前面）
3. 跳转用 `uni.navigateTo({ url: '/pages/xxx/xxx' })`

---

## 九、开发约定

1. **`src/core/` 不依赖 Vue 和界面**。需要读存储就用 `storage.ts` 的接口，不要直接 `uni.getStorageSync`。
2. **密钥不落到 `string` 里**。派生出来的 KEK/DEK 一律 `Uint8Array`，用完 `wipe`。
3. **不改 KDF 参数的字段名和含义**。改了老库就解不开。要加参数只能加可选字段。
4. **加密相关的改动必须实测**：建库 → 存 3 条 → 导出 → 重新导入 → 改主密码 → 重载解锁。这五步能覆盖绝大多数回归。
5. **不动 `format: 1`**。真要改文件结构，加 `format: 2` 并写迁移分支，不要原地改。
6. **样式变量集中在 `App.vue` 的 `:root`**，页面里用 `var(--sub)` 这类变量，不要散落硬编码色值。
7. **加输入框就要加 `@input="touch"`**，表单所在页面根节点还要挂 `@click="touch"`（桌面端点输入框只有 click，没有 touchstart）。漏了会让自动锁定误杀正在填写的表单。
8. **"返回"用页面栈判断**（`getCurrentPages().length > 1` 才 `navigateBack`，否则 `reLaunch` 回首页），不要依赖 `navigateBack` 的 `fail` 回调。从 `reLaunch` 进入的页面栈只有 1 层，H5 下 `navigateBack` 既不返回也不触发 `fail`，用户会被卡在该页。

---

## 十、已知限制与路线图

### 现在做不到的

| 限制 | 影响 | 解法方向 |
|---|---|---|
| 库存在 WebView 存储里 | 清缓存/换设备即丢 | 落成本地 `.recess.json` 文件（IPC 通道已有先例） |
| 无同步 | 多设备要手动导备份 | 接 `StorageAdapter` + 服务端存加密 blob |
| 小程序不能导入备份 | 只能从桌面导入 | 小程序端做"只读快查"，编辑交给桌面 |
| 无浏览器自动填充 | 比不上 1Password 的核心体验 | 需要扩展 + native messaging，工作量最大 |
| 无应用图标 | 用 Electron 默认图标 | 放 `electron/icon.ico` + 一行配置 |
| 无代码签名 | 首次运行弹 SmartScreen | 买证书，自用可忽略 |

### 建议顺序

1. 库文件化（正确性问题，优先级最高）
2. 应用图标（10 分钟，观感收益最大）
3. 托盘 + 全局快捷键（高频入口）
4. 浏览器自动填充（工作量大，收益也最大，但可以最后做）

---

## 附录：关于 Git 身份

有人会疑惑：为什么提交记录里的作者是 `menzies17 <yl_zhoujie@foxmail.com>`，是不是程序读取了 Git 账号？

**不是**。原理很直接：

- `git init` 只在本机创建 `.git` 目录，**不联网、不需要账号、不连接任何 Git 平台**。
- `git commit` 需要作者信息，Git 按以下优先级查找 `user.name` / `user.email`：
  1. 命令行 `-c user.name=...` 临时指定
  2. 当前仓库的 `.git/config`（`git config --local`）
  3. 全局 `~/.gitconfig`（`git config --global`）
  4. 系统级配置
- 本机 `~/.gitconfig` 里本来就有这两项（早前为 Gitee/GitLab 配的），于是 Git 自动用了它。程序只是执行了 `git commit`，作者字段由 Git 自己填。
- 本仓库**没有配置远程**（`git remote -v` 为空），所以没有任何代码被推送到任何平台，"创建仓库"仅指本地。

想换作者身份：

```powershell
git config --global user.name "你的名字"
git config --global user.email "you@example.com"
# 或只对本仓库生效（去掉 --global）
```

要推到远端，需要自己先建仓并授权，那一步与本项目代码无关：

```powershell
git remote add origin https://gitee.com/你的账号/Recess.git
git push -u origin master
```
