<script setup lang="ts">
import { ref, computed } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { Vault, formatRecoveryCode } from '@/core/vault'
import { KDF_LIGHT, KDF_STRONG } from '@/core/crypto'
import { localAdapter, hasVault } from '@/core/storage'
import { setVault } from '@/stores/vault'
import { scorePassword } from '@/core/password'

const mode = ref<'create' | 'unlock'>('unlock')
const pwd = ref('')
const pwd2 = ref('')
const loading = ref(false)
const error = ref('')
const recovery = ref('')
const recoveryConfirmed = ref(false)
const showRecovery = ref(false)

onLoad(() => {
  mode.value = hasVault() ? 'unlock' : 'create'
})

const strength = computed(() => scorePassword(pwd.value))
const showStrength = computed(() => mode.value === 'create' && pwd.value.length > 0)

const canSubmit = computed(() => {
  if (loading.value) return false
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
    } else {
      const { vault, recoveryCode } = Vault.create(pwd.value, kdfProfile())
      setVault(vault)
      localAdapter.save(vault.file)
      recovery.value = formatRecoveryCode(recoveryCode)
      showRecovery.value = true
    }
  } catch (e: any) {
    error.value = e && e.message ? e.message : '操作失败'
  } finally {
    loading.value = false
  }
}

function copyRecovery() {
  uni.setClipboardData({ data: recovery.value, showToast: false })
  uni.showToast({ title: '已复制，请存到安全的地方', icon: 'none' })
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
      <text class="big">{{ mode === 'create' ? '创建密码库' : '解锁密码库' }}</text>
      <text class="sub">
        {{ mode === 'create'
          ? '主密码只用于本机解密，不会上传到任何地方'
          : '输入主密码以解密你的条目' }}
      </text>
    </view>

    <view class="form">
      <view class="field">
        <text class="label">主密码</text>
        <input
          class="input"
          v-model="pwd"
          :password="true"
          placeholder="至少 8 位，越随意越好"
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
        {{ loading ? '计算中…' : mode === 'create' ? '创建并进入' : '解锁' }}
      </view>

      <text class="foot">
        加密方式：Argon2id 派生密钥 + AES-256-GCM 逐条加密
      </text>
    </view>

    <view v-if="showRecovery" class="mask">
      <view class="sheet card">
        <text class="sheet-title">保存恢复码</text>
        <text class="sheet-desc">
          这是忘记主密码后唯一的找回方式。请抄在纸上或存进别的密码管理器，不要只放在这台设备里。
        </text>

        <view class="code">{{ recovery }}</view>

        <view class="btn btn-ghost" @click="copyRecovery">复制恢复码</view>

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

.ph {
  color: #aab3c0;
}
</style>
