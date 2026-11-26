<script setup lang="ts">
import { ref, computed } from 'vue'
import { getVault, persist, lock, store, saveSettings, touch, destroyVault } from '@/stores/vault'
import { downloadBackup, pickBackupFile, parseBackup } from '@/core/exporter'
import { Vault } from '@/core/vault'
import { localAdapter } from '@/core/storage'
import { scorePassword } from '@/core/password'

const pwdSheet = ref(false)
const oldPwd = ref('')
const newPwd = ref('')
const newPwd2 = ref('')
const pwdErr = ref('')
const pwdBusy = ref(false)

const lockPicker = ref(false)

const destroySheet = ref(false)
const destroyPwd = ref('')
const destroyErr = ref('')
const destroyBusy = ref(false)

const LOCK_OPTIONS = [
  { label: '1 分钟', ms: 60 * 1000 },
  { label: '5 分钟', ms: 5 * 60 * 1000 },
  { label: '15 分钟', ms: 15 * 60 * 1000 },
  { label: '30 分钟', ms: 30 * 60 * 1000 },
  { label: '1 小时', ms: 60 * 60 * 1000 },
]

const lockLabel = computed(() => {
  const hit = LOCK_OPTIONS.find((o) => o.ms === store.autoLockMs)
  return hit ? hit.label : `${Math.round(store.autoLockMs / 60000)} 分钟`
})

const itemCount = computed(() => store.items.length)

