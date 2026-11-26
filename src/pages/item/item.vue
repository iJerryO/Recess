<script setup lang="ts">
import { ref, computed } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { getVault, persist, refresh, touch } from '@/stores/vault'
import { copySecret } from '@/core/clipboard'
import { generatePassword } from '@/core/password'
import { KIND_META } from '@/core/types'
import type { ItemKind } from '@/core/types'

const editingId = ref('')
const kind = ref<ItemKind>('login')
const title = ref('')
const note = ref('')
const showPwd = ref(false)

// login
const username = ref('')
const password = ref('')
const url = ref('')

// card
const cardNumber = ref('')
const cardHolder = ref('')
const expiry = ref('')
const cvv = ref('')

// identity
const fullName = ref('')
const idNumber = ref('')
const phone = ref('')
const email = ref('')

const ready = ref(false)

const KINDS = (['login', 'note', 'card', 'identity'] as ItemKind[]).map((k) => ({
  key: k,
  label: KIND_META[k].label,
  color: KIND_META[k].color,
}))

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
      kind.value = item.kind || 'login'
      title.value = item.title
      note.value = item.note || ''
      username.value = item.username || ''
      password.value = item.password || ''
      url.value = item.url || ''
      cardNumber.value = item.cardNumber || ''
      cardHolder.value = item.cardHolder || ''
      expiry.value = item.expiry || ''
      cvv.value = item.cvv || ''
      fullName.value = item.fullName || ''
      idNumber.value = item.idNumber || ''
      phone.value = item.phone || ''
      email.value = item.email || ''
    }
  } else if (q && q.kind) {
    kind.value = q.kind
  }
  ready.value = true
})

const kindLabel = computed(() => (isEdit.value ? '编辑条目' : '新建条目'))

function back() {
  // 同 settings：靠页面栈判断，不依赖 navigateBack 的 fail 回调
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.reLaunch({ url: '/pages/index/index' })
  }
}

function save() {
  const vault = getVault()
  if (!vault) return
  touch()
  vault.upsert({
    id: editingId.value || undefined,
    kind: kind.value,
    title: title.value.trim() || '未命名',
    note: note.value,
    username: username.value,
    password: password.value,
    url: url.value,
    cardNumber: cardNumber.value,
    cardHolder: cardHolder.value,
    expiry: expiry.value,
    cvv: cvv.value,
    fullName: fullName.value,
    idNumber: idNumber.value,
    phone: phone.value,
    email: email.value,
  })
  if (!persist()) {
    refresh()
    uni.showToast({ title: '写入失败，改动只在内存里，请先导出备份', icon: 'none' })
    return
  }
  refresh()
  uni.showToast({ title: '已保存', icon: 'none' })
  setTimeout(back, 280)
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
      if (!persist()) {
        uni.showToast({ title: '删除未写入磁盘，请重试', icon: 'none' })
        return
      }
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
</script>

<template>
  <!-- 根节点兜住"点了哪个字段都算在操作"：鼠标点击（桌面）和手指点按（移动端）都算 -->
  <view class="page" @touchstart="touch" @click="touch">
    <view class="topbar">
      <view class="back" @click="back">
        <text class="back-arrow">‹</text>
        <text class="back-txt">返回</text>
      </view>
      <text class="top-title">{{ kindLabel }}</text>
      <view class="save-btn" @click="save">保存</view>
    </view>

    <view class="kinds">
      <view
        v-for="k in KINDS"
        :key="k.key"
        class="kind"
        :class="{ on: kind === k.key }"
        @click="kind = k.key"
      >
        <text class="kind-txt" :style="{ color: kind === k.key ? k.color : '' }">{{ k.label }}</text>
      </view>
    </view>

    <view class="card form-card">
      <view class="field">
        <text class="label">标题</text>
        <input
          class="input"
          v-model="title"
          placeholder="给它起个认得出的名字"
          placeholder-class="ph"
          @input="touch"
        />
      </view>

      <!-- 登录 -->
      <template v-if="kind === 'login'">
        <view class="field">
          <text class="label">账号 / 用户名</text>
          <view class="input-row">
            <input
              class="input flex"
              v-model="username"
              placeholder="登录名或邮箱"
              placeholder-class="ph"
              @input="touch"
            />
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
              placeholder="点下方生成一个"
              placeholder-class="ph"
              @input="touch"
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
          <input class="input" v-model="url" placeholder="https://" placeholder-class="ph" @input="touch" />
        </view>
      </template>

      <!-- 银行卡 -->
      <template v-else-if="kind === 'card'">
        <view class="field">
          <text class="label">卡号</text>
          <view class="input-row">
            <input
              class="input flex mono"
              v-model="cardNumber"
              placeholder="6222 0000 0000 0000"
              placeholder-class="ph"
              @input="touch"
            />
            <view class="mini" @click="copy(cardNumber.replace(/\s/g, ''), '卡号')">复制</view>
          </view>
        </view>
        <view class="field">
          <text class="label">持卡人</text>
          <input class="input" v-model="cardHolder" placeholder="姓名" placeholder-class="ph" @input="touch" />
        </view>
        <view class="two-col">
          <view class="field col">
            <text class="label">有效期</text>
            <input class="input mono" v-model="expiry" placeholder="MM/YY" placeholder-class="ph" @input="touch" />
          </view>
          <view class="field col">
            <text class="label">CVV</text>
            <input
              class="input mono"
              v-model="cvv"
              :password="true"
              placeholder="后三位"
              placeholder-class="ph"
              @input="touch"
            />
          </view>
        </view>
      </template>

      <!-- 身份信息 -->
      <template v-else-if="kind === 'identity'">
        <view class="field">
          <text class="label">姓名</text>
          <input class="input" v-model="fullName" placeholder="真实姓名" placeholder-class="ph" @input="touch" />
        </view>
        <view class="field">
          <text class="label">证件号</text>
          <view class="input-row">
            <input
              class="input flex mono"
              v-model="idNumber"
              placeholder="身份证 / 护照号"
              placeholder-class="ph"
              @input="touch"
            />
            <view class="mini" @click="copy(idNumber, '证件号')">复制</view>
          </view>
        </view>
        <view class="field">
          <text class="label">手机号</text>
          <input
            class="input mono"
            v-model="phone"
            type="number"
            placeholder="11 位手机号"
            placeholder-class="ph"
            @input="touch"
          />
        </view>
        <view class="field">
          <text class="label">邮箱</text>
          <input class="input" v-model="email" placeholder="常用邮箱" placeholder-class="ph" @input="touch" />
        </view>
      </template>

      <view class="field no-mb">
        <text class="label">{{ kind === 'note' ? '内容' : '备注' }}</text>
        <textarea
          class="textarea"
          :class="{ tall: kind === 'note' }"
          v-model="note"
          :placeholder="kind === 'note' ? '写点什么，只有你能看到' : '密保问题、恢复码、额外信息…'"
          placeholder-class="ph"
          :maxlength="-1"
          @input="touch"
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

.kinds {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.kind {
  flex: 1;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px;
}

.kind.on {
  background: #fff;
  border-color: var(--brand);
  border-width: 1.5px;
}

.kind-txt {
  font-size: 13.5px;
  color: var(--sub);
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

.two-col {
  display: flex;
  gap: 10px;
}

.col {
  flex: 1;
  min-width: 0;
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

.textarea.tall {
  height: 200px;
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
