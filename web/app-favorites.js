// Novel Favorites & Update Checker (localStorage: kakuyomu_favorites_v1)
// Uses native callBridge("fetchWorkToc") for zero-API-cost live update checks.
// Automatically included in Private GitHub sync via app-sync.js.
(function initNovelFavorites() {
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

  function normalizeWorkUrl(raw) {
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

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtDate(iso) {
    if (!iso) return "미확인";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso;
      return d.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return iso;
    }
  }

  function notify(msg) {
    if (typeof window.toast === "function") window.toast(msg);
  }

  function isValidUrl(u) {
    if (typeof window.isNovelWorkUrl === "function") {
      try { return Boolean(window.isNovelWorkUrl(u)); } catch (e) {}
    }
    return /^https?:\/\/(kakuyomu\.jp|ncode\.syosetu\.com|novel18\.syosetu\.com|novelup\.plus|www\.alphapolis\.co\.jp)\//i.test(u);
  }

  function canCheckLive() {
    return Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kakuyomuBridge && typeof window.callBridge === "function");
  }

  async function addFavoriteFromUrl(rawUrl, customTitle = "") {
    const url = normalizeWorkUrl(rawUrl);
    if (!url || !isValidUrl(url)) {
      notify("올바른 카쿠요무 · 나로우 · 노벨업+ · 알파폴리스 URL을 입력해 주세요.");
      return false;
    }
    const list = loadFavs();
    if (list.some(f => normalizeWorkUrl(f.url) === url)) {
      notify("이미 즐겨찾기에 등록된 작품입니다.");
      return false;
    }
    let title = String(customTitle || "").trim();
    let epCount = 0;
    let lastCheckedAt = "";

    if (canCheckLive()) {
      try {
        const toc = await window.callBridge("fetchWorkToc", { url });
        const eps = Array.isArray(toc?.episodes) ? toc.episodes : [];
        if (!title && toc?.workTitle) title = String(toc.workTitle).trim();
        epCount = eps.length;
        lastCheckedAt = new Date().toISOString();
      } catch (e) {
        // Still allow registering even if network check temporarily fails
      }
    }

    const entry = {
      url,
      title: title || url.replace(/^https?:\/\//i, "").slice(0, 48),
      seenEpCount: epCount,
      latestEpCount: epCount,
      lastCheckedAt,
      addedAt: new Date().toISOString()
    };
    list.unshift(entry);
    saveFavs(list);
    renderFavList();
    notify(epCount > 0 ? `즐겨찾기 등록 완료: ${entry.title} (현재 ${epCount}화)` : `즐겨찾기 등록 완료: ${entry.title}`);
    return true;
  }

  async function checkOneFavorite(url, silent = false) {
    if (!canCheckLive()) {
      if (!silent) notify("실시간 업데이트 확인은 iPhone/iPad 앱(.ipa) 환경에서 동작합니다.");
      return { updated: false, error: "not_native" };
    }
    const norm = normalizeWorkUrl(url);
    const list = loadFavs();
    const idx = list.findIndex(f => normalizeWorkUrl(f.url) === norm);
    if (idx < 0) return { updated: false };

    try {
      const toc = await window.callBridge("fetchWorkToc", { url: norm });
      const eps = Array.isArray(toc?.episodes) ? toc.episodes : [];
      const newCount = eps.length;
      const item = list[idx];
      const prevSeen = Number(item.seenEpCount || 0);
      if (toc?.workTitle && (!item.title || item.title.includes("/") || item.title.startsWith("http"))) {
        item.title = String(toc.workTitle).trim();
      }
      item.latestEpCount = newCount;
      if (prevSeen === 0 && newCount > 0) item.seenEpCount = newCount;
      item.lastCheckedAt = new Date().toISOString();
      saveFavs(list);
      const diff = newCount - Number(item.seenEpCount || 0);
      if (!silent) {
        notify(diff > 0 ? `새 글 발견! ${item.title} (+${diff}화, 총 ${newCount}화)` : `${item.title}: 업데이트 없음 (${newCount}화)`);
      }
      return { updated: diff > 0, diff, newCount, title: item.title };
    } catch (e) {
      if (!silent) notify(`업데이트 확인 실패: ${e.message || e}`);
      return { updated: false, error: String(e.message || e) };
    }
  }

  async function checkAllFavorites() {
    if (!canCheckLive()) {
      notify("실시간 업데이트 확인은 iPhone/iPad 앱(.ipa) 환경에서 동작합니다.");
      return;
    }
    const list = loadFavs();
    if (!list.length) {
      notify("등록된 즐겨찾기 작품이 없습니다.");
      return;
    }
    const btn = document.getElementById("favCheckAllBtn");
    const oldTxt = btn ? btn.textContent : "전체 업데이트 확인";
    if (btn) { btn.disabled = true; btn.textContent = `확인 중 (0/${list.length})...`; }
    let updatedWorks = 0;
    let totalNewEps = 0;
    try {
      for (let i = 0; i < list.length; i++) {
        if (btn) btn.textContent = `확인 중 (${i + 1}/${list.length})...`;
        const res = await checkOneFavorite(list[i].url, true);
        if (res.updated) {
          updatedWorks += 1;
          totalNewEps += res.diff;
        }
      }
      renderFavList();
      if (updatedWorks > 0) {
        notify(`업데이트 발견! ${updatedWorks}개 작품 · 총 +${totalNewEps}화`);
      } else {
        notify(`${list.length}개 작품 확인 완료 — 새 업데이트 없음`);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = oldTxt; }
    }
  }

  function markSeen(url) {
    const norm = normalizeWorkUrl(url);
    const list = loadFavs();
    const item = list.find(f => normalizeWorkUrl(f.url) === norm);
    if (!item) return;
    item.seenEpCount = Math.max(Number(item.seenEpCount || 0), Number(item.latestEpCount || 0));
    saveFavs(list);
    renderFavList();
    notify(`'${item.title}' 읽음 처리 완료 (${item.seenEpCount}화 기준)`);
  }

  function removeFavorite(url) {
    const norm = normalizeWorkUrl(url);
    const list = loadFavs().filter(f => normalizeWorkUrl(f.url) !== norm);
    saveFavs(list);
    renderFavList();
    notify("즐겨찾기에서 삭제했습니다.");
  }

  function loadIntoBgTab(item) {
    const bgInput = document.getElementById("bgWorkUrlInput");
    if (bgInput) {
      bgInput.value = item.url;
      bgInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const diff = Number(item.latestEpCount || 0) - Number(item.seenEpCount || 0);
    const startInput = document.getElementById("bgStartEpInput");
    const endInput = document.getElementById("bgEndEpInput");
    if (diff > 0 && startInput && endInput) {
      startInput.value = String(Number(item.seenEpCount || 0) + 1);
      endInput.value = "0";
      notify(`${item.title} — 새 글(${Number(item.seenEpCount || 0) + 1}화~끝)로 세팅했습니다.`);
    } else {
      notify(`${item.title} URL을 입력창에 불러왔습니다.`);
    }
    bgInput?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function renderFavList() {
    const box = document.getElementById("favWorksList");
    if (!box) return;
    const list = loadFavs();
    if (!list.length) {
      box.innerHTML = `<div style="font-size:12px; color:var(--text-muted); padding:6px 2px;">아직 등록된 즐겨찾기 작품이 없습니다. 위 입력창에 URL을 넣거나 <strong>현재 입력창 작품 등록</strong>을 눌러주세요.</div>`;
      return;
    }

    // Sort: updated works first, then newest added
    const sorted = list.slice().sort((a, b) => {
      const da = Math.max(0, Number(a.latestEpCount || 0) - Number(a.seenEpCount || 0));
      const db = Math.max(0, Number(b.latestEpCount || 0) - Number(b.seenEpCount || 0));
      if (da > 0 !== db > 0) return db > 0 ? 1 : -1;
      return (Date.parse(b.addedAt || 0) || 0) - (Date.parse(a.addedAt || 0) || 0);
    });

    box.innerHTML = sorted.map(item => {
      const seen = Number(item.seenEpCount || 0);
      const latest = Number(item.latestEpCount || 0);
      const diff = Math.max(0, latest - seen);
      const badge = diff > 0
        ? `<span style="display:inline-block; background:#b34037; color:#fff; font-size:10.5px; font-weight:700; padding:1px 6px; border-radius:999px; margin-left:6px;">+${diff}화 NEW</span>`
        : "";
      const safeUrl = escHtml(item.url);
      return `<div data-fav-url="${safeUrl}" style="padding:8px 9px; border-radius:9px; border:1px solid ${diff > 0 ? "#e0a59f" : "var(--border, #d8ddd9)"}; background:var(--bg-surface, #fff); display:flex; flex-direction:column; gap:5px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
          <div style="min-width:0; flex:1;">
            <div style="font-size:12.5px; font-weight:700; color:var(--text-main); word-break:break-word;">${escHtml(item.title)}${badge}</div>
            <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">
              총 ${latest > 0 ? `${latest}화` : "미확인"}${seen > 0 && diff > 0 ? ` (확인됨: ${seen}화)` : ""} · 확인: ${fmtDate(item.lastCheckedAt)}
            </div>
          </div>
        </div>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button type="button" data-fav-act="detail" class="btn-primary" style="font-size:11px; padding:3px 8px; border-radius:7px;">목록 · 설정</button>
          <button type="button" data-fav-act="load" style="font-size:11px; padding:3px 8px; border-radius:7px;">${diff > 0 ? "새 글 번역 준비" : "불러오기"}</button>
          <button type="button" data-fav-act="check" style="font-size:11px; padding:3px 8px; border-radius:7px;">확인</button>
          ${diff > 0 ? `<button type="button" data-fav-act="seen" style="font-size:11px; padding:3px 8px; border-radius:7px;">읽음 처리</button>` : ""}
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="font-size:11px; padding:3px 8px; border-radius:7px; border:1px solid var(--border, #d8ddd9); color:var(--text-main); text-decoration:none; display:inline-flex; align-items:center;">원문</a>
          <button type="button" data-fav-act="del" style="font-size:11px; padding:3px 8px; border-radius:7px; color:#b34037; margin-left:auto;">삭제</button>
        </div>
      </div>`;
    }).join("");

    box.querySelectorAll("[data-fav-url]").forEach(card => {
      const url = card.getAttribute("data-fav-url");
      const item = loadFavs().find(f => normalizeWorkUrl(f.url) === normalizeWorkUrl(url));
      if (!item) return;
      card.querySelectorAll("[data-fav-act]").forEach(btn => {
        btn.addEventListener("click", async () => {
          const act = btn.getAttribute("data-fav-act");
          if (act === "detail") { if (window.kakuyomuFavDetail && typeof window.kakuyomuFavDetail.open === "function") window.kakuyomuFavDetail.open(item.url); }
          else if (act === "load") loadIntoBgTab(item);
          else if (act === "check") {
            btn.disabled = true;
            btn.textContent = "...";
            await checkOneFavorite(item.url, false);
            renderFavList();
          } else if (act === "seen") markSeen(item.url);
          else if (act === "del") removeFavorite(item.url);
        });
      });
    });
  }

  function mountUi() {
    if (document.getElementById("favWorksPanel")) return;
    const anchor = document.getElementById("bgRunsList")?.closest("div")?.parentElement || document.getElementById("bgRunsList")?.parentElement;
    if (!anchor) return;
    const panel = document.createElement("div");
    panel.id = "favWorksPanel";
    panel.style.cssText = "margin:10px 0; padding:11px 12px; border-radius:12px; border:1px solid var(--border, #d8ddd9); background:var(--surface-2, #F4F7F5); font-size:12px;";
    panel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:7px;">
        <strong style="font-size:13px; color:var(--text-main);">즐겨찾기 작품 · 업데이트 확인</strong>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button type="button" id="favAddCurrentBtn" style="font-size:11px; padding:4px 8px; border-radius:7px;">현재 입력창 작품 등록</button>
          <button type="button" id="favCheckAllBtn" class="btn-primary" style="font-size:11px; padding:4px 9px; border-radius:7px;">전체 업데이트 확인</button>
        </div>
      </div>
      <div style="display:flex; gap:6px; align-items:center; margin-bottom:8px;">
        <input id="favAddUrlInput" type="url" placeholder="즐겨찾기할 소설 URL 직접 입력" style="flex:1; min-width:0; box-sizing:border-box; font-size:12px; padding:5px 8px;" />
        <button type="button" id="favAddUrlBtn" style="font-size:11.5px; padding:5px 10px; white-space:nowrap;">등록</button>
      </div>
      <div id="favWorksList" style="display:flex; flex-direction:column; gap:7px;"></div>`;
    anchor.insertAdjacentElement("beforebegin", panel);

    document.getElementById("favAddCurrentBtn")?.addEventListener("click", () => {
      const cur = (document.getElementById("bgWorkUrlInput")?.value || document.getElementById("urlInput")?.value || "").trim();
      const titleHint = window.__bgPrefetchedToc && normalizeWorkUrl(window.__bgPrefetchedToc.url) === normalizeWorkUrl(cur)
        ? window.__bgPrefetchedToc.workTitle
        : "";
      addFavoriteFromUrl(cur, titleHint);
    });
    document.getElementById("favAddUrlBtn")?.addEventListener("click", async () => {
      const inp = document.getElementById("favAddUrlInput");
      if (!inp) return;
      const ok = await addFavoriteFromUrl(inp.value);
      if (ok) inp.value = "";
    });
    document.getElementById("favCheckAllBtn")?.addEventListener("click", checkAllFavorites);

    renderFavList();
  }

  window.kakuyomuFavs = {
    list: loadFavs,
    add: addFavoriteFromUrl,
    checkAll: checkAllFavorites,
    render: renderFavList
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountUi);
  } else {
    mountUi();
  }
})();
