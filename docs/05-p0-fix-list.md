# P0 修复清单

> 四个问题的共同点：**不是"体验不好"，而是"数据会没"或"承诺的功能根本不存在"**。
> 建议按 1 → 4 → 3 → 2 的顺序做，前三个都是几十行以内的小改动，第 2 个要动界面。

| # | 问题 | 影响面 | 改动文件 | 预估 | 状态 |
|---|---|---|---|---|---|
| P0-1 | 桌面端每次启动都是空库 | 桌面端全部数据 | `electron/main.js` | 5 行 | ✅ 已修 |
| P0-2 | 恢复码解锁入口不存在 | 唯一的数据保险 | `pages/unlock/unlock.vue` | 中 | ✅ 已修 |
| P0-3 | 自动锁定可被绕过 / 误锁丢表单 | 安全 + 编辑体验 | `App.vue`、`stores/vault.ts`、`pages/item/item.vue` | 中 | ✅ 已修 |
| P0-4 | 落盘失败仍提示"已保存" | 静默丢改动 | `stores/vault.ts`、`pages/item/item.vue` | 10 行 | ✅ 已修 |

---

## P0-1 桌面端每次启动都是空库

### 现状

`electron/main.js:82` 用 `listen(0)` 让系统随机分配端口，`main.js:169` 再用这个端口加载页面：

```js
staticServer.listen(0, '127.0.0.1', () => resolve(staticServer.address().port))
await mainWindow.loadURL(`http://127.0.0.1:${port}/`)
```

### 为什么这是致命问题

localStorage / IndexedDB 按 **origin（协议 + 主机 + 端口）** 隔离，端口参与 origin 计算。随机端口 = 每次启动都是新 origin = 读到空存储。

已实测确认（临时脚本起两个端口，同一 userData）：

```
PORT_A=55529  PORT_B=55530
SAME_PORT_READ=written-on-55529
OTHER_PORT_READ=null          ← 换端口就是空存储
```

**后果**：用户建库、存 100 条、关掉应用、再打开 → `hasVault()` 为 false → 界面回到「创建密码库」。旧数据还躺在 `%APPDATA%\Recess\Local Storage` 里，但应用永远不会再去读它。用户唯一能做的理解是"这软件吃数据"。

### 改法

固定端口。**关键点：端口被占用时绝不能"自动换个端口"** —— 换了 origin 又变，等于把 bug 换成偶发版。宁可报错退出。

```js
const APP_PORT = 41900 // 固定端口：origin 必须稳定，localStorage 才认得出是同一个站

