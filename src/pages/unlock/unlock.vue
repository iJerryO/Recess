<script setup lang="ts">
import { ref, computed } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { Vault, formatRecoveryCode, normalizeRecoveryCode } from '@/core/vault'
import { KDF_LIGHT, KDF_STRONG } from '@/core/crypto'
import { localAdapter, hasVault } from '@/core/storage'
import { pullIfNewer, hasSync, pushQuiet, loadSyncConfig, saveSyncConfig, fetchRemote } from '@/core/sync'
import type { SyncConfig } from '@/core/sync'
import { setVault, getVault, destroyVault } from '@/stores/vault'
import { downloadBackup, pickBackupFile, parseBackup } from '@/core/exporter'
import { markExported } from '@/core/backup'
import { scorePassword } from '@/core/password'

const mode = ref<'create' | 'unlock' | 'recovery'>('unlock')
const pwd = ref('')
const pwd2 = ref('')
const loading = ref(false)
/** 启动时正在向云端核对版本 */
const booting = ref(true)
const error = ref('')
const recovery = ref('')
const recoveryConfirmed = ref(false)
const showRecovery = ref(false)
/** 用户输入的恢复码原文，大小写、连字符、空格都允许，提交时统一归一化 */
const recInput = ref('')

const destroySheet = ref(false)
const destroyWord = ref('')
const destroyErr = ref('')
const destroyBusy = ref(false)

onLoad(async () => {
  // 解锁前先把云端较新的版本取回来：此刻还没有解密任何内容，覆盖本地是最安全的时机。
  // 断网、令牌过期都不能挡住解锁 —— 本地这份才是能不能进门的关键。
  try {
    const outcome = await pullIfNewer()
    if (outcome === 'pulled') {
      uni.showToast({ title: '已载入云端最新版本', icon: 'none' })
    }
  } catch (e) {
    // 静默。进不去比同步失败严重得多，报错只会让人以为库坏了
  } finally {
    booting.value = false
    mode.value = hasVault() ? 'unlock' : 'create'
    // #ifdef H5
    if (mode.value === 'create') tipWechatBrowser()
    // #endif
  }
})

/**
 * 微信内置浏览器的 localStorage 和手机浏览器完全隔离。
 * 从微信里点链接建了库，第二天用 Safari 打开会是空的 —— 用户只会认为数据丢了。
 * 每台设备只提示一次，别反复打断。
 */
function tipWechatBrowser() {
  const ua = navigator.userAgent.toLowerCase()
  if (ua.indexOf('micromessenger') < 0) return
  try {
    if (uni.getStorageSync('pm.tip.wechat')) return
    uni.setStorageSync('pm.tip.wechat', 1)
  } catch {
    /* 存不进去就每次都提示，好过让他在错误的容器里建库 */
  }
  uni.showModal({
    title: '建议在浏览器里打开',
    content:
      '微信内置浏览器的存储和手机浏览器是分开的。在这里创建的密码库，以后用浏览器打开会看不到。点右上角「…」选「在浏览器打开」更稳妥。',
    showCancel: false,
    confirmText: '知道了',
  })
}

const strength = computed(() => scorePassword(pwd.value))
const showStrength = computed(() => mode.value === 'create' && pwd.value.length > 0)

/** 归一化后已输入多少位（恢复码定长 24 位，字母表 32 字符 = 120 bit） */
const recLen = computed(() => normalizeRecoveryCode(recInput.value).length)

const headText = computed(() => {
  if (mode.value === 'create') {
    return { title: '创建密码库', sub: '主密码只用于本机解密，不会上传到任何地方' }
  }
  if (mode.value === 'recovery') {
    return { title: '用恢复码解锁', sub: '输入创建库时抄下来的那串 24 位恢复码' }
  }
  return { title: '解锁密码库', sub: '输入主密码以解密你的条目' }
})

const submitText = computed(() => {
  if (booting.value) return '读取云端…'
  if (loading.value) return '计算中…'
  if (mode.value === 'create') return '创建并进入'
  if (mode.value === 'recovery') return '用恢复码进入'
  return '解锁'
})

const canSubmit = computed(() => {
  if (booting.value || loading.value) return false
  if (mode.value === 'recovery') return recLen.value === 24
  if (mode.value === 'unlock') return pwd.value.length > 0
  return pwd.value.length >= 8 && pwd.value === pwd2.value
})

