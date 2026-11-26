<script setup lang="ts">
import { ref, computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { store, getVault, lock, refresh, touch } from '@/stores/vault'
import type { VaultItem } from '@/core/types'

const PALETTE = ['#2F6FEB', '#3E9E6F', '#C07A2B', '#8B5CF6', '#D4537E', '#0E8C9E']

function color(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

function initial(title: string) {
  const t = (title || '').trim()
  return t ? t[0].toUpperCase() : '#'
}

// 必须依赖 store.items，否则增删改后列表不会重算
const list = computed<VaultItem[]>(() => {
  const k = store.keyword.trim().toLowerCase()
  if (!k) return store.items
  return store.items.filter(
    (it) =>
      it.title.toLowerCase().includes(k) ||
      (it.username || '').toLowerCase().includes(k) ||
      (it.url || '').toLowerCase().includes(k) ||
      it.tags.some((t) => t.toLowerCase().includes(k))
  )
})

const ready = ref(false)

onShow(() => {
  if (!getVault()) {
    uni.reLaunch({ url: '/pages/unlock/unlock' })
    return
  }
  touch()
  refresh()
  ready.value = true
})

function open(item: VaultItem) {
  touch()
  uni.navigateTo({ url: `/pages/item/item?id=${item.id}` })
}

function create() {
  touch()
  uni.navigateTo({ url: '/pages/item/item' })
}

function doLock() {
  lock()
  uni.reLaunch({ url: '/pages/unlock/unlock' })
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
        <text class="title">所有条目</text>
        <text class="subtitle">{{ store.items.length }} 项 · 仅本机加密存储</text>
      </view>
      <view class="actions">
        <view class="chip" @click="doLock">锁定</view>
        <view class="add" @click="create">+</view>
      </view>
    </view>

    <view class="search">
      <input
        class="search-input"
        v-model="store.keyword"
        placeholder="搜索标题、账号或网址"
        placeholder-class="ph"
        confirm-type="search"
      />
    </view>

    <view v-if="ready && list.length === 0" class="empty">
      <text class="empty-title">{{ store.keyword ? '没有匹配的条目' : '还没有任何条目' }}</text>
      <text class="empty-sub">
        {{ store.keyword ? '换个关键词试试' : '点右上角的 + 添加第一条密码' }}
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
        <view class="avatar" :style="{ background: color(item.id) }">
          <text class="avatar-txt">{{ initial(item.title) }}</text>
        </view>
        <view class="meta">
          <text class="item-title">{{ item.title }}</text>
          <text class="item-sub">{{ item.username || item.url || '无账号信息' }}</text>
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
  margin-bottom: 14px;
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

.item-title {
  font-size: 15px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  padding: 80px 20px;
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
