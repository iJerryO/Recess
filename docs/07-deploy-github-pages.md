# 07 部署到 GitHub Pages（手机浏览器访问）

目标：把 H5 产物发布成一个公网链接，手机浏览器打开、添加到主屏幕，像 App 一样用。

**成本 0，不需要服务器、域名、备案。** 库内容仍然是密文，Pages 上只有静态文件和你的库（如果手动导入过）——不过库存在浏览器 localStorage 里，服务端根本没有数据。

---

## 0. 前置结论（先看清楚再动手）

> **Gitee 与 GitHub 是两套独立账号，用户名互不相干。** 项目现在的 `origin` 是 `git@gitee.com:menzies17/Recess.git`，这里的 `menzies17` 只是 Gitee 的路径。GitHub 上叫什么由你注册时决定，两边同名不同名都可以。

**为什么不能干脆留在 Gitee**：Gitee Pages 已于 **2024 年 5 月下线**，官方在反馈区明确回复"由于不可抗原因，Pages 服务已经下线，暂无具体计划再次上线"（更早的铺垫是 2022 年 1 月起对非企业用户停止免费 Pages）。至今官方帮助中心的功能对比表里还标着 ✅，所以网上大量"2026 最新教程"仍在教怎么用它——这条路已经堵死，别浪费时间。

**备选 EdgeOne Pages 的问题**：腾讯云 EdgeOne Pages 免费、不限流量、支持 GitHub/Gitee 仓库导入、国内节点快，看起来是最优解。但它的免费默认域名（`*.edgeone.app` / `*.edgeone.run`）**预览链接只有 3 小时有效期**，要长期访问必须绑定自己的域名，而绑定中国大陆节点域名必须 **ICP 备案**。没有域名和备案的情况下，它撑不起"手机随时打开"这个需求。

所以结论没变：**要"零成本 + 永久链接 + 不用备案"，只有 GitHub Pages 一个选项。**

| 事项 | 情况 |
|---|---|
| 远程仓库情况 | 当前只有 Gitee：`git@gitee.com:menzies17/Recess.git`，**还没有 GitHub 仓库**，也没有 GitHub 账号信息 |
| 免费版 Pages 要求 | 仓库必须是 **Public**，私有仓库的 Pages 需要付费计划 |
| 代码可见性 | 仓库公开 = 源码公开。本项目不含任何密钥，但要有这个心理准备 |
| 路径适配 | 已就绪。`src/manifest.json` 里 `router.mode=hash`、`router.base=./`，产物全是相对路径，不需要改任何配置 |
| 国内可达性 | `github.io` 时通时不通。密码库低频访问能接受，但不要指望它稳定 |

关键点：**`dist` 在 `.gitignore` 里**，所以不要走"把构建产物提交到 gh-pages 分支"的老办法。用 GitHub Actions 构建 + 部署，源码和产物彻底分开。

---

## 1. 建仓库

> 没有 GitHub 账号就先注册：<https://github.com/signup>，只要邮箱（QQ 邮箱也行）+ 8 位邮件验证码，不需要手机号。国内直连有时卡在人机验证，多试几次或换个网络环境；实在不行用 Watt Toolkit（原 Steam++）给 `github.com` 做本地加速。

1. 打开 <https://github.com/new>
2. Repository name 填 `Recess`
3. 选 **Public**
4. **不要**勾选 "Add a README"、`.gitignore`、license（保持空仓库，否则首次 push 会冲突）

仓库地址就是 `https://github.com/<GitHub 用户名>/Recess` —— 这里的用户名是你在 GitHub 上注册的那个，**和 Gitee 的 `menzies17` 没有关系**。

---

## 2. 认证：优先走 HTTPS（本机已验证可用）

**本机已装 Git Credential Manager 2.9.0，`credential.helper = manager`。** 这意味着走 HTTPS 时 `git push` 会自动弹出浏览器窗口让你登录 GitHub，授权一次之后凭据存进 Windows 凭据管理器，以后不用再输。

这是目前最省事的路：**不用配 SSH、不用生成 PAT**。

```bash
git remote add github https://github.com/<GitHub 用户名>/Recess.git
```

第一次 push 时浏览器会弹窗，点「Authorize」即可。

> 如果不想弹窗、想走 SSH：本机 `~/.ssh/id_ed25519` 存在（注释是 "Gitee SSH Key"），但没登记到 GitHub（`ssh -T git@github.com` 报 `Permission denied (publickey)`）。把 `cat ~/.ssh/id_ed25519.pub` 的输出粘到 <https://github.com/settings/keys> → New SSH key 即可，然后把远程地址换成 `git@github.com:<用户名>/Recess.git`。

---

## 3. 加远程并推送

Gitee 的 `origin` 保留不动，另加一个 `github`：

```bash
cd E:/Work/Uni/Recess
git remote add github https://github.com/<GitHub 用户名>/Recess.git
git push -u github master
```

**注意：GitHub 不会在 push 时自动创建仓库**，必须先在第 1 步把空仓库建好，否则 push 会报 `Repository not found`。

推送成功后确认一下：

```bash
git remote -v
git log --oneline -1
```

---

## 4. 打开 Pages