const pwdMismatch = computed(
  () => mode.value === 'create' && pwd2.value.length > 0 && pwd.value !== pwd2.value
)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 小程序 JS 引擎跑 Argon2id 比原生慢一个量级，64MB 档会卡十几秒甚至 OOM，
 * 所以小程序端创建库时降到 19MB 档。参数写在库文件里，其他端打开时会照样遵守。
 */
function kdfProfile() {
  // #ifdef MP-WEIXIN
  return KDF_LIGHT
  // #endif
  // #ifndef MP-WEIXIN
  return KDF_STRONG
  // #endif
}

async function submit() {
  if (!canSubmit.value) return
  error.value = ''
  loading.value = true
  // Argon2id 是同步计算，先让 loading 渲染出来再算
  await sleep(80)

  try {
    if (mode.value === 'unlock') {
      const file = localAdapter.load()
      if (!file) throw new Error('本机没有找到密码库')
      const vault = Vault.open(file, pwd.value)
      setVault(vault)
      pwd.value = ''
      uni.reLaunch({ url: '/pages/index/index' })
    } else if (mode.value === 'recovery') {
      const file = localAdapter.load()
      if (!file) throw new Error('本机没有找到密码库')
      const vault = Vault.openWithRecovery(file, recInput.value)
      setVault(vault)
      recInput.value = ''
      uni.showToast({ title: '已用恢复码进入，请立即修改主密码', icon: 'none', duration: 2500 })
      // 直接进设置页而不是首页：恢复码用过一次就该换掉，这里是最自然的引导点
      uni.reLaunch({ url: '/pages/settings/settings' })
    } else {
      const { vault, recoveryCode } = Vault.create(pwd.value, kdfProfile())
      setVault(vault)
      localAdapter.save(vault.file)
      recovery.value = formatRecoveryCode(recoveryCode)
      backupDone.value = false
      showRecovery.value = true
      // 新建的库也要有一条上云的路，否则"电脑上建的库"在手机上永远等不到
      if (hasSync()) {
        pushQuiet().catch(() => {
          // 失败不打断创建流程，设置页可以看到同步状态并手动重试
        })
      }
    }
  } catch (e: any) {
    error.value = e && e.message ? e.message : '操作失败'
  } finally {
    loading.value = false
  }
}

function toRecovery() {
  mode.value = 'recovery'
  error.value = ''
  pwd.value = ''
  pwd2.value = ''
  recInput.value = ''
}

function toUnlock() {
  mode.value = 'unlock'
  error.value = ''
  recInput.value = ''
}

function copyRecovery() {
  uni.setClipboardData({ data: recovery.value, showToast: false })
  uni.showToast({ title: '已复制，请存到安全的地方', icon: 'none' })
}

/** 创建完库顺手把备份也导出来。没做这一步的人，换台设备就什么都没了 */
const backupDone = ref(false)

function saveBackupNow() {
  const vault = getVault()
  if (!vault) return
  downloadBackup(vault.exportJson()).then((ok) => {
    if (!ok) return
    markExported()
    backupDone.value = true
    uni.showToast({ title: '备份已保存，文件仍是密文', icon: 'none' })
  })
}

/**
 * 从备份文件恢复。
 * 换到新域名、新手机时，本机是空的；此时唯一的入口就是手里的那份 JSON。
 * 没有这个入口，用户只能先建一个空库、进设置页再导入 —— 绕且容易以为"没救了"。
 */
const importBusy = ref(false)

async function importFromFile() {
  if (importBusy.value) return
  importBusy.value = true
  try {
    const text = await pickBackupFile()
    if (!text) return
    const file = parseBackup(text)
    localAdapter.save(file)
    pwd.value = ''
    pwd2.value = ''
    error.value = ''
    mode.value = 'unlock'
    uni.showToast({
      title: `已恢复 ${file.items.length} 个条目，请输入原主密码`,
      icon: 'none',
      duration: 2500,
    })
  } catch (e: any) {
    uni.showModal({
      title: '无法恢复',
      content: e && e.message ? e.message : '备份文件无法识别',
      showCancel: false,
    })
  } finally {
    importBusy.value = false
  }
}

function openDestroy() {
  destroyWord.value = ''
  destroyErr.value = ''
  destroyBusy.value = false
  destroySheet.value = true
}

/**
 * 解锁页的逃生口：主密码和恢复码都丢了，这是唯一还能主动收场的地方。
 * 没有它，应用会永久停在这一页 —— 连"推倒重来"都做不到，只能去清应用数据。
 *
 * 这一侧没有主密码可以用来确认身份，所以门槛改成手打「销毁」两个字。
 * 它防的不是别人（进得来这一页的人本来也碰不到明文），是手抖：
 * 只是输错密码的人，不该顺手把自己的库删了。
 */
