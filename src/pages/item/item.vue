<script setup lang="ts">
import { ref, computed } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { getVault, persist, refresh, touch } from '@/stores/vault'
import { copySecret } from '@/core/clipboard'
import { generatePassword } from '@/core/password'
import type { ItemKind } from '@/core/types'

const editingId = ref('')
const title = ref('')
const username = ref('')
const password = ref('')
const url = ref('')
const note = ref('')
const kind = ref<ItemKind>('login')
const showPwd = ref(false)
const ready = ref(false)

const isEdit = computed(() => !!editingId.value)

onLoad((q: any) => {
  const vault = getVault()
  if (!vault) {
    uni.reLaunch({ url: '/pages/unlock/unlock' })
    return
  }
  if (q && q.id) {
    const item = vault.find(q.id)
    if (item) {
      editingId.value = item.id
      title.value = item.title
      username.value = item.username || ''
      password.value = item.password || ''
      url.value = item.url || ''
      note.value = item.note || ''
      kind.value = item.kind || 'login'
    }
  }
  ready.value = true
})

function back() {
  uni.navigateBack({
    fail: () => uni.reLaunch({ url: '/pages/index/index' }),
  })
}

function save() {
  const vault = getVault()
  if (!vault) return
  touch()
  vault.upsert({
    id: editingId.value || undefined,
    kind: kind.value,
    title: title.value.trim() || '未命名',
    username: username.value,
    password: password.value,
    url: url.value,
    note: note.value,
  })
  persist()
  refresh()
  uni.showToast({ title: '已保存', icon: 'none' })
  setTimeout(back, 260)
}

function remove() {
  uni.showModal({
    title: '删除条目',
    content: `「${title.value || '未命名'}」删除后无法恢复，确定吗？`,
    confirmColor: '#d64545',
    success: (res) => {
      if (!res.confirm) return
      const vault = getVault()
      if (!vault) return
      vault.remove(editingId.value)
      persist()
      refresh()
      back()
    },
  })
}

function gen() {
  password.value = generatePassword({ length: 20 })
  showPwd.value = true
  uni.showToast({ title: '已生成 20 位强密码', icon: 'none' })
}

function copy(text: string, label: string) {
  if (!text) return
  touch()
  copySecret(text, label === '密码' ? 25000 : 0)
}

const kindLabel = computed(() => (isEdit.value ? '编辑条目' : '新建条目'))
</script>

<template>
  <view class="page">
    <view class="topbar">
      <view class="back" @click="back">
        <text class="back-arrow">‹</text>
        <text class="back-txt">返回</text>
      </view>
      <text class="top-title">{{ kindLabel }}</text>
      <view class="save-btn" @click="save">保存</view>
    </view>

    <view class="card form-card">
      <view class="field">
        <text class="label">标题</text>
        <input class="input" v-model="title" placeholder="例如：阿里云控制台" placeholder-class="ph" />
      </view>

      <view class="field">
        <text class="label">账号 / 用户名</text>
        <view class="input-row">
          <input class="input flex" v-model="username" placeholder="登录名或邮箱" placeholder-class="ph" />
          <view class="mini" @click="copy(username, '账号')">复制</view>
        </view>
      </view>

      <view class="field">
        <text class="label">密码</text>
        <view class="input-row">
          <input
            class="input flex mono"
            v-model="password"
            :password="!showPwd"
            placeholder="点右侧生成一个"
            placeholder-class="ph"
          />
          <view class="mini" @click="showPwd = !showPwd">{{ showPwd ? '隐藏' : '显示' }}</view>
        </view>
        <view class="actions-line">
          <view class="mini wide" @click="gen">生成强密码</view>
          <view class="mini wide" @click="copy(password, '密码')">复制密码</view>
        </view>
      </view>

      <view class="field">
        <text class="label">网址</text>
        <input class="input" v-model="url" placeholder="https://" placeholder-class="ph" />
      </view>

      <view class="field no-mb">
        <text class="label">备注</text>
        <textarea
          class="textarea"
          v-model="note"
          placeholder="密保问题、恢复码、额外信息…"
          placeholder-class="ph"
          :maxlength="-1"
        />
      </view>
    </view>

    <view v-if="isEdit" class="btn btn-danger delete" @click="remove">删除这个条目</view>

    <text class="foot">改动会在本机重新加密后写入，不经过网络</text>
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

.save-btn {
  width: 64px;
  text-align: right;
  font-size: 14.5px;
  font-weight: 500;
  color: var(--brand);
}

.form-card {
  padding: 18px 16px 6px;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.flex {
  flex: 1;
  min-width: 0;
}

.mono {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: 0.5px;
}

.mini {
  flex-shrink: 0;
  height: 34px;
  line-height: 34px;
  padding: 0 12px;
  border-radius: 9px;
  background: #eef2f8;
  color: #48536b;
  font-size: 12.5px;
}

.wide {
  flex: 1;
  text-align: center;
}

.actions-line {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.textarea {
  width: 100%;
  height: 96px;
  padding: 12px 14px;
  background: #f7f9fc;
  border: 1px solid var(--line);
  border-radius: 11px;
  font-size: 14px;
  line-height: 1.6;
}

.no-mb {
  margin-bottom: 12px;
}

.delete {
  margin-top: 16px;
}

.foot {
  display: block;
  margin-top: 16px;
  text-align: center;
  font-size: 11.5px;
  color: #9aa3b0;
}

.ph {
  color: #aab3c0;
}
</style>