仓库 → **Settings** → 左侧 **Pages** → Build and deployment 的 Source 选 **GitHub Actions**（不要选 Deploy from a branch）。

这一步必须先做。否则 Actions 里的 `deploy-pages` 会报 `Get Pages site failed` / `Not Found`。

推送后进 **Actions** 标签，会看到 `Deploy H5 to GitHub Pages` 在跑：

- 绿勾：访问 `https://<你的用户名>.github.io/Recess/`
- 红叉：往下看第 6 节

首次部署要 1～3 分钟，域名生效可能再多等一两分钟。

---

## 5. 工作流做了什么

文件：`.github/workflows/deploy-h5.yml`

```
checkout → setup-node 20（带 npm 缓存）→ npm ci → npm run build:h5
→ touch dist/build/h5/.nojekyll → upload-pages-artifact → deploy-pages
```

三个细节不是可选项：

1. **`.nojekyll` 必须加。** uni-app 产出的 `assets/_plugin-vue_export-helper.*.js` 以下划线开头，GitHub Pages 默认走 Jekyll，会**静默丢弃**下划线开头的文件，结果就是页面白屏、控制台 404。工作流里用 `touch` 生成空文件解决。
2. **`ELECTRON_SKIP_BINARY_DOWNLOAD=1`。** `electron` 在 devDependencies 里，CI 里根本用不到，不跳过就要白下 ~100MB。
3. **`permissions: pages: write, id-token: write`。** 缺了 `deploy-pages` 会 403。

`concurrency` 里设了 `cancel-in-progress`，连续 push 不会堆积部署。

---

## 6. 常见报错

| 现象 | 原因 | 处理 |
|---|---|---|
| `Get Pages site failed` | Pages 的 Source 还是 "Deploy from a branch" | Settings → Pages 改成 GitHub Actions，重跑 |
| `Resource not accessible by integration` | 缺 `permissions` | 检查工作流顶部三行 permissions 是否被改掉 |
| 页面白屏、`assets/xxx.js` 404 | 缺 `.nojekyll`，下划线文件被 Jekyll 丢了 | 确认工作流里有 `touch dist/build/h5/.nojekyll`，并确认产物里确实有该文件 |
| 打开是 README 而不是应用 | Pages 指向了分支根目录 | 同上，Source 必须切到 GitHub Actions |
| `npm ci` 失败 | `package-lock.json` 与 `package.json` 不一致 | 本地跑一次 `npm install` 提交新的 lock 文件 |
| 部署成功但样式错乱 | `base` 被别人改成了 `/` | `src/manifest.json` 里 `h5.router.base` 必须是 `"./"` |

---

## 7. 日常更新

改完代码：

```bash
git add -A && git commit -m "说明" && git push github master
```

推上去自动重新构建部署，不用本地打包。

本地想先验证：

```bash
npm run build:h5
npx serve dist/build/h5 -l 5000
```

注意 `npx serve` 起的是根路径服务，和 Pages 的子路径 `/Recess/` 不完全等价。真要模拟子路径，把产物拷到 `public/Recess/` 下再起服务。

---

## 8. 手机端使用

1. 手机浏览器打开 `https://<你的用户名>.github.io/Recess/`
2. iOS Safari：分享 → **添加到主屏幕**；Android Chrome：菜单 → **添加到主屏幕**
3. 添加后是全屏无地址栏，和 App 观感接近
4. **库不会自动同步**：手机上看到的是浏览器自己那份 localStorage，是空的。要拿数据只有两条路：
   - 手动导入备份（桌面端导出 → 微信传文件 → 手机上打开页面选文件导入）
   - 以后接云端存储（见 docs 里跨端同步的讨论）

最后提醒一句：**Pages 是纯静态托管，没有后端**。所以它解决的是"手机能打开这个应用"，不解决"手机和电脑共用一份库"。后者需要额外的存储通道，别指望这一步能顺手带出来。

---

## 9. 本次实际执行记录（2026-11-27）

| 项目 | 结果 |
|---|---|
| 仓库 | <https://github.com/iJerryO/Recess>，Public，默认分支 `main` |
| 推送方式 | `git push -u github master:main`（本地分支叫 master，远端默认分支是 main，用 `master:main` 一次对齐，避免远端默认分支空着） |
| 认证 | Git Credential Manager 走 HTTPS，浏览器授权一次即可，未配 SSH |
| Pages 来源 | POST `/repos/{owner}/{repo}/pages` 时带 `{"build_type":"workflow"}`，等价于在页面上选 GitHub Actions |
| 访问地址 | <https://ijerryo.github.io/Recess/> |
| 验证 | 首页 200/835B；`assets/*.js`、`*.css` 全部 200；`.nojekyll` 存在 |

**踩坑记录**：`github.com` 在部分国内网络会被 SNI 层拦截（DNS 解析正常、`api.github.com` 通、`github.com:443` 超时或 502），此时 `git push` 必失败，且浏览器打不开。遇到这种情况先确认 `api.github.com` 是否可达——可通则说明是 SNI 拦截而非 DNS 污染，需要挂加速器，改 hosts 没用。

相关提交：`99a7946`（工作流+文档）、`05c307d`（忽略发布目录）、本次（补充执行记录）。
