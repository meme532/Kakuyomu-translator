// Favorite work detail modal: 1..N episode list, search by #/title, one-tap translate for untranslated eps,
// per-work translation settings (transNote, systemPrompt, replaceRules), and auto-merge with GitHub translations/.
(function initFavDetailModal() {
  const FAV_KEY = "kakuyomu_favorites_v1";

  function loadFavs() {
    try {
      const arr = JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function saveFavs(list) {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (e) {}
  }

  function normUrl(raw) {
    const u = String(raw || "").trim();
    if (!u) return "";
    if (typeof window.extractWorkMainUrl === "function") {
      try {
        const ex = window.extractWorkMainUrl(u);
        if (ex) return ex.replace(/\/+$/, "");
      } catch (e) {}
    }
    return u.replace(/\/+$/, "");
  }

  function getWorkStorageId(url) {
    const s = String(url || "");
    let m = s.match(/syosetu\.com\/([a-z0-9]+)/i);
    if (m) return `syosetu_${m[1].toLowerCase()}`;
    m = s.match(/novelup\.plus\/story\/(\d+)/i);
    if (m) return `novelup_${m[1]}`;
    m = s.match(/alphapolis\.co\.jp\/novel\/(\d+\/\d+)/i);
    if (m) return `alpha_${m[1].replace("/", "_")}`;
    m = s.match(/kakuyomu\.jp\/works\/(\d+)/i);
    if (m) return m[1];
    return "";
  }

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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

  function canCheckLive() {
    return Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kakuyomuBridge && typeof window.callBridge === "function");
  }

  function getGlobalCfg() {
    try { return JSON.parse(localStorage.getItem("kakuyomu_reader_cfg_v1") || "{}") || {}; } catch (e) { return {}; }
  }

  function getLocalTranslatedSet(workUrl) {
    const norm = normUrl(workUrl);
    const set = new Set();
    try {
      const cache = JSON.parse(localStorage.getItem("kakuyomu_reader_cache_v1") || "[]");
      if (Array.isArray(cache)) {
        for (const item of cache) {
          if (!item || typeof item !== "object") continue;
          const u = String(item.url || "");
          if (u && (u.startsWith(norm) || (item.workId && norm.includes(String(item.workId))))) {
            if (Number.isFinite(Number(item.episodeIndex))) set.add(Number(item.episodeIndex));
          }
        }
      }
    } catch (e) {}
    return set;
  }

  async function fetchRemoteTranslatedMap(workId) {
    const map = new Map();
    if (!workId) return map;
    const { repo, branch, token } = readConn();
    if (!repo || !token) return map;
    try {
      const files = await ghGet(`/contents/translations/${encodeURIComponent(workId)}?ref=${encodeURIComponent(branch)}`, true);
      if (Array.isArray(files)) {
        for (const f of files) {
          if (f && f.type === "file" && /^\d+\.json$/i.test(f.name)) {
            const num = parseInt(f.name, 10);
            if (Number.isFinite(num)) map.set(num, f);
          }
        }
      }
    } catch (e) {}
    return map;
  }

  function ensureModal() {
    let modal = document.getElementById("favDetailModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "favDetailModal";
    modal.style.cssText = "display:none; position:fixed; inset:0; z-index:9999; background:rgba(0,0,0,0.48); padding:12px; align-items:center; justify-content:center;";
    modal.innerHTML = `<div style="background:var(--bg-surface, #ffffff); color:var(--text-main, #1c1d1b); width:min(96vw, 680px); height:min(90vh, 820px); border-radius:16px; border:1px solid var(--border, #d8ddd9); box-shadow:0 20px 56px rgba(0,0,0,0.32); display:flex; flex-direction:column; overflow:hidden;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:12px 15px; border-bottom:1px solid var(--border, #e5e7eb); background:var(--bg-surface, #ffffff);">
        <div style="min-width:0; flex:1;">
          <div id="favDetTitle" style="font-size:15px; font-weight:700; word-break:break-word;">작품 회차 목록</div>
          <div id="favDetSub" style="font-size:11.5px; color:var(--text-muted, #666); margin-top:2px;">불러오는 중...</div>
        </div>
        <button type="button" id="favDetCloseBtn" aria-label="닫기" style="border:none; background:transparent; color:var(--text-muted, #666); font-size:22px; line-height:1; padding:2px 8px; cursor:pointer;">×</button>
      </div>

      <div style="padding:10px 14px; border-bottom:1px solid var(--border, #e5e7eb); background:var(--surface-2, #f4f7f5); display:flex; flex-direction:column; gap:8px;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <input id="favDetSearchInput" type="search" placeholder="화수(예: 440) 또는 제목 검색" style="flex:1; min-width:160px; box-sizing:border-box; font-size:12.5px; padding:6px 10px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b);" />
          <label style="display:flex; align-items:center; gap:4px; font-size:11.5px; color:var(--text-muted, #555); cursor:pointer; white-space:nowrap;">
            <input type="checkbox" id="favDetUntransOnly" style="width:auto;" />
            미번역만
          </label>
          <button type="button" id="favDetToggleSettingsBtn" style="font-size:11.5px; padding:5px 10px; border-radius:8px; white-space:nowrap;">작품별 설정</button>
          <button type="button" id="favDetRefreshBtn" style="font-size:11.5px; padding:5px 10px; border-radius:8px; white-space:nowrap;">새로고침</button>
        </div>

        <div id="favDetSettingsBox" style="display:none; padding:10px; border-radius:10px; border:1px solid var(--border, #d8ddd9); background:var(--bg-surface, #ffffff); font-size:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
            <strong style="font-size:12.5px;">이 작품 전용 번역 설정 (비워두면 전역 설정 사용)</strong>
            <button type="button" id="favDetCopyGlobalBtn" style="font-size:11px; padding:3px 8px; border-radius:6px;">전역 설정 복사</button>
          </div>
          <label style="display:block; margin-bottom:6px; font-size:11.5px; color:var(--text-muted);">
            번역 노트 (고유명사 · 말투 · 관계성)
            <textarea id="favDetTransNote" rows="3" style="width:100%; box-sizing:border-box; margin-top:3px; font-size:12px; padding:6px 8px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b);"></textarea>
          </label>
          <label style="display:block; margin-bottom:6px; font-size:11.5px; color:var(--text-muted);">
            시스템 프롬프트 (선택)
            <textarea id="favDetSysPrompt" rows="2" style="width:100%; box-sizing:border-box; margin-top:3px; font-size:12px; padding:6px 8px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b);"></textarea>
          </label>
          <label style="display:block; margin-bottom:8px; font-size:11.5px; color:var(--text-muted);">
            치환 규칙 (줄마다 <code>원문=번역</code>)
            <textarea id="favDetReplace" rows="2" style="width:100%; box-sizing:border-box; margin-top:3px; font-size:12px; padding:6px 8px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b);"></textarea>
          </label>
          <div style="display:flex; justify-content:flex-end; gap:6px;">
            <button type="button" id="favDetClearSetBtn" style="font-size:11.5px; padding:5px 10px; border-radius:7px;">초기화</button>
            <button type="button" id="favDetSaveSetBtn" class="btn-primary" style="font-size:11.5px; padding:5px 12px; border-radius:7px;">작품 설정 저장</button>
          </div>
        </div>
      </div>

      <div id="favDetEpList" style="flex:1; overflow-y:auto; padding:8px 12px; display:flex; flex-direction:column; gap:5px; background:var(--bg-surface, #ffffff);"></div>
    </div>`;
    document.body.appendChild(modal);

    modal.addEventListener("click", (ev) => { if (ev.target === modal) modal.style.display = "none"; });
    document.getElementById("favDetCloseBtn")?.addEventListener("click", () => { modal.style.display = "none"; });
    document.getElementById("favDetToggleSettingsBtn")?.addEventListener("click", () => {
      const box = document.getElementById("favDetSettingsBox");
      if (box) box.style.display = box.style.display === "none" ? "block" : "none";
    });
    return modal;
  }

  function askTranslateConfirm(epNum, title, onLocal, onBg) {
    document.getElementById("favTransConfirmModal")?.remove();
    const m = document.createElement("div");
    m.id = "favTransConfirmModal";
    m.style.cssText = "position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,0.52); display:flex; align-items:center; justify-content:center; padding:16px;";
    m.innerHTML = `<div style="background:var(--bg-surface, #ffffff); color:var(--text-main, #1c1d1b); width:min(92vw, 390px); border-radius:14px; border:1px solid var(--border, #d8ddd9); box-shadow:0 18px 48px rgba(0,0,0,0.3); overflow:hidden;">
      <div style="padding:13px 16px; border-bottom:1px solid var(--border, #e5e7eb); font-size:14.5px; font-weight:700;">번역 확인</div>
      <div style="padding:16px; font-size:13.5px; line-height:1.55; word-break:break-word;">
        <strong>${epNum}화</strong> (${escHtml(title)})은(는) 아직 번역되지 않았습니다.<br/>지금 바로 번역하시겠습니까?
      </div>
      <div style="display:flex; justify-content:flex-end; gap:7px; flex-wrap:wrap; padding:11px 14px; border-top:1px solid var(--border, #e5e7eb); background:var(--surface-2, #f4f7f5);">
        <button type="button" id="favConfCancelBtn" style="font-size:12.5px; padding:6px 12px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b); cursor:pointer;">취소</button>
        <button type="button" id="favConfBgBtn" style="font-size:12.5px; padding:6px 11px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b); cursor:pointer;">백그라운드 준비</button>
        <button type="button" id="favConfYesBtn" class="btn-primary" style="font-size:12.5px; font-weight:700; padding:6px 14px; border-radius:8px; border:none; background:var(--accent, #3D6B56); color:#fff; cursor:pointer;">예 (즉시 번역)</button>
      </div>
    </div>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.addEventListener("click", (ev) => { if (ev.target === m) close(); });
    document.getElementById("favConfCancelBtn")?.addEventListener("click", close);
    document.getElementById("favConfBgBtn")?.addEventListener("click", () => { close(); onBg(); });
    document.getElementById("favConfYesBtn")?.addEventListener("click", () => { close(); onLocal(); });
  }

  let currentState = { url: "", workId: "", episodes: [], remoteMap: new Map(), localSet: new Set() };

  function renderEpisodeRows() {
    const box = document.getElementById("favDetEpList");
    if (!box) return;
    const q = String(document.getElementById("favDetSearchInput")?.value || "").trim().toLowerCase();
    const untransOnly = Boolean(document.getElementById("favDetUntransOnly")?.checked);

    const rows = [];
    const total = currentState.episodes.length;
    for (let i = 0; i < total; i++) {
      const ep = currentState.episodes[i] || {};
      const num = i + 1;
      const title = String(ep.title || ep.titleOrig || `${num}화`).trim();
      const hasRemote = currentState.remoteMap.has(num);
      const hasLocal = currentState.localSet.has(num);
      const isDone = hasRemote || hasLocal;
      if (untransOnly && isDone) continue;
      if (q) {
        const matchNum = String(num).includes(q);
        const matchTitle = title.toLowerCase().includes(q);
        if (!matchNum && !matchTitle) continue;
      }
      rows.push({ num, title, isDone, hasRemote, epUrl: ep.url || "" });
    }

    if (!total) {
      box.innerHTML = `<div style="padding:20px 8px; text-align:center; font-size:12.5px; color:var(--text-muted);">회차 목록을 불러오지 못했습니다. (iPhone/iPad 앱 환경에서 <strong>새로고침</strong>을 눌러주세요.)</div>`;
      return;
    }
    if (!rows.length) {
      box.innerHTML = `<div style="padding:20px 8px; text-align:center; font-size:12.5px; color:var(--text-muted);">검색 조건에 맞는 회차가 없습니다.</div>`;
      return;
    }

    box.innerHTML = rows.map(r => {
      const badge = r.isDone
        ? `<span style="font-size:10.5px; font-weight:700; color:#2d6a4f; background:#e8f3ee; padding:2px 7px; border-radius:999px; white-space:nowrap;">번역됨</span>`
        : `<span style="font-size:10.5px; font-weight:600; color:var(--text-muted, #666); background:var(--surface-2, #eef1ef); padding:2px 7px; border-radius:999px; white-space:nowrap;">미번역</span>`;
      return `<button type="button" data-ep-num="${r.num}" data-ep-done="${r.isDone ? "1" : "0"}" style="width:100%; text-align:left; display:flex; align-items:center; gap:9px; padding:9px 10px; border-radius:9px; border:1px solid var(--border, #e1e5e2); background:var(--bg-surface, #fff); color:var(--text-main, #1c1d1b); cursor:pointer; font-size:12.5px;">
        <span style="min-width:44px; font-weight:700; color:var(--accent, #3D6B56); font-size:12px;">${r.num}화</span>
        <span style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escHtml(r.title)}</span>
        ${badge}
      </button>`;
    }).join("");

    box.querySelectorAll("button[data-ep-num]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const num = Number(btn.getAttribute("data-ep-num"));
        const isDone = btn.getAttribute("data-ep-done") === "1";
        if (isDone) {
          const rf = currentState.remoteMap.get(num);
          if (rf && typeof window.bgImportWorkIntoApp === "function") {
            if (typeof window.setEnvMode === "function") window.setEnvMode("bg", false);
            document.getElementById("favDetailModal").style.display = "none";
            await window.bgImportWorkIntoApp({ id: currentState.workId, epFiles: [rf] }, btn);
          } else {
            const ep = currentState.episodes[num - 1];
            if (ep?.url && document.getElementById("urlInput")) {
              document.getElementById("urlInput").value = ep.url;
              document.getElementById("favDetailModal").style.display = "none";
              if (typeof window.toast === "function") window.toast(`${num}화 URL을 로컬 리더에 불러왔습니다.`);
            }
          }
        } else {
          const ep = currentState.episodes[num - 1] || {};
          const epTitle = String(ep.title || ep.titleOrig || `${num}화`).trim();
          const applyPerWorkSettings = () => {
            const fav = loadFavs().find(f => normUrl(f.url) === normUrl(currentState.url));
            if (fav?.customSettings) {
              if (fav.customSettings.transNote && document.getElementById("transNoteInput")) {
                document.getElementById("transNoteInput").value = fav.customSettings.transNote;
              }
              if (fav.customSettings.systemPrompt && document.getElementById("systemPromptInput")) {
                document.getElementById("systemPromptInput").value = fav.customSettings.systemPrompt;
              }
              if (fav.customSettings.replaceRules && document.getElementById("replaceRulesInput")) {
                document.getElementById("replaceRulesInput").value = fav.customSettings.replaceRules;
              }
            }
          };
          askTranslateConfirm(
            num,
            epTitle,
            () => {
              applyPerWorkSettings();
              const urlInp = document.getElementById("urlInput");
              const targetUrl = ep.url || currentState.url;
              document.getElementById("favDetailModal").style.display = "none";
              if (typeof window.setEnvMode === "function") window.setEnvMode("local", true);
              if (urlInp) {
                urlInp.value = targetUrl;
                urlInp.dispatchEvent(new Event("input", { bubbles: true }));
              }
              setTimeout(() => {
                document.getElementById("translateUrlBtn")?.click();
              }, 120);
            },
            () => {
              applyPerWorkSettings();
              const bgInput = document.getElementById("bgWorkUrlInput");
              const sInp = document.getElementById("bgStartEpInput");
              const eInp = document.getElementById("bgEndEpInput");
              if (bgInput) {
                bgInput.value = currentState.url;
                bgInput.dispatchEvent(new Event("input", { bubbles: true }));
              }
              if (sInp) sInp.value = String(num);
              if (eInp) eInp.value = String(num);
              document.getElementById("favDetailModal").style.display = "none";
              if (typeof window.setEnvMode === "function") window.setEnvMode("bg", true);
              bgInput?.scrollIntoView({ behavior: "smooth", block: "center" });
              if (typeof window.toast === "function") window.toast(`${num}화 백그라운드 단일 번역 준비 완료`);
            }
          );
        }
      });
    });
  }

  async function loadDetailData(rawUrl) {
    const url = normUrl(rawUrl);
    const workId = getWorkStorageId(url);
    const list = loadFavs();
    const fav = list.find(f => normUrl(f.url) === url) || { url, title: url };
    const titleEl = document.getElementById("favDetTitle");
    const subEl = document.getElementById("favDetSub");
    const epBox = document.getElementById("favDetEpList");
    if (titleEl) titleEl.textContent = fav.title || "작품 회차 목록";
    if (subEl) subEl.textContent = "목차 및 백그라운드 번역 현황 불러오는 중...";
    if (epBox) epBox.innerHTML = `<div style="padding:20px; text-align:center; font-size:12.5px; color:var(--text-muted);">불러오는 중...</div>`;

    const cs = fav.customSettings && typeof fav.customSettings === "object" ? fav.customSettings : {};
    const tnEl = document.getElementById("favDetTransNote");
    const spEl = document.getElementById("favDetSysPrompt");
    const rpEl = document.getElementById("favDetReplace");
    if (tnEl) tnEl.value = cs.transNote || "";
    if (spEl) spEl.value = cs.systemPrompt || "";
    if (rpEl) rpEl.value = cs.replaceRules || "";

    let episodes = [];
    if (canCheckLive()) {
      try {
        const toc = await window.callBridge("fetchWorkToc", { url });
        episodes = Array.isArray(toc?.episodes) ? toc.episodes : [];
        if (toc?.workTitle) {
          if (titleEl) titleEl.textContent = String(toc.workTitle).trim();
          const idx = list.findIndex(f => normUrl(f.url) === url);
          if (idx >= 0) {
            list[idx].title = String(toc.workTitle).trim();
            list[idx].latestEpCount = episodes.length;
            list[idx].lastCheckedAt = new Date().toISOString();
            saveFavs(list);
          }
        }
      } catch (e) {}
    }

    const remoteMap = await fetchRemoteTranslatedMap(workId);
    const localSet = getLocalTranslatedSet(url);
    currentState = { url, workId, episodes, remoteMap, localSet };

    const doneCount = new Set([...remoteMap.keys(), ...localSet]).size;
    if (subEl) {
      subEl.textContent = episodes.length > 0
        ? `총 ${episodes.length}화 · 번역됨 ${doneCount}화 (백그라운드 자동 반영)`
        : `백그라운드 번역됨 ${remoteMap.size}화 (전체 목차는 앱 환경에서 조회 가능)`;
    }
    renderEpisodeRows();
  }

  async function openFavDetail(rawUrl) {
    const modal = ensureModal();
    modal.style.display = "flex";
    const sInp = document.getElementById("favDetSearchInput");
    const uChk = document.getElementById("favDetUntransOnly");
    if (sInp) sInp.oninput = renderEpisodeRows;
    if (uChk) uChk.onchange = renderEpisodeRows;
    document.getElementById("favDetRefreshBtn").onclick = () => loadDetailData(rawUrl);
    document.getElementById("favDetCopyGlobalBtn").onclick = () => {
      const g = getGlobalCfg();
      if (document.getElementById("favDetTransNote")) document.getElementById("favDetTransNote").value = g.transNote || "";
      if (document.getElementById("favDetSysPrompt")) document.getElementById("favDetSysPrompt").value = g.systemPrompt || "";
      if (document.getElementById("favDetReplace")) document.getElementById("favDetReplace").value = g.replaceRules || "";
      if (typeof window.toast === "function") window.toast("전역 번역 설정을 복사했습니다. '작품 설정 저장'을 눌러주세요.");
    };
    document.getElementById("favDetClearSetBtn").onclick = () => {
      if (document.getElementById("favDetTransNote")) document.getElementById("favDetTransNote").value = "";
      if (document.getElementById("favDetSysPrompt")) document.getElementById("favDetSysPrompt").value = "";
      if (document.getElementById("favDetReplace")) document.getElementById("favDetReplace").value = "";
    };
    document.getElementById("favDetSaveSetBtn").onclick = () => {
      const url = normUrl(rawUrl);
      const list = loadFavs();
      const idx = list.findIndex(f => normUrl(f.url) === url);
      if (idx < 0) return;
      list[idx].customSettings = {
        transNote: String(document.getElementById("favDetTransNote")?.value || "").trim(),
        systemPrompt: String(document.getElementById("favDetSysPrompt")?.value || "").trim(),
        replaceRules: String(document.getElementById("favDetReplace")?.value || "").trim()
      };
      saveFavs(list);
      if (typeof window.toast === "function") window.toast("이 작품 전용 번역 설정을 저장했습니다. 동기화 업로드 시 자동 반영됩니다.");
    };

    await loadDetailData(rawUrl);
  }

  window.kakuyomuFavDetail = { open: openFavDetail };
})();
