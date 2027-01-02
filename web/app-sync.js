// Cross-device sync (iPhone <-> iPad) via Private GitHub repo (sync/device-sync.json)
// Never uploads GitHub tokens or cookies. API keys sync optionally ONLY on a verified Private repo.
(function initCrossDeviceSync() {
  const SYNC_PATH = "sync/device-sync.json";
  const SYNC_META_KEY = "kakuyomu_sync_meta_v1";
  const SECRET_CFG_FIELDS = ["geminiKeys", "openaiKey", "anthropicKey"];
  const SECRET_BG_FIELDS = ["token", "apiKeys", "cookie"];
  const MAX_CACHE_ITEMS_SYNC = 200;

  let syncMeta = { lastPushAt: "", lastPullAt: "", autoSync: true, includeApiKeys: false };
  try { syncMeta = { ...syncMeta, ...(JSON.parse(localStorage.getItem(SYNC_META_KEY) || "{}") || {}) }; } catch (e) {}

  function saveSyncMeta() {
    try { localStorage.setItem(SYNC_META_KEY, JSON.stringify(syncMeta)); } catch (e) {}
  }

  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(String(str || ""));
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function b64ToUtf8(b64) {
    const bin = atob(String(b64 || "").replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function stripSecrets(obj, secretKeys) {
    const out = {};
    if (!obj || typeof obj !== "object") return out;
    for (const [k, v] of Object.entries(obj)) {
      if (secretKeys.includes(k)) continue;
      out[k] = v;
    }
    return out;
  }

  function safeReadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function readBgConn() {
    const c = safeReadJson("kakuyomu_bg_ui_cfg_v1", {});
    return { repo: String(c.repo || "").trim(), branch: String(c.branch || "main").trim() || "main", token: String(c.token || "").trim() };
  }

  async function ghReq(apiPath, opts = {}) {
    const { repo, token } = readBgConn();
    if (!repo || !token) throw new Error("먼저 설정 → 백그라운드에서 Private 저장소와 GitHub 토큰을 입력해 주세요.");
    const method = String(opts.method || "GET").toUpperCase();
    const urlPath = method === "GET" ? `${apiPath}${apiPath.includes("?") ? "&" : "?"}_t=${Date.now()}` : apiPath;
    const res = await fetch(`https://api.github.com/repos/${repo}${urlPath}`, {
      ...opts,
      cache: "no-store",
      headers: {
        "Accept": "application/vnd.github+json",
        "Authorization": `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opts.headers || {})
      }
    });
    if (res.status === 404 && opts.allow404) return null;
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j.message) msg += `: ${j.message}`; } catch (e) {}
      throw new Error(msg);
    }
    if (res.status === 204) return null;
    return await res.json();
  }

  async function ensurePrivateRepo() {
    const info = await ghReq("");
    if (!info || !info.private) {
      throw new Error("보안을 위해 Private 저장소에서만 기기 동기화를 허용합니다.");
    }
    return info;
  }

  function buildPayload() {
    const rawCfg = safeReadJson("kakuyomu_reader_cfg_v1", {});
    const rawBgCfg = safeReadJson("kakuyomu_bg_ui_cfg_v1", {});
    const rawDispatch = safeReadJson("kakuyomu_bg_last_dispatch_v1", null);
    const rawLimits = safeReadJson("kakuyomu_reader_limits_v1", {});
    const rawTitles = safeReadJson("kakuyomu_reader_work_titles_v1", {});
    const rawStructs = safeReadJson("kakuyomu_work_structures_v1", {});
    const rawCache = safeReadJson("kakuyomu_reader_cache_v1", []);
    const rawFavs = safeReadJson("kakuyomu_favorites_v1", []);
    const rawSeenUpdates = safeReadJson("kakuyomu_seen_updates_v1", []);
    const idleTimeoutSec = Math.max(60, Math.min(900, parseInt(localStorage.getItem("kakuyomu_bg_idle_timeout_sec") || "300", 10) || 300));

    const trimmedCache = Array.isArray(rawCache) ? mergeCacheLists(rawCache, []).slice(0, MAX_CACHE_ITEMS_SYNC) : [];

    return {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      cfg: syncMeta.includeApiKeys ? rawCfg : stripSecrets(rawCfg, SECRET_CFG_FIELDS),
      bgCfg: stripSecrets(rawBgCfg, SECRET_BG_FIELDS),
      idleTimeoutSec,
      lastDispatch: rawDispatch ? stripSecrets(rawDispatch, SECRET_BG_FIELDS) : null,
      quotaLimits: rawLimits && typeof rawLimits === "object" ? rawLimits : {},
      workTitles: rawTitles && typeof rawTitles === "object" ? rawTitles : {},
      workStructures: rawStructs && typeof rawStructs === "object" ? rawStructs : {},
      cache: trimmedCache,
      favorites: Array.isArray(rawFavs) ? rawFavs : [],
      seenUpdates: Array.isArray(rawSeenUpdates) ? rawSeenUpdates.slice(-100) : []
    };
  }

  function cacheTime(item) {
    const value = item.savedAtMs || item.savedAt || item.updatedAt;
    if (typeof value === "number") return value;
    const ko = String(value).match(/^(\d{4})\.\s*(\d+)\.\s*(\d+)\.\s*(오전|오후)\s*(\d+):(\d+)(?::(\d+))?/);
    if (ko) {
      const hour = Number(ko[5]) % 12 + (ko[4] === "오후" ? 12 : 0);
      return new Date(+ko[1], +ko[2]-1, +ko[3], hour, +ko[6], +(ko[7] || 0)).getTime();
    }
    return Date.parse(value) || 0;
  }

  function mergeCacheLists(localArr, remoteArr) {
    const map = new Map();
    for (const item of [...localArr, ...remoteArr]) {
      if (!item || typeof item !== "object") continue;
      const url = String(item.url || "");
      const episode = url.match(/(?:\/episodes\/|^ep:)(\d+)/i);
      const key = episode ? "ep:" + episode[1] :
        (url ? normalizeEpUrl(url) : item.key || item.id || JSON.stringify(item));
      const prev = map.get(key);
      if (!prev) map.set(key, item);
      else if (Array.isArray(item.parasOrig) && Array.isArray(prev.parasOrig) &&
               JSON.stringify(item.parasOrig) === JSON.stringify(prev.parasOrig)) {
        map.set(key, cacheTime(item) > cacheTime(prev)
          ? protectTranslation(item,prev) : protectTranslation(prev,item));
      } else if (!prev.parasOrig?.length && cacheTime(item) > cacheTime(prev)) map.set(key,item);
    }
    return [...map.values()].sort((a, b) => cacheTime(b) - cacheTime(a));
  }

  function mergeFavorites(localArr, remoteArr) {
    const map = new Map();
    const put = (item) => {
      if (!item || typeof item !== "object" || !item.url) return;
      const key = String(item.url).trim().replace(/\/+$/, "");
      const prev = map.get(key);
      if (!prev) { map.set(key, item); return; }
      const prevChk = Date.parse(prev.lastCheckedAt || 0) || 0;
      const nextChk = Date.parse(item.lastCheckedAt || 0) || 0;
      const latest = Math.max(Number(prev.latestEpCount || 0), Number(item.latestEpCount || 0));
      const seen = Math.max(Number(prev.seenEpCount || 0), Number(item.seenEpCount || 0));
      const base = nextChk >= prevChk ? { ...prev, ...item } : { ...item, ...prev };
      map.set(key, { ...base, url: key, latestEpCount: latest, seenEpCount: seen });
    };
    (Array.isArray(localArr) ? localArr : []).forEach(put);
    (Array.isArray(remoteArr) ? remoteArr : []).forEach(put);
    return Array.from(map.values());
  }

  function applyPayload(remote) {
    if (!remote || typeof remote !== "object") throw new Error("동기화 데이터 형식이 올바르지 않습니다.");

    // 1. Reader & translation settings
    if (remote.cfg && typeof remote.cfg === "object") {
      const localCfg = safeReadJson("kakuyomu_reader_cfg_v1", {});
      const keptSecrets = {};
      for (const k of SECRET_CFG_FIELDS) {
        if (localCfg[k] !== undefined) keptSecrets[k] = localCfg[k];
      }
      const incomingCfg = syncMeta.includeApiKeys ? remote.cfg : stripSecrets(remote.cfg, SECRET_CFG_FIELDS);
      const mergedCfg = { ...localCfg, ...incomingCfg };
      if (!syncMeta.includeApiKeys) {
        Object.assign(mergedCfg, keptSecrets);
      } else {
        for (const k of SECRET_CFG_FIELDS) {
          if (!String(mergedCfg[k] || "").trim() && keptSecrets[k]) mergedCfg[k] = keptSecrets[k];
        }
      }
      localStorage.setItem("kakuyomu_reader_cfg_v1", JSON.stringify(mergedCfg));
    }

    // 2. Background UI settings (always preserve local GitHub token/repo/branch if set)
    if (remote.bgCfg && typeof remote.bgCfg === "object") {
      const localBg = safeReadJson("kakuyomu_bg_ui_cfg_v1", {});
      const safeRemoteBg = stripSecrets(remote.bgCfg, SECRET_BG_FIELDS);
      const mergedBg = {
        ...localBg,
        ...safeRemoteBg,
        repo: localBg.repo || safeRemoteBg.repo || "",
        branch: localBg.branch || safeRemoteBg.branch || "main",
        token: localBg.token || ""
      };
      localStorage.setItem("kakuyomu_bg_ui_cfg_v1", JSON.stringify(mergedBg));
    }

    // 3. Idle timeout
    if (Number.isFinite(Number(remote.idleTimeoutSec))) {
      const clamped = Math.max(60, Math.min(900, Math.round(Number(remote.idleTimeoutSec))));
      localStorage.setItem("kakuyomu_bg_idle_timeout_sec", String(clamped));
    }

    // 4. Last dispatch options (non-secret)
    if (remote.lastDispatch && typeof remote.lastDispatch === "object") {
      localStorage.setItem("kakuyomu_bg_last_dispatch_v1", JSON.stringify(stripSecrets(remote.lastDispatch, SECRET_BG_FIELDS)));
    }

    // 5. Quota limits
    if (remote.quotaLimits && typeof remote.quotaLimits === "object") {
      const localLim = safeReadJson("kakuyomu_reader_limits_v1", {});
      localStorage.setItem("kakuyomu_reader_limits_v1", JSON.stringify({ ...localLim, ...remote.quotaLimits }));
    }

    // 6. Work titles & structures (merge)
    if (remote.workTitles && typeof remote.workTitles === "object") {
      const localTitles = safeReadJson("kakuyomu_reader_work_titles_v1", {});
      localStorage.setItem("kakuyomu_reader_work_titles_v1", JSON.stringify({ ...localTitles, ...remote.workTitles }));
    }
    if (remote.workStructures && typeof remote.workStructures === "object") {
      const localStructs = safeReadJson("kakuyomu_work_structures_v1", {});
      localStorage.setItem("kakuyomu_work_structures_v1", JSON.stringify({ ...localStructs, ...remote.workStructures }));
    }

    // 7. Cached works/episodes (merge)
    if (Array.isArray(remote.cache)) {
      const localCache = safeReadJson("kakuyomu_reader_cache_v1", []);
      if (cacheWriteFailed) throw new Error("기기에 저장되지 않은 번역이 있어 병합을 중단했습니다.");
      const mergedCache = mergeCacheLists(localCache, remote.cache);
      localStorage.setItem("kakuyomu_reader_cache_v1", JSON.stringify(mergedCache));
      cache = mergedCache;
      if (!currentEpisode) window.PaperUI?.home();
      renderHistory();
    }

    // 8. Favorite works & seen updates (merge)
    if (Array.isArray(remote.favorites)) {
      const localFavs = safeReadJson("kakuyomu_favorites_v1", []);
      const mergedFavs = mergeFavorites(localFavs, remote.favorites);
      localStorage.setItem("kakuyomu_favorites_v1", JSON.stringify(mergedFavs));
      if (window.kakuyomuFavs && typeof window.kakuyomuFavs.render === "function") window.kakuyomuFavs.render();
    }
    if (Array.isArray(remote.seenUpdates)) {
      const localSeen = safeReadJson("kakuyomu_seen_updates_v1", []);
      const mergedSeen = [...new Set([...(Array.isArray(localSeen) ? localSeen : []), ...remote.seenUpdates])].slice(-100);
      localStorage.setItem("kakuyomu_seen_updates_v1", JSON.stringify(mergedSeen));
    }
  }

  function formatTime(iso) {
    if (!iso) return "기록 없음";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso;
      return d.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return iso;
    }
  }

  function setStatus(text, isErr = false) {
    const el = document.getElementById("syncStatusText");
    if (!el) return;
    el.textContent = text;
    el.style.color = isErr ? "var(--danger, #B34037)" : "var(--text-muted, #666)";
  }

  function notify(msg) {
    if (typeof window.toast === "function") window.toast(msg);
  }

  async function pushSync(silent = false) {
    try {
      setStatus("동기화 업로드 중...");
      await ensurePrivateRepo();
      const { branch } = readBgConn();
      const existing = await ghReq(`/contents/${SYNC_PATH}?ref=${encodeURIComponent(branch)}`, { allow404: true });
      if (cacheWriteFailed) throw new Error("저장되지 않은 번역이 있어 업로드를 중단했습니다.");
      const payload = buildPayload();
      const jsonStr = JSON.stringify(payload);
      const body = {
        message: `Sync app settings & works (${new Date().toISOString().slice(0, 19)}Z)`,
        content: utf8ToB64(jsonStr),
        branch
      };
      if (existing && existing.sha) body.sha = existing.sha;
      await ghReq(`/contents/${SYNC_PATH}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      syncMeta.lastPushAt = payload.updatedAt;
      saveSyncMeta();
      const kb = (jsonStr.length / 1024).toFixed(1);
      setStatus(`업로드 완료 (${formatTime(syncMeta.lastPushAt)} · ${kb}KB)`);
      if (!silent) notify(syncMeta.includeApiKeys ? "설정·캐시·API 키 동기화 완료 (GitHub 토큰 제외)" : "설정·작품 동기화 업로드 완료 (API 키·토큰 제외)");
    } catch (e) {
      setStatus(`업로드 실패: ${e.message}`, true);
      if (!silent) notify(`동기화 업로드 실패: ${e.message}`);
    }
  }

  async function pullSync(reloadAfter = true) {
    try {
      setStatus("동기화 가져오는 중...");
      await ensurePrivateRepo();
      const { branch } = readBgConn();
      const existing = await ghReq(`/contents/${SYNC_PATH}?ref=${encodeURIComponent(branch)}`, { allow404: true });
      if (!existing || !existing.content) {
        setStatus("저장소에 동기화 파일이 아직 없습니다.");
        notify("아직 저장된 동기화 데이터가 없습니다. 먼저 다른 기기에서 '업로드'를 눌러주세요.");
        return;
      }
      const remote = JSON.parse(b64ToUtf8(existing.content));
      isApplyingPull = true;
      try { applyPayload(remote); } finally { isApplyingPull = false; }
      syncMeta.lastPullAt = new Date().toISOString();
      saveSyncMeta();
      setStatus(`가져오기 완료 (${formatTime(remote.updatedAt)} 기준)`);
      notify("설정·작품을 병합해 가져왔습니다.");
      if (reloadAfter) {
        setTimeout(() => location.reload(), 550);
      }
    } catch (e) {
      setStatus(`가져오기 실패: ${e.message}`, true);
      notify(`동기화 가져오기 실패: ${e.message}`);
    }
  }

  function mountUi() {
    if (document.getElementById("deviceSyncPanel")) return;
    const anchor = document.getElementById("bgClearConnBtn")?.closest(".field");
    if (!anchor) return;
    const panel = document.createElement("div");
    panel.id = "deviceSyncPanel";
    panel.style.cssText = "margin-top:10px; padding:11px 12px; border-radius:12px; border:1px solid var(--border, #d8ddd9); background:var(--surface-2, #F4F7F5); font-size:12px;";
    panel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
        <strong style="font-size:13px; color:var(--text-main);">기기 동기화 (iPhone ↔ iPad)</strong>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <label style="display:flex; align-items:center; gap:4px; font-size:11.5px; color:var(--text-muted); cursor:pointer;">
            <input type="checkbox" id="syncAutoChk" ${syncMeta.autoSync ? "checked" : ""} style="width:auto;" />
            자동 동기화
          </label>
          <label style="display:flex; align-items:center; gap:4px; font-size:11.5px; color:var(--text-muted); cursor:pointer;">
            <input type="checkbox" id="syncApiKeysChk" ${syncMeta.includeApiKeys ? "checked" : ""} style="width:auto;" />
            API 키 포함
          </label>
        </div>
      </div>
      <div style="font-size:11.5px; color:var(--text-muted); line-height:1.45; margin-bottom:8px;">
        Private 저장소(<code>${SYNC_PATH}</code>)에 번역·세부·뷰어·PDF·쿼터 설정 · 최근 번역(업로드 최대 200건) · 즐겨찾기 · (선택) API 키를 자동 동기화합니다. <strong>GitHub 토큰은 보안을 위해 각 기기에만 저장됩니다.</strong>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
        <button type="button" id="syncPushBtn" class="btn-primary" style="font-size:12px; padding:6px 10px;">이 기기 → 업로드</button>
        <button type="button" id="syncPullBtn" style="font-size:12px; padding:6px 10px;">가져오기 (병합)</button>
      </div>
      <div id="syncStatusText" style="font-size:11.5px; color:var(--text-muted);">
        마지막 업로드: ${formatTime(syncMeta.lastPushAt)} · 가져오기: ${formatTime(syncMeta.lastPullAt)}
      </div>`;
    anchor.insertAdjacentElement("afterend", panel);

    document.getElementById("syncPushBtn")?.addEventListener("click", () => pushSync(false));
    document.getElementById("syncPullBtn")?.addEventListener("click", () => pullSync(true));
    document.getElementById("syncAutoChk")?.addEventListener("change", (ev) => {
      syncMeta.autoSync = Boolean(ev.target.checked);
      saveSyncMeta();
    });
    document.getElementById("syncApiKeysChk")?.addEventListener("change", (ev) => {
      syncMeta.includeApiKeys = Boolean(ev.target.checked);
      saveSyncMeta();
    });
  }

  let isApplyingPull = false;
  let autoPushTimer = null;
  const WATCHED_KEYS = new Set([
    "kakuyomu_reader_cfg_v1",
    "kakuyomu_reader_cache_v1",
    "kakuyomu_reader_limits_v1",
    "kakuyomu_reader_work_titles_v1",
    "kakuyomu_work_structures_v1",
    "kakuyomu_favorites_v1",
    "kakuyomu_seen_updates_v1",
    "kakuyomu_bg_idle_timeout_sec"
  ]);
  const origSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, val) {
    origSetItem.call(this, key, val);
    if (!isApplyingPull && syncMeta.autoSync && this === window.localStorage && WATCHED_KEYS.has(String(key))) {
      clearTimeout(autoPushTimer);
      autoPushTimer = setTimeout(() => {
        const { repo, token } = readBgConn();
        if (repo && token) pushSync(true);
      }, 12000);
    }
  };

  window.kakuyomuSync = { push: pushSync, pull: pullSync };

  function startSync() {
    mountUi();
    const { repo, token } = readBgConn();
    if (syncMeta.autoSync && repo && token) pullSync(false);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startSync);
  else startSync();
})();