function startStaticServer() {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(path.join(H5_ROOT, 'index.html'))) {
      reject(new Error('未找到 H5 构建产物，请先执行 npm run build:h5'))
      return
    }

    staticServer = http.createServer(/* 保持不变 */)

    staticServer.once('error', (e) => {
      // 占用时不换端口：换端口 = 换 origin = 用户看到空库
      reject(
        new Error(
          `本地端口 ${APP_PORT} 被占用（${e.code}）。请关闭占用该端口的程序后重新启动，` +
            `不要改用其他端口，否则历史数据将无法读取。`
        )
      )
    })
    staticServer.listen(APP_PORT, '127.0.0.1', () => resolve(APP_PORT))
  })
}
```

`createWindow()` 里 `const port = await startStaticServer()` 之后可简化成 `await mainWindow.loadURL(\`http://127.0.0.1:${APP_PORT}/\`)`。

### 验收

1. `npm run desktop:run` → 建库 → 存 3 条 → 关闭窗口
2. 再次 `npm run desktop:run` → **应直接停在解锁页**，不出现「创建密码库」
3. 输入主密码 → 3 条都在
4. 检查 `%APPDATA%\Recess\Local Storage\leveldb` 里只出现一个 `http://127.0.0.1:41900` 的 origin

### 备注

- 只影响桌面端，H5（localhost:5173 或固定域名）和小程序不受影响。
- 修好之前产生的实验数据可以丢弃，不必做迁移。
- 这只是止血。真正的解法是文档里已有的「库文件化」：IPC 读写 `%APPDATA%\Recess\vault.recess.json`，从此存储与 origin 无关，顺带解决"清缓存丢库"。

---

## P0-2 恢复码解锁入口不存在

### 现状

`core/vault.ts:92` 写了 `Vault.openWithRecovery`，但全项目**没有任何调用点**（已 grep 确认）。`pages/unlock/unlock.vue` 只有主密码输入框。

而 `docs/04-user-guide.md` 第 64 行和 179 行两次告诉用户「点『用恢复码解锁』」。**文档描述了一个不存在的按钮。**

### 后果

用户忘记主密码 → 翻文档 → 找那个按钮 → 找不到 → 恢复码变废纸 → 数据永久消失。这比"没有恢复码"更糟：它给了虚假的安全感。

### 改法

`mode` 从两态扩成三态，加一个入口 + 一段分支。

```ts
const mode = ref<'create' | 'unlock' | 'recovery'>('unlock')
const recInput = ref('')

const canSubmit = computed(() => {
  if (loading.value) return false
  if (mode.value === 'recovery') return normalizeRecoveryCode(recInput.value).length === 24
  if (mode.value === 'unlock') return pwd.value.length > 0
  return pwd.value.length >= 8 && pwd.value === pwd2.value
})

async function submitRecovery() {
  if (!canSubmit.value) return
  error.value = ''
  loading.value = true
  await sleep(80)
  try {
    const file = localAdapter.load()
    if (!file) throw new Error('本机没有找到密码库')
    const vault = Vault.openWithRecovery(file, recInput.value)
    setVault(vault)
    uni.showToast({ title: '已用恢复码进入，请立即修改主密码', icon: 'none' })
    // 进设置页而不是首页：引导用户马上改密，恢复码用过一次就该换掉
    uni.reLaunch({ url: '/pages/settings/settings' })
  } catch (e: any) {
    error.value = e && e.message ? e.message : '恢复码校验失败'
  } finally {
    loading.value = false
  }
}
```

模板里在「解锁」按钮下方加一行切换：

```html
<text v-if="mode === 'unlock'" class="link" @click="mode = 'recovery'; error = ''">
  忘记主密码？用恢复码解锁
</text>
<text v-else-if="mode === 'recovery'" class="link" @click="mode = 'unlock'; error = ''">
  返回主密码解锁
</text>
```

`mode === 'recovery'` 时展示单个输入框，`v-model="recInput"`，placeholder 写 `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`，并在 `@input` 里做归一化回显：

```ts
function onRecInput(e: any) {
  const raw = normalizeRecoveryCode(e.detail.value).slice(0, 24)
  recInput.value = raw ? formatRecoveryCode(raw) : ''
}
```

`formatRecoveryCode` / `normalizeRecoveryCode` 已在 `core/vault.ts` 导出，直接 import 即可 —— 大小写、连字符、空格都会自动忽略。

### 顺带要补的两件事

1. **创建页的恢复码不能事后查看**：用户没抄就直接进了库，之后再也看不到那串码。至少设置页加一条「重置恢复码」（用当前主密码派生的 KEK 重新包裹 DEK）。
2. 文档 04 里的截图/描述要跟实际界面对齐，别再出现"文档有、界面无"。

### 验收

1. 建库记下恢复码 → 锁定 → 解锁页点「忘记主密码？用恢复码解锁」
2. 故意输错 → 提示「恢复码不正确」，不崩
3. 输入正确（小写、带空格也应通过）→ 进入设置页 → 能正常读到全部条目
4. 用恢复码进库后改主密码 → 重启 → 新主密码可解锁

---

## P0-3 自动锁定可被绕过 / 误锁丢表单

### 现状 A：切后台不锁

`App.vue:11-13`

```js
onShow(() => {
  touch()   // ← 每次回到前台都无条件续期
})
```

切到后台 8 小时再回来，`lastActive` 被重置成"现在"，锁定计时从零开始。**自动锁定对"离开座位"这个最典型的场景完全失效**，而这恰好是密码库最该防的场景。

### 现状 B：编辑中被踢出，表单全丢

`stores/vault.ts:53` 的 15 秒轮询只看 `lastActive`，而 `lastActive` 只在 `touch()` 时更新；`pages/item/item.vue` 里除了 `save()` 和 `copy()`，**输入过程中从不 touch**。用户在 item 页认真填 5 分钟 → 被 `reLaunch` 到解锁页 → 刚写的一整条记录消失。

### 改法

**1）`stores/vault.ts` 增加前后台检查，替代无条件 touch**

```ts
/** 回到前台时调用：超时就锁，而不是无脑续期 */
export function resumeCheck() {
  if (!instance) return
  if (Date.now() - store.lastActive > store.autoLockMs) {
    lock()
    uni.reLaunch({ url: '/pages/unlock/unlock' })
  }
}
```

**2）`App.vue` 改调用**

```js
onLaunch(() => {
  loadSettings()
  startAutoLock()
  touch()          // 首次启动初始化 lastActive，保留
})

onShow(() => {
  resumeCheck()    // 前后台切换时判断，不再无条件续期
})
```

（`App.onShow` 只在应用级前后台切换时触发，页面间跳转不会触发，所以不会误锁。）

**3）`pages/item/item.vue` 输入即续期**

根节点挂一次，覆盖"点了哪个字段都算在操作"：

```html
<view class="page" @touchstart="touch">
```

再给 `input` / `textarea` 加 `@input="touch"`，覆盖"手不离键盘连续打字"：

```html
<input class="input" v-model="title" @input="touch" ... />
<textarea class="textarea" v-model="note" @input="touch" ... />
```

（都要加，不能只加根节点 —— `touchstart` 只在点击时触发，长段落连续输入中间不点屏幕。）

### 验收

1. 自动锁定设 1 分钟 → 解锁进入 → 静置 1 分钟 → 应自动回到解锁页
2. 自动锁定设 1 分钟 → 在 item 页连续打字 3 分钟 → **不应被踢出**，保存后数据完整
3. 桌面端：锁定后最小化 5 分钟再恢复窗口 → 应要求重新解锁
4. 小程序：切到微信聊天 5 分钟再切回 → 应要求重新解锁（此前不会）

---

## P0-4 落盘失败仍提示「已保存」

### 现状

`stores/vault.ts:35-37`

```ts
export function persist() {
  if (instance) localAdapter.save(instance.file)
}
```

`uni.setStorageSync` 在配额满（H5 约 5MB）或写入被拒时会抛异常。异常一路向上冒，而 `item.vue:103` 已经先弹了提示：

```ts
persist()
refresh()
uni.showToast({ title: '已保存', icon: 'none' })
```

结果：内存里有、磁盘上没有、界面说保存成功。用户关掉应用后这条记录蒸发，且没有任何线索。

### 改法

`persist()` 吃掉异常并返回结果，由调用方决定怎么提示：

```ts
export function persist(): boolean {
  if (!instance) return false
  try {
    localAdapter.save(instance.file)
    return true
  } catch (e) {
    console.error('[vault] 写入本地存储失败', e)
    return false
  }
}
```

`item.vue` 的 `save()`：

```ts
if (!persist()) {
  uni.showToast({ title: '写入失败：空间可能已满，请先导出备份', icon: 'none' })
  return // 不跳走，让用户有机会去设置页导出
}
refresh()
uni.showToast({ title: '已保存', icon: 'none' })
```

`settings.vue` 的 `submitPwd()` 同理：改密后 `persist()` 返回 false 时必须提示「新密码未能写入，重启后请用旧密码解锁」，否则用户会以为改成功了，下次打不开库。

### 验收

1. 正常路径回归：新建 / 编辑 / 删除各一次 → 重启后改动都在
2. 构造失败：H5 里塞满 localStorage（或 DevTools 里 `Storage.prototype.setItem` 抛错）→ 保存时出现明确报错，且页面不跳转
3. 改密 + 落盘失败 → 提示明确，不显示「主密码已更新」

---

## 执行顺序与边界

| 顺序 | 项 | 理由 |
|---|---|---|
| 1 | P0-1 固定端口 | 5 行，且不做这个，后面的修复都没法验证（重启就空库） |
| 2 | P0-4 persist 兜底 | 10 行，独立，防止修其它问题时掩盖写盘异常 |
| 3 | P0-3 自动锁定 | 改 3 个文件，需真机验证小程序 |
| 4 | P0-2 恢复码入口 | 动界面，工作量最大，但依赖最少的代码分支 |

**不在本清单内但相邻的风险**（修完 P0 再处理）：

- ~~没有清库 / 重置入口（`localAdapter.clear` 是死代码）→ 主密码和恢复码双丢时应用永久卡死。~~ ✅ 已补：设置页「销毁本机密码库」（主密码确认）+ 解锁页「主密码和恢复码都找不到了？」（输入「销毁」确认）。见文末追加记录。
- 首启无「从备份恢复」入口，新机器只能先建空库再导入覆盖。P0-2 的 `recovery` 模式可顺手复用成 `restore` 模式。
- ~~`parseBackup` 不校验 kdf 参数范围，`m` 给个几百 MB 就 OOM。~~ ✅ 已修：`assertKdf()` 在派生密钥前校验 m/t/p 与盐值长度，导入与解锁两条路径都过这一关。

---

## 修复记录（2026-11-26）

### P0-1

`electron/main.js` 新增 `APP_PORT = 41900`，`startStaticServer()` 改为固定端口监听；端口占用时 `reject` 并给出"不要改用其他端口"的明确提示。

实测（playwright-core 驱动真实 Electron，独立 userData）：

```
[1] 首次启动 → 创建密码库页面 OK
[4] 3 条已保存，列表显示 3 项 OK
[5] 页面 origin = http://127.0.0.1:41900
[6] 重启后停在解锁页（没有要求重新建库）OK
[7] origin 与首次启动一致 OK
[8] 解锁后 3 条完整 OK
RESULT: PASS
```

### P0-4

`persist()` 改为返回 `boolean`（内部 catch + `console.error`）；`item.vue` 的保存/删除、`settings.vue` 的改密/导入都改为检查返回值并给出具体提示。

实测（在渲染进程里让 `Storage.prototype.setItem` 抛 `QuotaExceededError`）：

```
[2] 出现「写入失败」提示 = true
[3] 误报「已保存」 = false
[4] 仍停留在编辑页 = true
RESULT: PASS
```

### P0-3

- `stores/vault.ts`：抽出 `isExpired()` / `lockAndGo()`，新增 `resumeCheck()`；轮询与前后台检查共用同一判定。
- `App.vue`：`onShow` 从 `touch()` 改为 `resumeCheck()`。
- `item.vue`：根节点 `@touchstart` + `@click`（桌面鼠标只有 click），13 个 `input`/`textarea` 全部加 `@input="touch"`。
- 顺带补上 `index.vue` 搜索框和 `settings.vue` 改密表单的 `@input="touch"`——同一类误锁，成本几乎为零。

实测（阈值调到 1 分钟，playwright-core 驱动真实 Electron）：

```
[A] 连续输入 70 秒后仍在编辑页 = true（期望 true）
[B] 静置 80 秒后已锁定 = true（期望 true）
[C] 切后台 80 秒回来已锁定 = true（期望 true）
RESULT: PASS
```

C 用 `BrowserWindow.minimize()` / `restore()` 模拟切后台，验证的是"最小化再恢复会触发 App.onShow → resumeCheck → 锁"这条链。

### P0-2

- `unlock.vue`：`mode` 扩成 `create | unlock | recovery` 三态，底部加「忘记主密码？用恢复码解锁」；恢复码输入框实时显示 `12/24`，提交时才归一化（不在输入过程中改写内容，避免光标跳动）。
- 恢复码正确后 `reLaunch` 到**设置页**，引导立刻改主密码。
- 修了一个连带 bug：`settings.vue` / `item.vue` 的返回依赖 `navigateBack` 的 `fail` 回调，而 `reLaunch` 过来的页面栈只有 1 层，H5 下既不返回也不回调 —— 用户会被卡在设置页。改为用 `getCurrentPages().length` 判断。
- 文档：`04-user-guide.md` 里的按钮名对齐成实际文案；`03-development.md` 补「返回用页面栈判断」的开发约定。

实测（playwright-core 驱动真实 Electron，全链路）：

```
[1] 解锁页有「用恢复码解锁」入口 OK
[2] 切到恢复码模式 OK
[3] 错误恢复码报错 = true，仍在恢复码页 = true
[4] 恢复码解锁成功，已进入设置页 OK
[5] 恢复码进库后 3 条完整 OK
[6] 改密成功提示 = true
[7] 旧密码被拒绝 = true
[8] 新密码解锁成功，3 条完整 OK
[9] 改密后恢复码仍然有效 OK
RESULT: PASS
```

第 9 条是最该验的一条：恢复码走独立盐、包的是同一个 DEK，所以改主密码不该让它失效 —— 实测确实有效。

### 追加：销毁本机密码库（相邻风险第 1 条）

P0 四条修完后，还留着一条会让人彻底绝望的路径：主密码和恢复码都丢了，应用就永久停在解锁页，连"重来一次"都做不到。补了两个入口。

**`core/vault.ts`** 新增 `Vault.verifyPassword(file, pwd): boolean` —— 只验密码，不构造 Vault 实例。顺带把 `settings.vue` 改密时的旧写法（`Vault.open(vault.file, oldPwd)` 只为验证密码）换掉了：那个临时实例带着 DEK 和全量明文缓存，没人会 `lock()` 它，只能等 GC。

**`stores/vault.ts`** 新增 `destroyVault(): {ok, reason?}`。顺序是**先清磁盘 + 回读确认为空，再清内存**：

```ts
localAdapter.clear()
if (localAdapter.load() !== null) return { ok: false, reason: '本机存储未能清除，请重试' }
lock()
```

反过来的话，一旦 clear 没真生效，界面显示"已销毁"、内存也空了，磁盘上的库还在 —— 下次启动它自己冒出来。`removeStorageSync` 不保证真删掉（被打断、键不对都静默失败），所以必须回读一次。

**两个入口，门槛不同**：

| 位置 | 前提 | 门槛 | 为什么 |
|---|---|---|---|
| 设置页底部 | 已解锁 | 输入主密码 | 防误触，也防别人趁电脑没锁屏一把清空 |
| 解锁页底部「主密码和恢复码都找不到了？」 | 进不去 | 手打「销毁」两字 | 这一侧没有主密码可用，门槛改成"确认你知道自己在干什么" |

解锁页那个入口文案刻意压低（11.5px、灰色）——能找到，但不像常用按钮。

设置页的弹层里还有一行「还没有备份？先导出一份加密备份」，没备份的用户可以先导出再回来，不用退出重进。

实测（playwright-core 驱动真实 Electron，两轮连续通过）：

```
[1] 建库 + 2 个条目 OK
[2] 设置页有「销毁本机密码库」入口 OK
[3] 错误主密码被拒绝，弹层未关闭 OK — 主密码不正确
[4] 取消销毁后库完好，仍是 2 项 OK
[5] 销毁后落地页 = 创建密码库 OK
[6] 重启后仍是创建密码库 —— 磁盘已清空 OK    ← 核心
[7] 重建密码库 OK（条目 0 项）
[8] 重启停在解锁页 OK
[9] 解锁页有「主密码和恢复码都找不到了？」入口 OK
[10] 确认词不对被拒绝 OK — 请输入「销毁」两个字确认
[11] 确认词正确 → 切到创建态 OK
[12] 重启后仍是创建密码库 OK
RESULT: PASS
```

第 4 条和第 10 条是为了确认"拒绝"是真的拒绝：输错密码 / 输错确认词时，库必须一点没动。

### 已知残留

锁定是 `reLaunch`，item 页未保存的草稿会随页面销毁。这是安全优先的取舍（锁定时不该先弹窗问"要不要保存"），但值得在后续版本考虑：锁定前把未保存表单暂存为内存草稿，重新解锁时提示恢复。

### 遗留

- 验证脚本与测试用 userData 留在 `.tmp-e2e/`（已加入 `.gitignore`），确认无误后可整个删除；后续若要回归这套流程，建议正式落成 `test/` 下的脚本。
- `npx vue-tsc --noEmit` 现在 **0 错误**（顺手补了 `env.d.ts` 里 `wx` 的最小声明、把 `stores/vault.ts` 的 `Vault` 改成 `import type`）。这一项从"4 个既有报错"变成干净基线，以后类型检查报红就是新问题。
