<script setup lang="ts">
import { ref, computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { store, getVault, lock, refresh, touch } from '@/stores/vault'
import { KIND_META } from '@/core/types'
import type { ItemKind, VaultItem } from '@/core/types'
import { downloadBackup } from '@/core/exporter'
import { backupNotice, markExported } from '@/core/backup'

type Filter = ItemKind | 'all'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'login', label: '登录' },
  { key: 'note', label: '笔记' },
  { key: 'card', label: '银行卡' },
  { key: 'identity', label: '身份' },
]

const activeFilter = ref<Filter>('all')
const ready = ref(false)

function initial(title: string) {
  const t = (title || '').trim()
  return t ? t[0].toUpperCase() : '#'
}

function colorOf(item: VaultItem) {
  const meta = KIND_META[item.kind]
  return meta ? meta.color : '#2F6FEB'
}

// 必须依赖 store.items，否则增删改后列表不会重算
const list = computed<VaultItem[]>(() => {
  let arr = store.items
  if (activeFilter.value !== 'all') {
    arr = arr.filter((it) => it.kind === activeFilter.value)
  }
  const k = store.keyword.trim().toLowerCase()
  if (!k) return arr
  return arr.filter(
    (it) =>
      it.title.toLowerCase().includes(k) ||
      (it.username || '').toLowerCase().includes(k) ||
      (it.url || '').toLowerCase().includes(k) ||
      (it.cardNumber || '').includes(k) ||
      (it.fullName || '').includes(k) ||
      it.tags.some((t) => t.toLowerCase().includes(k))
  )
})

const countOf = computed(() => (key: Filter) =>
  key === 'all' ? store.items.length : store.items.filter((i) => i.kind === key).length
)

function subtitleOf(item: VaultItem) {
  if (item.kind === 'card') {
    const digits = (item.cardNumber || '').replace(/\s/g, '')
    if (digits.length >= 4) return `尾号 ${digits.slice(-4)}`
    return item.cardHolder || '未填卡号'
  }
  if (item.kind === 'identity') {
    return item.fullName || item.phone || item.idNumber || '身份信息'
  }
  if (item.kind === 'note') {
    const t = (item.note || '').trim()
    return t ? t.slice(0, 40) : '空白笔记'
  }
  return item.username || item.url || '无账号信息'
}

/** 备份提醒文案，空串表示不显示 */
const backupTip = ref('')

onShow(() => {
  if (!getVault()) {
    uni.reLaunch({ url: '/pages/unlock/unlock' })
    return
  }
  touch()
  refresh()
  ready.value = true
  backupTip.value = backupNotice(store.items.length)
})

/**
 * 首页直接导一份，不用再点进设置页。
 * 手机上"提醒 → 设置 → 数据 → 导出"四步，多数人做到第二步就忘了。
 */
function backupNow() {
  const vault = getVault()
  if (!vault) return
  downloadBackup(vault.exportJson()).then((ok) => {
    if (!ok) return
    markExported()
    backupTip.value = ''
    uni.showToast({ title: '备份已导出，文件仍是密文', icon: 'none' })
  })
}

function open(item: VaultItem) {
  touch()
  uni.navigateTo({ url: `/pages/item/item?id=${item.id}` })
}

function create() {
  touch()
  uni.navigateTo({ url: '/pages/item/item' })
}

function toSettings() {
  touch()
  uni.navigateTo({ url: '/pages/settings/settings' })
}

function fmt(ts: number) {
  const d = new Date(ts)
  const now = Date.now()
  if (now - ts < 86400000) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return `${d.getMonth() + 1}月${d.getDate()}日`
}
</script>

