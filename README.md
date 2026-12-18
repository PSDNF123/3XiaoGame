# 我在修仙界开小卖铺 · Android 独立 APP 工程

本项目已完成前端渲染性能优化，并基于 **Capacitor 6** 封装为 Android 独立 APP，内置 **GitHub Releases 自动构建** 与 **APP 内自动检查更新 / 国内镜像下载 / 原生拉起安装**。

---

## 一、已完成的性能优化（解决网页端卡顿）

1. **消除局内 HUD 60Hz 暴力重绘**（`www/dist/bundle.js`）：原版 `updateHUD` 每帧重建倒计时、连击与事件栏的 `innerHTML` 与 `<img>` 节点；现已全面加入脏值缓存，仅在数值变化时更新 DOM。
2. **消除店铺大厅 300 次/秒强制重排**（`www/dist/bundle.js`）：原版 `syncNpcElement` 在每个 NPC 写入 `left/bottom` 后立即读取 `clientWidth/clientHeight` 造成高频 Layout Thrashing；现已缓存舞台尺寸（350ms 节流检测缩放）并对 NPC 样式增加脏值检查。
3. **非局内停跑收银动画 & WebGL 调优**：在封面/大厅界面跳过局内 `updateCheckoutAnimations`；Phaser 启用 `powerPreference: "high-performance"` 与轻量 `LINEAR` mipmap。
4. **移动 WebView CSS 渲染降载**（`www/index.html`）：移除全屏 `backdrop-filter: blur()` 模糊滤镜与高频动画精灵/粒子上的 `filter: drop-shadow`；隐藏层自动暂停所有 CSS 动画；为 HUD 与大厅添加 `contain: layout style` 隔离重排范围。
5. **Android 原生层优化**（`MainActivity.java` & `AndroidManifest.xml`）：开启硬件加速、沉浸式全屏、锁定竖屏、WebView 硬件渲染层与双击返回键防误触退出。

---

## 二、目录结构

- `www/`：完整独立静态游戏包（也可直接上传国内静态托管部署）
  - `www/index.html`：游戏入口（本地存档垫片 + 性能优化 CSS + 更新弹窗）
  - `www/app-meta.js`：当前版本号与 GitHub 仓库配置
  - `www/updater.js`：启动自动检查更新、多镜像回退拉取 `version.json`、进度条与原生安装调度
- `android/`：Capacitor 原生 Android Gradle 工程
  - `ApkUpdaterPlugin.java`：原生后台下载 APK（支持多镜像自动切换、实时进度事件、ZIP/APK 魔数与 SHA-256 校验、系统安装未知应用权限引导、FileProvider 拉起安装器）
- `.github/workflows/android-release.yml`：GitHub Actions 自动打包 Release APK 并更新 `version.json`
- `scripts/sync-version.mjs`：同步 `package.json`、`www/app-meta.js`、`android/app/build.gradle` 三处版本号
- `scripts/gen-keystore.ps1`：一键生成永久发布签名证书及 GitHub Secrets 配置指引

---

## 三、本地预览

- 双击 `start_server.bat`，或运行：
  ```bash
  py serve.py 8080 --open
  ```

---

## 四、上传 GitHub 并启用云端自动出 APK + 自动更新

### 第 1 步：在 GitHub 新建仓库
在 GitHub 创建一个公开仓库（例如 `你的用户名/xianxia-shop-app`，**公开仓库才能让 APP 免 Token 检查更新与直链下载 APK**）。

### 第 2 步：修改仓库名并推送代码
编辑 `www/app-meta.js`，把 `githubOwner` 和 `githubRepo` 改成你的 GitHub 用户名与仓库名，然后在本目录执行：

```bash
git init -b main
git add .
git commit -m "feat: initial android app with perf optimization and auto-updater"
git remote add origin https://github.com/<你的用户名>/<你的仓库名>.git
git push -u origin main
```

### 第 3 步（强烈推荐）：配置永久签名证书
为了保证后续发新版本时，手机可以直接**覆盖安装（不丢存档）**，建议在第一次正式发版前生成固定签名证书：
1. 在本目录运行：
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/gen-keystore.ps1
   ```
2. 按脚本提示，在 GitHub 仓库页面打开 **Settings → Secrets and variables → Actions → New repository secret**，填入以下 4 个 Secrets：
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`

> 若暂不配置 Secrets，GitHub Actions 仍会回退到调试签名完成构建，可用于首次快速试装。

### 第 4 步：打 Tag 一键云端打包 & 推送更新
每次更新游戏后，只需打一个版本标签并推送：

```bash
git tag v1.0.0 -m "首发版：前端渲染优化 + 离线存档 + 自动检查更新"
git push origin v1.0.0
```

GitHub Actions 会自动在 2–3 分钟内完成：
1. 自动同步版本号与仓库地址到前端和 Android 工程；
2. 云端编译签名的 `XianxiaShop-v1.0.0.apk`；
3. 自动发布到 **GitHub Releases**（可在手机上扫码或直接下载安装）；
4. 自动提交最新的 `version.json` 到 `main` 分支。

以后发布 `v1.0.1` 时，旧版本 APP 启动 3 秒后（或在「设置 → 检查更新」中点击）会自动弹出更新提示，点击「立即下载并更新」即可通过国内加速镜像下载并一键拉起系统安装器完成覆盖升级！
