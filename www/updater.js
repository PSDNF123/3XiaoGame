(function () {
  "use strict";

  var SKIP_VERSION_KEY = "xianxia_shop_updater_skip_ver";
  var FETCH_TIMEOUT_MS = 8500;

  var meta = window.XIANXIA_APP_META || {
    version: "1.0.0",
    versionCode: 10000,
    githubOwner: "",
    githubRepo: "",
    githubBranch: "main",
    mirrorPrefixes: ["https://ghfast.top/"]
  };

  var state = {
    currentVersion: meta.version || "1.0.0",
    currentVersionCode: Number(meta.versionCode) || 10000,
    isNativeAndroid: false,
    checking: false,
    downloading: false,
    latestInfo: null,
    progressListenerHandle: null
  };

  function getNativeUpdater() {
    try {
      var cap = window.Capacitor;
      if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
        if (cap.Plugins && cap.Plugins.ApkUpdater) {
          return cap.Plugins.ApkUpdater;
        }
      }
    } catch (_e) {
    }
    return null;
  }

  function parseVersionParts(v) {
    return String(v || "0.0.0")
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map(function (n) {
        var parsed = parseInt(n, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });
  }

  function compareSemver(a, b) {
    var pa = parseVersionParts(a);
    var pb = parseVersionParts(b);
    var len = Math.max(pa.length, pb.length, 3);
    for (var i = 0; i < len; i++) {
      var na = pa[i] || 0;
      var nb = pb[i] || 0;
      if (na !== nb) return na > nb ? 1 : -1;
    }
    return 0;
  }

  function isNewerRelease(remote) {
    if (!remote || !remote.version) return false;
    var cmp = compareSemver(remote.version, state.currentVersion);
    if (cmp > 0) return true;
    if (cmp === 0 && Number(remote.versionCode) > state.currentVersionCode) return true;
    return false;
  }

  function formatBytes(bytes) {
    var b = Number(bytes);
    if (!Number.isFinite(b) || b <= 0) return "";
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + " KB";
    return (b / (1024 * 1024)).toFixed(2) + " MB";
  }

  function fetchJsonWithTimeout(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var ctrl = typeof AbortController === "function" ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (ctrl) ctrl.abort();
        reject(new Error("Timeout: " + url));
      }, timeoutMs || FETCH_TIMEOUT_MS);

      fetch(url, {
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
        headers: { Accept: "application/json" }
      })
        .then(function (resp) {
          if (!resp.ok) throw new Error("HTTP " + resp.status);
          return resp.json();
        })
        .then(function (data) {
          clearTimeout(timer);
          resolve(data);
        })
        .catch(function (err) {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  function isRepoConfigured() {
    var owner = (meta.githubOwner || "").trim();
    var repo = (meta.githubRepo || "").trim();
    return Boolean(
      owner &&
      repo &&
      owner !== "YOUR_GITHUB_USERNAME" &&
      repo !== "YOUR_REPO_NAME"
    );
  }

  function buildManifestSources() {
    var owner = meta.githubOwner.trim();
    var repo = meta.githubRepo.trim();
    var branch = (meta.githubBranch || "main").trim();
    var ts = Date.now();
    var rawUrl = "https://raw.githubusercontent.com/" + owner + "/" + repo + "/" + branch + "/version.json";
    var sources = [];
    var mirrors = Array.isArray(meta.mirrorPrefixes) ? meta.mirrorPrefixes : [];
    for (var i = 0; i < mirrors.length; i++) {
      var prefix = String(mirrors[i] || "").trim();
      if (prefix) {
        sources.push({ kind: "manifest", url: prefix + rawUrl + "?t=" + ts });
      }
    }
    sources.push({ kind: "manifest", url: rawUrl + "?t=" + ts });
    sources.push({
      kind: "github_api",
      url: "https://api.github.com/repos/" + owner + "/" + repo + "/releases/latest"
    });
    sources.push({
      kind: "manifest",
      url: "https://fastly.jsdelivr.net/gh/" + owner + "/" + repo + "@" + branch + "/version.json?t=" + ts
    });
    sources.push({
      kind: "manifest",
      url: "https://cdn.jsdelivr.net/gh/" + owner + "/" + repo + "@" + branch + "/version.json?t=" + ts
    });
    return sources;
  }

  function normalizeRemoteInfo(raw, kind) {
    if (!raw || typeof raw !== "object") return null;
    if (kind === "github_api") {
      var tag = String(raw.tag_name || "").replace(/^v/i, "");
      if (!tag) return null;
      var assets = Array.isArray(raw.assets) ? raw.assets : [];
      var apkAsset = null;
      for (var i = 0; i < assets.length; i++) {
        if (assets[i] && /\.apk$/i.test(assets[i].name || "")) {
          apkAsset = assets[i];
          break;
        }
      }
      var directUrl = apkAsset ? apkAsset.browser_download_url : (raw.html_url || "");
      return {
        version: tag,
        versionCode: 0,
        notes: (raw.body || "优化性能并修复已知问题。").trim(),
        apkUrl: directUrl,
        mirrorUrls: [],
        releaseUrl: raw.html_url || "",
        sha256: "",
        size: apkAsset ? Number(apkAsset.size || 0) : 0
      };
    }
    return {
      version: String(raw.version || "").replace(/^v/i, ""),
      versionCode: Number(raw.versionCode || 0),
      notes: String(raw.notes || "优化体验并修复已知问题。"),
      apkUrl: String(raw.apkUrl || ""),
      mirrorUrls: Array.isArray(raw.mirrorUrls) ? raw.mirrorUrls : [],
      releaseUrl: String(raw.releaseUrl || ""),
      sha256: String(raw.sha256 || ""),
      size: Number(raw.size || 0)
    };
  }

  function buildDownloadCandidates(info) {
    var list = [];
    function add(u) {
      if (typeof u === "string" && /^https?:\/\//i.test(u.trim()) && list.indexOf(u.trim()) === -1) {
        list.push(u.trim());
      }
    }
    if (Array.isArray(info.mirrorUrls)) {
      info.mirrorUrls.forEach(add);
    }
    if (info.apkUrl) {
      var mirrors = Array.isArray(meta.mirrorPrefixes) ? meta.mirrorPrefixes : [];
      for (var i = 0; i < mirrors.length; i++) {
        var prefix = String(mirrors[i] || "").trim();
        if (prefix) add(prefix + info.apkUrl);
      }
      add(info.apkUrl);
    }
    return list;
  }

  async function fetchLatestReleaseInfo() {
    var sources = buildManifestSources();
    var lastErr = null;
    for (var i = 0; i < sources.length; i++) {
      try {
        var data = await fetchJsonWithTimeout(sources[i].url, FETCH_TIMEOUT_MS);
        var normalized = normalizeRemoteInfo(data, sources[i].kind);
        if (normalized && normalized.version) {
          return normalized;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("无法连接更新服务器，请检查网络后重试");
  }

  /* ---- DOM helpers ---- */
  function $(id) {
    return document.getElementById(id);
  }

  function setStatusText(text, tone) {
    var el = $("settings-update-status");
    if (!el) return;
    el.textContent = text;
    el.style.color = tone === "ok" ? "#1F7858" : tone === "err" ? "#C04832" : "#8E6B4B";
  }

  function updateVersionLabels() {
    var verEl = $("settings-app-version");
    if (verEl) {
      verEl.textContent = "当前版本：v" + state.currentVersion + (state.isNativeAndroid ? " (Android APP)" : " (Web)");
    }
    var coverVer = $("cover-version-badge");
    if (coverVer) {
      coverVer.textContent = "v" + state.currentVersion;
    }
  }

  function showUpdateModal(info) {
    state.latestInfo = info;
    var modal = $("app-update-modal");
    if (!modal) return;
    var verLine = $("upd-version-line");
    var notesEl = $("upd-notes");
    var sizeEl = $("upd-size-line");
    var progWrap = $("upd-progress-wrap");
    var progBar = $("upd-progress-fill");
    var progText = $("upd-progress-text");
    var primaryBtn = $("upd-confirm-btn");
    var browserBtn = $("upd-browser-btn");
    var skipBtn = $("upd-skip-btn");

    if (verLine) verLine.textContent = "v" + state.currentVersion + "  →  v" + info.version;
    if (sizeEl) {
      var sz = formatBytes(info.size);
      sizeEl.textContent = sz ? "安装包大小：" + sz : "支持应用内直接下载安装";
    }
    if (notesEl) notesEl.textContent = info.notes || "性能优化与问题修复";
    if (progWrap) progWrap.classList.add("hidden");
    if (progBar) progBar.style.width = "0%";
    if (progText) progText.textContent = "";
    if (primaryBtn) {
      primaryBtn.disabled = false;
      primaryBtn.textContent = state.isNativeAndroid ? "立即下载并更新" : "前往下载 APK";
    }
    if (browserBtn) {
      browserBtn.classList.toggle("hidden", !state.isNativeAndroid);
    }
    if (skipBtn) skipBtn.disabled = false;

    modal.classList.remove("hidden");
  }

  function closeUpdateModal() {
    var modal = $("app-update-modal");
    if (modal) modal.classList.add("hidden");
  }

  async function startInstallFlow() {
    var info = state.latestInfo;
    if (!info) return;

    var nativePlugin = getNativeUpdater();
    var candidates = buildDownloadCandidates(info);
    var fallbackOpenUrl = info.apkUrl || info.releaseUrl || (candidates[0] || "");

    if (!nativePlugin) {
      if (fallbackOpenUrl) {
        window.open(fallbackOpenUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }

    var primaryBtn = $("upd-confirm-btn");
    var progWrap = $("upd-progress-wrap");
    var progBar = $("upd-progress-fill");
    var progText = $("upd-progress-text");

    try {
      var perm = await nativePlugin.canInstallPackages();
      if (perm && perm.allowed === false) {
        if (progWrap) progWrap.classList.remove("hidden");
        if (progText) progText.textContent = "请先在系统设置中开启「允许安装未知应用」，开启后返回再点更新";
        await nativePlugin.openInstallPermissionSettings();
        return;
      }

      if (state.downloading) return;
      state.downloading = true;
      if (primaryBtn) {
        primaryBtn.disabled = true;
        primaryBtn.textContent = "下载中...";
      }
      if (progWrap) progWrap.classList.remove("hidden");
      if (progBar) progBar.style.width = "2%";
      if (progText) progText.textContent = "正在连接镜像节点下载安装包...";

      if (state.progressListenerHandle && typeof state.progressListenerHandle.remove === "function") {
        await state.progressListenerHandle.remove();
        state.progressListenerHandle = null;
      }
      if (typeof nativePlugin.addListener === "function") {
        state.progressListenerHandle = await nativePlugin.addListener("downloadProgress", function (ev) {
          var pct = Number(ev && ev.percent);
          var dl = formatBytes(ev && ev.downloadedBytes);
          var total = formatBytes(ev && ev.totalBytes);
          if (progBar && pct >= 0) {
            progBar.style.width = Math.max(2, Math.min(100, pct)) + "%";
          }
          if (progText) {
            if (pct >= 0 && total) {
              progText.textContent = "下载中 " + pct + "% (" + dl + " / " + total + ")";
            } else if (dl) {
              progText.textContent = "已下载 " + dl + "...";
            }
          }
        });
      }

      await nativePlugin.downloadAndInstall({
        urls: candidates,
        expectedSha256: info.sha256 || ""
      });

      if (progBar) progBar.style.width = "100%";
      if (progText) progText.textContent = "下载完成，正在拉起系统安装器...";
      if (primaryBtn) {
        primaryBtn.disabled = false;
        primaryBtn.textContent = "重新拉起安装";
      }
    } catch (err) {
      if (progWrap) progWrap.classList.remove("hidden");
      if (progText) {
        progText.textContent = "应用内下载失败：" + (err && err.message ? err.message : "网络异常") + "，可点击下方浏览器下载";
      }
      if (primaryBtn) {
        primaryBtn.disabled = false;
        primaryBtn.textContent = "重试下载";
      }
    } finally {
      state.downloading = false;
    }
  }

  async function checkForUpdates(manual) {
    if (state.checking) return;
    if (!isRepoConfigured()) {
      if (manual) {
        setStatusText("尚未配置 GitHub 仓库（请编辑 www/app-meta.js）", "err");
      }
      return;
    }

    state.checking = true;
    var checkBtn = $("settings-check-update-btn");
    if (checkBtn) checkBtn.disabled = true;
    if (manual) setStatusText("正在检查最新版本...", "muted");

    try {
      var remote = await fetchLatestReleaseInfo();
      if (isNewerRelease(remote)) {
        setStatusText("发现新版本 v" + remote.version + "！", "ok");
        var skipped = "";
        try {
          skipped = window.localStorage.getItem(SKIP_VERSION_KEY) || "";
        } catch (_e) {
        }
        if (manual || skipped !== remote.version) {
          showUpdateModal(remote);
        }
      } else {
        if (manual) {
          setStatusText("当前已是最新版本 (v" + state.currentVersion + ")", "ok");
        }
      }
    } catch (err) {
      if (manual) {
        setStatusText("检查失败：" + (err && err.message ? err.message : "网络超时"), "err");
      }
    } finally {
      state.checking = false;
      if (checkBtn) checkBtn.disabled = false;
    }
  }

  async function initUpdater() {
    var nativePlugin = getNativeUpdater();
    state.isNativeAndroid = Boolean(nativePlugin);
    if (nativePlugin && typeof nativePlugin.getAppVersion === "function") {
      try {
        var info = await nativePlugin.getAppVersion();
        if (info && info.versionName) state.currentVersion = String(info.versionName);
        if (info && info.versionCode) state.currentVersionCode = Number(info.versionCode);
      } catch (_e) {
      }
    }

    updateVersionLabels();

    var checkBtn = $("settings-check-update-btn");
    if (checkBtn) {
      checkBtn.addEventListener("click", function () {
        checkForUpdates(true);
      });
    }

    var closeBtn = $("upd-close-btn");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        if (!state.downloading) closeUpdateModal();
      });
    }

    var laterBtn = $("upd-later-btn");
    if (laterBtn) {
      laterBtn.addEventListener("click", function () {
        if (state.downloading) {
          var nativePlugin2 = getNativeUpdater();
          if (nativePlugin2 && typeof nativePlugin2.cancelDownload === "function") {
            nativePlugin2.cancelDownload().catch(function () {});
          }
          state.downloading = false;
        }
        closeUpdateModal();
      });
    }

    var skipBtn = $("upd-skip-btn");
    if (skipBtn) {
      skipBtn.addEventListener("click", function () {
        if (state.latestInfo && state.latestInfo.version) {
          try {
            window.localStorage.setItem(SKIP_VERSION_KEY, state.latestInfo.version);
          } catch (_e) {
          }
        }
        closeUpdateModal();
      });
    }

    var confirmBtn = $("upd-confirm-btn");
    if (confirmBtn) {
      confirmBtn.addEventListener("click", function () {
        startInstallFlow();
      });
    }

    var browserBtn = $("upd-browser-btn");
    if (browserBtn) {
      browserBtn.addEventListener("click", function () {
        if (!state.latestInfo) return;
        var candidates = buildDownloadCandidates(state.latestInfo);
        var url = candidates[0] || state.latestInfo.apkUrl || state.latestInfo.releaseUrl;
        if (url) window.open(url, "_blank", "noopener,noreferrer");
      });
    }

    /* 启动后立即自动检查更新，切回前台时也会定时复查 */
    var lastAutoCheckAt = 0;
    function runAutoCheck() {
      var now = Date.now();
      if (now - lastAutoCheckAt < 180000) return;
      lastAutoCheckAt = now;
      checkForUpdates(false);
    }

    window.setTimeout(runAutoCheck, 800);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        runAutoCheck();
      }
    });
  }

  window.XianxiaUpdater = {
    checkForUpdates: checkForUpdates,
    getState: function () {
      return Object.assign({}, state);
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUpdater);
  } else {
    initUpdater();
  }
})();
