// In-app update notification banner for auto-translated favorite works (reads sync/updates.json)
(function initAutoUpdateAlerts() {
  const APP_WEB_VERSION = "v2026.12.27-7";
  const verEl = document.getElementById("appVersionBadge");
  if (verEl) verEl.textContent = APP_WEB_VERSION;

  const SEEN_KEY = "kakuyomu_seen_updates_v1";
  const UPDATES_PATH = "sync/updates.json";

  function loadSeen() {
    try {
      const arr = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function saveSeen(list) {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set(list)].slice(-100))); } catch (e) {}
  }

  function readConn() {
    try {
      const c = JSON.parse(localStorage.getItem("kakuyomu_bg_ui_cfg_v1") || "{}");
      return {
        repo: String(c.repo || "").trim(),
        branch: String(c.branch || "main").trim() || "main",
        token: String(c.token || "").trim()
      };
    } catch (e) {
      return { repo: "", branch: "main", token: "" };
    }
  }

  function b64ToUtf8(b64) {
    const bin = atob(String(b64 || "").replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function ghGet(apiPath, allow404 = false) {
    const { repo, token } = readConn();
    if (!repo || !token) return null;
    const sep = apiPath.includes("?") ? "&" : "?";
    const res = await fetch(`https://api.github.com/repos/${repo}${apiPath}${sep}_t=${Date.now()}`, {
      cache: "no-store",
      headers: {
        "Accept": "application/vnd.github+json",
        "Authorization": `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28"
      }
    });
    if (res.status === 404 && allow404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async function openTranslatedWork(item, btn) {
    const seen = loadSeen();
    seen.push(item.id);
    saveSeen(seen);

    const { branch } = readConn();
    const oldTxt = btn ? btn.textContent : "바로 보기";
    if (btn) { btn.disabled = true; btn.textContent = "여는 중..."; }
    try {
      const files = await ghGet(`/contents/translations/${encodeURIComponent(item.workId)}?ref=${encodeURIComponent(branch)}`, true);
      const epFiles = (Array.isArray(files) ? files : [])
        .filter(f => f && f.type === "file" && /^\d+\.json$/i.test(f.name))
        .sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10));
      if (!epFiles.length) {
        throw new Error("저장된 완료 회차 파일을 찾을 수 없습니다.");
      }
      if (typeof window.setEnvMode === "function") window.setEnvMode("bg", false);
      if (typeof window.bgImportWorkIntoApp === "function") {
        await window.bgImportWorkIntoApp({ id: item.workId, epFiles }, btn || { disabled: false, textContent: "" });
        document.getElementById("autoUpdateAlertBanner")?.remove();
      } else {
        throw new Error("불러오기 모듈이 아직 준비되지 않았습니다.");
      }
    } catch (e) {
      if (typeof window.toast === "function") window.toast(`바로 보기 실패: ${e.message || e}`);
      if (btn) { btn.disabled = false; btn.textContent = oldTxt; }
    }
  }

  function showBanner(unreadItems) {
    if (!unreadItems.length) return;
    document.getElementById("autoUpdateAlertBanner")?.remove();
    const top = unreadItems[0];
    const extraCount = unreadItems.length - 1;
    const banner = document.createElement("div");
    banner.id = "autoUpdateAlertBanner";
    banner.style.cssText = "position:fixed; left:50%; transform:translateX(-50%); top:14px; z-index:9998; width:min(92vw, 460px); background:var(--bg-surface, #ffffff); color:var(--text-main, #1c1d1b); border:1.5px solid var(--accent, #3D6B56); border-radius:14px; box-shadow:0 12px 32px rgba(0,0,0,0.22); padding:12px 14px; display:flex; flex-direction:column; gap:8px;";
    banner.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
        <div style="min-width:0; flex:1;">
          <div style="font-size:11.5px; font-weight:700; color:var(--accent, #3D6B56);">새 화 자동 번역 완료</div>
          <div style="font-size:13.5px; font-weight:700; margin-top:2px; word-break:break-word;">
            ${escHtml(top.title)} <span style="color:#b34037;">+${Number(top.addedCount || 1)}화</span> (총 ${Number(top.newCount || 0)}화)
          </div>
          ${extraCount > 0 ? `<div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">외 ${extraCount}개 작품도 새로 번역되었습니다.</div>` : ""}
        </div>
        <button type="button" id="autoUpdateCloseBtn" aria-label="닫기" style="border:none; background:transparent; color:var(--text-muted, #666); font-size:19px; line-height:1; padding:0 4px; cursor:pointer;">×</button>
      </div>
      <div style="display:flex; gap:8px; justify-content:flex-end;">
        <button type="button" id="autoUpdateDismissBtn" style="font-size:12px; padding:6px 12px; border-radius:8px; border:1px solid var(--border, #d8ddd9); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b); cursor:pointer;">나중에</button>
        <button type="button" id="autoUpdateOpenBtn" class="btn-primary" style="font-size:12px; font-weight:700; padding:6px 14px; border-radius:8px; border:none; background:var(--accent, #3D6B56); color:#fff; cursor:pointer;">바로 보기</button>
      </div>`;
    document.body.appendChild(banner);

    const dismissAll = () => {
      const seen = loadSeen();
      unreadItems.forEach(it => seen.push(it.id));
      saveSeen(seen);
      banner.remove();
    };
    document.getElementById("autoUpdateCloseBtn")?.addEventListener("click", dismissAll);
    document.getElementById("autoUpdateDismissBtn")?.addEventListener("click", dismissAll);
    document.getElementById("autoUpdateOpenBtn")?.addEventListener("click", (ev) => {
      openTranslatedWork(top, ev.currentTarget);
    });
  }

  async function checkUpdates() {
    const { repo, branch, token } = readConn();
    if (!repo || !token) return;
    try {
      const file = await ghGet(`/contents/${UPDATES_PATH}?ref=${encodeURIComponent(branch)}`, true);
      if (!file || !file.content) return;
      const data = JSON.parse(b64ToUtf8(file.content));
      const items = Array.isArray(data?.items) ? data.items : [];
      const seenSet = new Set(loadSeen());
      const unread = items.filter(it => it && it.id && !seenSet.has(it.id));
      if (unread.length > 0) showBanner(unread);
    } catch (e) {
      // Quietly ignore transient network errors on startup
    }
  }

  window.kakuyomuUpdateAlerts = { check: checkUpdates };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(checkUpdates, 1200));
  } else {
    setTimeout(checkUpdates, 1200);
  }
})();
