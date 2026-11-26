<script setup lang="ts">
import { onLaunch, onShow } from '@dcloudio/uni-app'
import { loadSettings, startAutoLock, touch, resumeCheck } from '@/stores/vault'

onLaunch(() => {
  loadSettings()
  startAutoLock()
  touch() // 冷启动先把计时起点定下来
})

/**
 * 只做检查，不无条件续期。
 * 这里以前是 touch()：切后台多久回来都不会锁，自动锁定对"离开座位"完全失效。
 * App.onShow 只在应用级前后台切换时触发，页面间跳转不会走到这里，不会误锁。
 */
onShow(() => {
  resumeCheck()
})
</script>

<style>
page {
  --bg: #f4f6fa;
  --surface: #ffffff;
  --line: #e7ebf2;
  --text: #16191f;
  --sub: #6b7482;
  --brand: #2f6feb;
  --brand-soft: #edf3fe;
  --danger: #d64545;
  --radius: 14px;

  background: var(--bg);
  color: var(--text);
  font-size: 15px;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  -webkit-font-smoothing: antialiased;
}

view,
text,
input,
textarea,
image {
  box-sizing: border-box;
}

.page {
  max-width: 600px;
  margin: 0 auto;
  min-height: 100vh;
  padding: 0 18px 32px;
  padding-top: env(safe-area-inset-top);
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 0 14px;
}

.title {
  display: block;
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.3px;
}

.subtitle {
  display: block;
  font-size: 13px;
  color: var(--sub);
  margin-top: 4px;
}

.card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-bottom: 14px;
}

.label {
  font-size: 12.5px;
  color: var(--sub);
  font-weight: 500;
}

.input {
  width: 100%;
  height: 46px;
  padding: 0 14px;
  background: #f7f9fc;
  border: 1px solid var(--line);
  border-radius: 11px;
  font-size: 15px;
  color: var(--text);
}

.btn {
  height: 48px;
  line-height: 48px;
  text-align: center;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 500;
}

.btn-primary {
  background: var(--brand);
  color: #fff;
}

.btn-primary.disabled,
.btn-danger.disabled {
  opacity: 0.45;
}

.btn-ghost {
  background: #f0f3f8;
  color: var(--text);
}

.btn-danger {
  background: #fdf0f0;
  color: var(--danger);
}

/* 销毁这类不可撤销的操作才用实心红：浅红是"可以点，但要知道有风险"，
   实心红是"点下去就没有回头路"，两者不该长得一样 */
.btn-danger.solid {
  background: var(--danger);
  color: #fff;
}

.row {
  display: flex;
  align-items: center;
}

.empty {
  padding: 70px 20px;
  text-align: center;
  color: var(--sub);
  font-size: 14px;
}

.hint {
  font-size: 12px;
  color: var(--sub);
  line-height: 1.6;
}
</style>