function submitDestroy() {
  if (destroyBusy.value) return
  destroyErr.value = ''
  if (destroyWord.value.trim() !== '销毁') {
    destroyErr.value = '请输入「销毁」两个字确认'
    return
  }
  destroyBusy.value = true
  const res = destroyVault()
  if (!res.ok) {
    destroyErr.value = res.reason || '销毁失败'
    destroyBusy.value = false
    return
  }
  destroySheet.value = false
  destroyWord.value = ''
  // 本页常驻，直接切到创建态：reLaunch 到自己是多余的，还会闪一下
  mode.value = 'create'
  pwd.value = ''
  pwd2.value = ''
  error.value = ''
  uni.showToast({ title: '本机密码库已销毁', icon: 'none' })
}

/**
 * 新设备第一次打开时，本地没有库 → 进不到设置页 → 也就配不了同步。
 * 这个入口就是拆那个死锁的：在解锁页直接把云端那份拉下来，再回到解锁态。
 */
const cloudSheet = ref(false)
const cloudOwner = ref('')
const cloudRepo = ref('')
const cloudToken = ref('')
const cloudErr = ref('')
const cloudBusy = ref(false)

function openCloud() {
  const cfg = loadSyncConfig()
  cloudOwner.value = cfg ? cfg.owner : 'iJerryO'
  cloudRepo.value = cfg ? cfg.repo : 'recess-sync'
  cloudToken.value = ''
  cloudErr.value = ''
  cloudSheet.value = true
}

async function submitCloud() {
  cloudErr.value = ''
  const owner = cloudOwner.value.trim()
  const repo = cloudRepo.value.trim()
  const token = cloudToken.value.trim()
  const old = loadSyncConfig()

  if (!/^[A-Za-z0-9-]+$/.test(owner)) return (cloudErr.value = '用户名只能包含字母、数字和连字符')
  if (!/^[A-Za-z0-9._-]+$/.test(repo)) return (cloudErr.value = '仓库名不合法')
  if (!token && !old) return (cloudErr.value = '请粘贴访问令牌')

  cloudBusy.value = true
  await sleep(60)
  try {
    const cfg: SyncConfig = {
      owner,
      repo,
      token: token || old!.token,
      path: 'vault.json',
      sha: '',
      syncedLocalAt: 0,
      conflict: false,
      lastSyncAt: 0,
    }
    saveSyncConfig(cfg)
    const remote = await fetchRemote(cfg)
    if (!remote || !remote.file) {
      throw new Error('云端还没有库文件，请先在已有设备上开启同步')
    }
    localAdapter.save(remote.file)
    saveSyncConfig({
      ...cfg,
      sha: remote.sha,
      syncedLocalAt: remote.file.updatedAt,
      lastSyncAt: Date.now(),
    })
    cloudSheet.value = false
    cloudToken.value = ''
    mode.value = 'unlock'
    uni.showToast({ title: '已载入，请输入主密码', icon: 'none' })
  } catch (e: any) {
    cloudErr.value = e && e.message ? e.message : '载入失败'
  } finally {
    cloudBusy.value = false
  }
}

function enterApp() {
  if (!recoveryConfirmed.value) {
    uni.showToast({ title: '请先确认已保存恢复码', icon: 'none' })
    return
  }
  uni.reLaunch({ url: '/pages/index/index' })
}
</script>