<template>
  <view class="page">
    <view class="topbar">
      <view>
        <text class="title">我的密码库</text>
        <text class="subtitle">{{ store.items.length }} 项 · 仅本机加密存储</text>
      </view>
      <view class="actions">
        <view class="chip" @click="toSettings">设置</view>
        <view class="add" @click="create">+</view>
      </view>
    </view>

    <view v-if="backupTip" class="tip">
      <text class="tip-txt">{{ backupTip }}</text>
      <text class="tip-act" @click="backupNow">备份</text>
    </view>

    <view class="search">
      <input
        class="search-input"
        v-model="store.keyword"
        placeholder="搜索标题、账号、卡号或姓名"
        placeholder-class="ph"
        confirm-type="search"
        @input="touch"
      />
    </view>

    <scroll-view class="tabs" scroll-x :show-scrollbar="false">
      <view class="tabs-inner">
        <view
          v-for="f in FILTERS"
          :key="f.key"
          class="tab"
          :class="{ on: activeFilter === f.key }"
          @click="activeFilter = f.key"
        >
          <text class="tab-txt">{{ f.label }}</text>
          <text v-if="countOf(f.key)" class="tab-count">{{ countOf(f.key) }}</text>
        </view>
      </view>
    </scroll-view>

    <view v-if="ready && list.length === 0" class="empty">
      <text class="empty-title">
        {{ store.keyword ? '没有匹配的条目' : activeFilter === 'all' ? '还没有任何条目' : '这个分类还是空的' }}
      </text>
      <text class="empty-sub">
        {{ store.keyword ? '换个关键词试试' : '点右上角的 + 添加第一条' }}
      </text>
    </view>

    <view v-else class="list card">
      <view
        v-for="item in list"
        :key="item.id"
        class="item"
        hover-class="item-hover"
        @click="open(item)"
      >
        <view class="avatar" :style="{ background: colorOf(item) }">
          <text class="avatar-txt">{{ initial(item.title) }}</text>
        </view>
        <view class="meta">
          <view class="title-line">
            <text class="item-title">{{ item.title }}</text>
            <text class="kind-tag">{{ KIND_META[item.kind] ? KIND_META[item.kind].label : '登录' }}</text>
          </view>
          <text class="item-sub">{{ subtitleOf(item) }}</text>
        </view>
        <text class="time">{{ fmt(item.updatedAt) }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.chip {
  height: 32px;
  padding: 0 12px;
  border-radius: 16px;
  background: #eef1f7;
  font-size: 13px;
  color: var(--sub);
  display: flex;
  align-items: center;
  justify-content: center;
}

.add {
  width: 32px;
  height: 32px;
  border-radius: 16px;
  background: var(--brand);
  color: #fff;
  font-size: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.search {
  margin-bottom: 10px;
}

/* 备份提醒：用低饱和的暖色，区别于蓝色的常规操作，但不至于像报错 */
.tip {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  margin-bottom: 10px;
  background: #fff8e6;
  border: 1px solid #f3e2b8;
  border-radius: 12px;
}

.tip-txt {
  flex: 1;
  font-size: 12.5px;
  line-height: 1.5;
  color: #8a6314;
}

.tip-act {
  flex-shrink: 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--brand);
}

.search-input {
  width: 100%;
  height: 42px;
  padding: 0 14px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 12px;
  font-size: 14.5px;
}

.tabs {
  width: 100%;
  white-space: nowrap;
  margin-bottom: 12px;
}

.tabs-inner {
  display: flex;
  gap: 8px;
}

.tab {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border-radius: 15px;
  background: #fff;
  border: 1px solid var(--line);
  flex-shrink: 0;
}

.tab.on {
  background: var(--brand-soft);
  border-color: #c9dcfb;
}

.tab-txt {
  font-size: 13px;
  color: var(--text);
}

.tab.on .tab-txt {
  color: var(--brand);
  font-weight: 500;
}

.tab-count {
  font-size: 11px;
  color: #9aa3b0;
}

.tab.on .tab-count {
  color: var(--brand);
}

.list {
  overflow: hidden;
}

.item {
  display: flex;
  align-items: center;
  padding: 13px 16px;
  border-bottom: 1px solid #f0f3f8;
}

.item:last-child {
  border-bottom: none;
}

.item-hover {
  background: #f7f9fc;
}

.avatar {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-right: 12px;
  flex-shrink: 0;
}

.avatar-txt {
  color: #fff;
  font-size: 16px;
  font-weight: 600;
}

.meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.item-title {
  font-size: 15px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kind-tag {
  font-size: 10.5px;
  color: #9aa3b0;
  background: #f2f5f9;
  border-radius: 5px;
  padding: 1px 5px;
  flex-shrink: 0;
}

.item-sub {
  font-size: 12.5px;
  color: var(--sub);
  margin-top: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.time {
  font-size: 11.5px;
  color: #aab3c0;
  margin-left: 10px;
  flex-shrink: 0;
}

.empty {
  padding: 70px 20px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.empty-title {
  font-size: 15px;
  font-weight: 500;
  color: var(--text);
}

.empty-sub {
  margin-top: 8px;
  font-size: 13px;
  color: var(--sub);
}

.ph {
  color: #aab3c0;
}
</style>