const sizeText = computed(() => {
  const b = localAdapter.bytes()
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / 1024 / 1024).toFixed(2)} MB`
})

const newStrength = computed(() => scorePassword(newPwd.value))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function back() {
  // 用页面栈判断，不能依赖 navigateBack 的 fail 回调：
  // 从解锁页 reLaunch 过来时栈里只有本页，H5 下 navigateBack 既不返回也不报错，
  // 用户会被卡在设置页出不去。
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.reLaunch({ url: '/pages/index/index' })
  }
}

function doExport() {
  const vault = getVault()
  if (!vault) return
  persist()
  downloadBackup(vault.exportJson())
  uni.showToast({ title: '备份已导出，文件仍是密文', icon: 'none' })
}

async function doImport() {
  const text = await pickBackupFile()
  if (!text) return
  try {
    const file = parseBackup(text)
    uni.showModal({
      title: '覆盖当前密码库？',
      content: `这个备份包含 ${file.items.length} 个条目。导入后当前库会被替换，且需要用它原本的主密码解锁。`,
      confirmText: '覆盖',
      confirmColor: '#d64545',
      success: (res) => {
        if (!res.confirm) return
        try {
          localAdapter.save(file)
        } catch (e) {
          uni.showToast({ title: '写入失败，备份未能导入', icon: 'none' })
          return
        }
        lock()
        uni.reLaunch({ url: '/pages/unlock/unlock' })
      },
    })
  } catch (e: any) {
    uni.showToast({ title: e.message || '备份文件无法识别', icon: 'none' })
  }
}

function openPwdSheet() {
  oldPwd.value = ''
  newPwd.value = ''
  newPwd2.value = ''
  pwdErr.value = ''
  pwdSheet.value = true
}

async function submitPwd() {
  pwdErr.value = ''
  if (!oldPwd.value) return (pwdErr.value = '请输入当前主密码')
  if (newPwd.value.length < 8) return (pwdErr.value = '新密码至少 8 位')
  if (newPwd.value !== newPwd2.value) return (pwdErr.value = '两次输入不一致')
  if (newPwd.value === oldPwd.value) return (pwdErr.value = '新密码不能和原密码相同')

  pwdBusy.value = true
  await sleep(80)
  try {
    const vault = getVault()
    if (!vault) throw new Error('库已锁定')
    // 只验证原密码：能解开 wrappedKey 才算对。这里不构造临时 Vault 实例，
    // 那种写法会把 DEK 和全量明文留在内存里等 GC。
    if (!Vault.verifyPassword(vault.file, oldPwd.value)) throw new Error('原密码不正确')
    vault.changePassword(newPwd.value)
    if (!persist()) {
      // 内存里的钥匙已换、磁盘上还是旧的：必须讲清楚，否则用户会以为改成功了
      throw new Error('新密码未能写入本机存储，重启后请仍用原密码解锁')
    }
    pwdSheet.value = false
    uni.showToast({ title: '主密码已更新', icon: 'none' })
  } catch (e: any) {
    pwdErr.value = e && e.message === '主密码不正确' ? '原密码不正确' : e.message || '修改失败'
  } finally {
    pwdBusy.value = false
  }
}

function pickLock(opt: { label: string; ms: number }) {
  store.autoLockMs = opt.ms
  saveSettings()
  lockPicker.value = false
}

function doLock() {
  lock()
  uni.reLaunch({ url: '/pages/unlock/unlock' })
}

function openDestroy() {
  destroyPwd.value = ''
  destroyErr.value = ''
  destroyBusy.value = false
  destroySheet.value = true
}

/**
 * 销毁前要求输主密码，而不是只弹一个"确定吗"。
 * 弹框确认挡不住误触，也挡不住别人趁电脑没锁屏一把清空 —— 主密码才证明是本人。
 */
async function submitDestroy() {
  if (destroyBusy.value) return
  destroyErr.value = ''
  if (!destroyPwd.value) return (destroyErr.value = '请输入主密码确认身份')
  const vault = getVault()
  if (!vault) return (destroyErr.value = '库已锁定，请重新解锁后再试')

  destroyBusy.value = true
  await sleep(80)
  try {
    if (!Vault.verifyPassword(vault.file, destroyPwd.value)) {
      throw new Error('主密码不正确')
    }
    const res = destroyVault()
    if (!res.ok) throw new Error(res.reason || '销毁失败')
    destroyPwd.value = ''
    destroySheet.value = false
    // 先给反馈再跳：销毁成功后落地页会变成"创建密码库"，没有提示的话
    // 用户分不清是操作成功还是应用崩了
    uni.showToast({ title: '本机密码库已销毁', icon: 'none' })
    setTimeout(() => uni.reLaunch({ url: '/pages/unlock/unlock' }), 900)
  } catch (e: any) {
    destroyErr.value = e && e.message ? e.message : '销毁失败'
    destroyBusy.value = false
  }
}
</script>

<template>
  <view class="page">
    <view class="topbar">
      <view class="back" @click="back">
        <text class="back-arrow">‹</text>
        <text class="back-txt">返回</text>
      </view>
      <text class="top-title">设置</text>
      <view class="back"></view>
    </view>

    <text class="group-title">安全</text>
    <view class="group card">
      <view class="entry" hover-class="entry-hover" @click="openPwdSheet">
        <text class="entry-label">修改主密码</text>
        <text class="arrow">›</text>
      </view>
      <view class="entry" hover-class="entry-hover" @click="lockPicker = true">
        <text class="entry-label">无操作自动锁定</text>
        <view class="row">
          <text class="entry-value">{{ lockLabel }}</text>
          <text class="arrow">›</text>
        </view>
      </view>
    </view>

    <text class="group-title">数据</text>
    <view class="group card">
      <view class="entry" hover-class="entry-hover" @click="doExport">
        <text class="entry-label">导出加密备份</text>
        <view class="row">
          <text class="entry-value">{{ itemCount }} 项</text>
          <text class="arrow">›</text>
        </view>
      </view>
      <!-- #ifdef H5 -->
      <view class="entry" hover-class="entry-hover" @click="doImport">
        <text class="entry-label">从备份恢复</text>
        <text class="arrow">›</text>
      </view>
      <!-- #endif -->
      <view class="entry">
        <text class="entry-label">占用空间</text>
        <text class="entry-value">{{ sizeText }}</text>
      </view>
    </view>

    <text class="group-title">关于</text>
    <view class="group card about">
      <text class="about-line">加密：Argon2id 派生密钥，AES-256-GCM 逐条加密</text>
      <text class="about-line">主密码与恢复码都不离开本机，当前版本无云端同步</text>
      <text class="about-line">导出的备份文件仍为密文，可以直接放进网盘</text>
      <text class="about-line">忘记主密码时，只能用创建时保存的恢复码解锁</text>
    </view>

    <view class="btn btn-danger lock-btn" @click="doLock">立即锁定</view>

    <view class="danger-zone">
      <text class="danger-link" @click="openDestroy">销毁本机密码库</text>
      <text class="danger-hint">删除本机全部数据，不可撤销</text>
    </view>

    <view v-if="destroySheet" class="mask">
      <view class="sheet card">
        <text class="sheet-title">销毁本机密码库</text>
        <text class="sheet-desc">
          将永久删除本机存储的 {{ itemCount }} 个条目，之后无法再解锁。已经导出的备份文件不受影响，但重新导入时要用它原本的主密码。
        </text>

        <view v-if="itemCount > 0" class="backup-hint" hover-class="entry-hover" @click="doExport">
          <text class="backup-hint-txt">还没有备份？先导出一份加密备份 ›</text>
        </view>

        <view class="field">
          <text class="label">输入主密码确认</text>
          <input
            class="input"
            v-model="destroyPwd"
            :password="true"
            placeholder="主密码"
            placeholder-class="ph"
            @input="touch"
          />
        </view>

        <text v-if="destroyErr" class="err">{{ destroyErr }}</text>

        <view class="btn btn-danger solid" :class="{ disabled: destroyBusy }" @click="submitDestroy">
          {{ destroyBusy ? '正在销毁…' : '永久销毁' }}
        </view>
        <view class="btn btn-ghost cancel" @click="destroySheet = false">取消</view>
      </view>
    </view>

    <view v-if="pwdSheet" class="mask">
      <view class="sheet card">
        <text class="sheet-title">修改主密码</text>
        <text class="sheet-desc">
          只会重新包装数据密钥，条目内容不重新加密，几毫秒完成。恢复码继续有效。
        </text>

        <view class="field">
          <text class="label">当前主密码</text>
          <input
            class="input"
            v-model="oldPwd"
            :password="true"
            placeholder="原密码"
            placeholder-class="ph"
            @input="touch"
          />
        </view>

        <view class="field">
          <text class="label">新主密码</text>
          <input
            class="input"
            v-model="newPwd"
            :password="true"
            placeholder="至少 8 位"
            placeholder-class="ph"
            @input="touch"
          />
          <view v-if="newPwd" class="strength">
            <view class="bar">
              <view
                class="bar-fill"
                :style="{ width: ((newStrength.score + 1) / 5) * 100 + '%', background: newStrength.color }"
              ></view>
            </view>
            <text class="strength-txt" :style="{ color: newStrength.color }">{{ newStrength.label }}</text>
          </view>
        </view>

        <view class="field">
          <text class="label">再输一次</text>
          <input
            class="input"
            v-model="newPwd2"
            :password="true"
            placeholder="确认新密码"
            placeholder-class="ph"
            @input="touch"
          />
        </view>

        <text v-if="pwdErr" class="err">{{ pwdErr }}</text>

        <view class="btn btn-primary" :class="{ disabled: pwdBusy }" @click="submitPwd">
          {{ pwdBusy ? '处理中…' : '确认修改' }}
        </view>
        <view class="btn btn-ghost cancel" @click="pwdSheet = false">取消</view>
      </view>
    </view>

    <view v-if="lockPicker" class="mask">
      <view class="sheet card">
        <text class="sheet-title">无操作多久后锁定</text>
        <view
          v-for="opt in LOCK_OPTIONS"
          :key="opt.ms"
          class="opt"
          hover-class="entry-hover"
          @click="pickLock(opt)"
        >
          <text class="opt-label">{{ opt.label }}</text>
          <text v-if="opt.ms === store.autoLockMs" class="opt-check">✓</text>
        </view>
        <view class="btn btn-ghost cancel" @click="lockPicker = false">取消</view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.back {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 64px;
}

.back-arrow {
  font-size: 22px;
  color: var(--sub);
  line-height: 1;
}

.back-txt {
  font-size: 14px;
  color: var(--sub);
}

.top-title {
  font-size: 16px;
  font-weight: 500;
}

.group-title {
  display: block;
  font-size: 12px;
  color: var(--sub);
  padding: 16px 4px 8px;
}

.group {
  overflow: hidden;
}

.entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 15px 16px;
  border-bottom: 1px solid #f0f3f8;
}

.entry:last-child {
  border-bottom: none;
}

.entry-hover {
  background: #f7f9fc;
}

.entry-label {
  font-size: 15px;
}

.entry-value {
  font-size: 13px;
  color: var(--sub);
}

.arrow {
  font-size: 17px;
  color: #c2cad6;
  margin-left: 6px;
}

.row {
  display: flex;
  align-items: center;
}

.about {
  padding: 15px 16px;
}

.about-line {
  display: block;
  font-size: 12.5px;
  color: var(--sub);
  line-height: 1.85;
}

.lock-btn {
  margin-top: 22px;
}

.danger-zone {
  margin-top: 30px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.danger-link {
  font-size: 13.5px;
  color: var(--danger);
  padding: 6px 12px;
}

.danger-hint {
  font-size: 11.5px;
  color: #98a1af;
}

.backup-hint {
  margin: -4px 0 14px;
  padding: 9px 12px;
  background: var(--brand-soft);
  border-radius: 8px;
}

.backup-hint-txt {
  font-size: 12.5px;
  color: var(--brand);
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
  font-size: 17px;
  font-weight: 600;
  margin-bottom: 9px;
}

.sheet-desc {
  display: block;
  font-size: 12.5px;
  color: var(--sub);
  line-height: 1.65;
  margin-bottom: 16px;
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

.cancel {
  margin-top: 10px;
}

.opt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 4px;
  border-bottom: 1px solid #f0f3f8;
}

.opt-label {
  font-size: 15px;
}

.opt-check {
  font-size: 15px;
  color: var(--brand);
  font-weight: 600;
}

.ph {
  color: #aab3c0;
}
</style>