<template>
  <view class="page unlock">
    <view class="glyph">
      <view class="shackle"></view>
      <view class="body"></view>
    </view>

    <view class="head">
      <text class="big">{{ headText.title }}</text>
      <text class="sub">{{ headText.sub }}</text>
    </view>

    <view class="form">
      <!-- 恢复码模式：只有这一个输入框 -->
      <view v-if="mode === 'recovery'" class="field">
        <text class="label">恢复码</text>
        <input
          class="input mono"
          v-model="recInput"
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          placeholder-class="ph"
          confirm-type="done"
          @confirm="submit"
        />
        <text class="rec-hint">{{ recLen }}/24 · 大小写和连字符都会自动忽略</text>
      </view>

      <view v-else class="field">
        <text class="label">主密码</text>
        <input
          class="input"
          v-model="pwd"
          :password="true"
          :placeholder="mode === 'create' ? '至少 8 位，越随意越好' : '输入主密码'"
          placeholder-class="ph"
          confirm-type="done"
          @confirm="submit"
        />
        <view v-if="showStrength" class="strength">
          <view class="bar">
            <view
              class="bar-fill"
              :style="{
                width: ((strength.score + 1) / 5) * 100 + '%',
                background: strength.color,
              }"
            ></view>
          </view>
          <text class="strength-txt" :style="{ color: strength.color }">
            {{ strength.label }} · 约 {{ strength.bits }} bit
          </text>
        </view>
      </view>

      <view v-if="mode === 'create'" class="field">
        <text class="label">再输一次</text>
        <input
          class="input"
          v-model="pwd2"
          :password="true"
          placeholder="确认主密码"
          placeholder-class="ph"
          confirm-type="done"
          @confirm="submit"
        />
        <text v-if="pwdMismatch" class="err-inline">两次输入不一致</text>
      </view>

      <text v-if="error" class="err">{{ error }}</text>

      <view class="btn btn-primary" :class="{ disabled: !canSubmit }" @click="submit">
        {{ submitText }}
      </view>

      <text v-if="mode === 'unlock'" class="link" @click="toRecovery">
        忘记主密码？用恢复码解锁
      </text>
      <text v-else-if="mode === 'recovery'" class="link" @click="toUnlock">
        返回主密码解锁
      </text>

      <text v-if="mode === 'unlock'" class="link-weak" @click="openDestroy">
        主密码和恢复码都找不到了？
      </text>

      <!-- #ifdef H5 -->
      <text v-if="mode === 'create'" class="link" @click="importFromFile">
        已有备份文件？从文件恢复
      </text>
      <!-- #endif -->

      <text v-if="mode === 'create'" class="link" @click="openCloud">
        已有云端密码库？从私有仓库载入
      </text>

      <text class="foot">
        加密方式：Argon2id 派生密钥 + AES-256-GCM 逐条加密
      </text>
    </view>

    <view v-if="cloudSheet" class="mask">
      <view class="sheet card">
        <text class="sheet-title">从云端载入</text>
        <text class="sheet-desc">
          填你在电脑上配置好的同一个私有仓库。拉下来的只是密文，解它仍然需要你的主密码。
        </text>

        <view class="field">
          <text class="label">用户名</text>
          <input class="input" v-model="cloudOwner" placeholder="iJerryO" placeholder-class="ph" />
        </view>

        <view class="field">
          <text class="label">仓库名</text>
          <input class="input" v-model="cloudRepo" placeholder="recess-sync" placeholder-class="ph" />
        </view>

        <view class="field">
          <text class="label">访问令牌</text>
          <input
            class="input"
            v-model="cloudToken"
            :password="true"
            placeholder="github_pat_…"
            placeholder-class="ph"
          />
        </view>

        <text v-if="cloudErr" class="err">{{ cloudErr }}</text>

        <view class="btn btn-primary" :class="{ disabled: cloudBusy }" @click="submitCloud">
          {{ cloudBusy ? '载入中…' : '载入密码库' }}
        </view>
        <view class="btn btn-ghost cancel" @click="cloudSheet = false">取消</view>
      </view>
    </view>

    <view v-if="showRecovery" class="mask">
      <view class="sheet card">
        <text class="sheet-title">保存恢复码</text>
        <text class="sheet-desc">
          这是忘记主密码后唯一的找回方式。请抄在纸上或存进别的密码管理器，不要只放在这台设备里。
        </text>

        <view class="code">{{ recovery }}</view>

        <view class="btn btn-ghost" @click="copyRecovery">复制恢复码</view>

        <view class="btn btn-ghost backup-btn" @click="saveBackupNow">
          {{ backupDone ? '备份文件已保存' : '同时保存一份备份文件' }}
        </view>

        <text class="backup-why">
          换手机、清缓存时恢复码帮不上忙，靠的是这份备份文件。它仍是密文，放到网盘也安全。
        </text>

        <view class="check" @click="recoveryConfirmed = !recoveryConfirmed">
          <view class="box" :class="{ on: recoveryConfirmed }">
            <view v-if="recoveryConfirmed" class="tick"></view>
          </view>
          <text class="check-txt">我已经把恢复码保存在别处了</text>
        </view>

        <view class="btn btn-primary" :class="{ disabled: !recoveryConfirmed }" @click="enterApp">
          进入密码库
        </view>
      </view>
    </view>

    <view v-if="destroySheet" class="mask">
      <view class="sheet card">
        <text class="sheet-title">销毁本机密码库</text>
        <text class="sheet-desc">
          主密码和恢复码都丢了的话，本机这份数据已经无法解密 —— 销毁只是把它从磁盘上抹掉，让你能重新开始。
        </text>
        <text class="sheet-warn">
          先回去再试一次：大小写、输入法全半角、有没有多余的空格。销毁之后没有任何办法找回。
        </text>

        <view class="field">
          <text class="label">输入「销毁」两个字确认</text>
          <input
            class="input"
            v-model="destroyWord"
            placeholder="销毁"
            placeholder-class="ph"
            confirm-type="done"
            @confirm="submitDestroy"
          />
        </view>

        <text v-if="destroyErr" class="err">{{ destroyErr }}</text>

        <view class="btn btn-danger solid" :class="{ disabled: destroyBusy }" @click="submitDestroy">
          永久销毁
        </view>
        <view class="btn btn-ghost cancel" @click="destroySheet = false">取消</view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.unlock {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 15vh;
}

.glyph {
  position: relative;
  width: 64px;
  height: 64px;
  border-radius: 20px;
  background: var(--brand-soft);
  margin-bottom: 26px;
}

.shackle {
  position: absolute;
  top: 13px;
  left: 50%;
  margin-left: -8px;
  width: 16px;
  height: 13px;
  border: 3px solid var(--brand);
  border-bottom: none;
  border-radius: 8px 8px 0 0;
}

.body {
  position: absolute;
  top: 26px;
  left: 50%;
  margin-left: -13px;
  width: 26px;
  height: 21px;
  background: var(--brand);
  border-radius: 6px;
}

.head {
  text-align: center;
  margin-bottom: 28px;
}

.big {
  display: block;
  font-size: 25px;
  font-weight: 600;
  letter-spacing: -0.4px;
}

.sub {
  display: block;
  margin-top: 8px;
  font-size: 13px;
  color: var(--sub);
  line-height: 1.6;
  padding: 0 12px;
}

.form {
  width: 100%;
  max-width: 380px;
}

.strength {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 2px;
}

.bar {
  flex: 1;
  height: 4px;
  background: #e9edf4;
  border-radius: 2px;
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 2px;
  transition: width 0.2s ease;
}

.strength-txt {
  font-size: 11.5px;
}

.err {
  display: block;
  color: var(--danger);
  font-size: 13px;
  margin: -4px 0 12px;
}

.err-inline {
  color: var(--danger);
  font-size: 12px;
}

.foot {
  display: block;
  margin-top: 18px;
  text-align: center;
  font-size: 11.5px;
  color: #9aa3b0;
}

.mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(16, 19, 26, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 22px;
  z-index: 99;
}

.sheet {
  width: 100%;
  max-width: 420px;
  padding: 22px;
}

.sheet-title {
  display: block;
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 10px;
}

.sheet-desc {
  display: block;
  font-size: 13px;
  color: var(--sub);
  line-height: 1.65;
  margin-bottom: 16px;
}

.code {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 15px;
  letter-spacing: 1px;
  text-align: center;
  padding: 16px 10px;
  background: #f5f8fc;
  border: 1px dashed #cfd8e6;
  border-radius: 10px;
  word-break: break-all;
  margin-bottom: 12px;
}

.check {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 16px 0;
}

.box {
  width: 18px;
  height: 18px;
  border: 1.5px solid #c6ced9;
  border-radius: 5px;
  position: relative;
}

.box.on {
  background: var(--brand);
  border-color: var(--brand);
}

.tick {
  position: absolute;
  left: 5px;
  top: 2px;
  width: 5px;
  height: 9px;
  border: solid #fff;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.check-txt {
  font-size: 13.5px;
}

.mono {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: 1.2px;
}

/* 复制恢复码、保存备份是两件事，需要视觉间距；全局 .btn 本身不带 margin */
.backup-btn {
  margin-top: 10px;
}

.backup-why {
  display: block;
  font-size: 11.5px;
  color: #9aa3b0;
  line-height: 1.6;
  margin-top: 10px;
}

.rec-hint {
  font-size: 11.5px;
  color: #9aa3b0;
}

.link {
  display: block;
  margin-top: 16px;
  text-align: center;
  font-size: 13px;
  color: var(--brand);
}

/* 逃生入口要能看见，但不能看起来像"常规操作"：字号和颜色都压到最低一档 */
.link-weak {
  display: block;
  margin-top: 20px;
  text-align: center;
  font-size: 11.5px;
  color: #9aa3b0;
}

.sheet-warn {
  display: block;
  font-size: 12px;
  color: var(--danger);
  line-height: 1.65;
  background: #fdf0f0;
  border-radius: 8px;
  padding: 10px 12px;
  margin: -6px 0 16px;
}

.cancel {
  margin-top: 10px;
}

.ph {
  color: #aab3c0;
}
</style>
