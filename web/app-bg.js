    // ===== 앱 내 통합 백그라운드 번역 (Private GitHub Actions 연동) =====
    const APP_WEB_VERSION = "v2026.12.26-13";
    (function renderAppVersion() {
      const el = document.getElementById("appVersionBadge");
      if (el) el.textContent = APP_WEB_VERSION;
    })();

    const BG_CFG_KEY = "kakuyomu_bg_ui_cfg_v1";
    let bgCfg = { repo: "", branch: "main", token: "", model: "gemini-3.6-flash", quote: "keep" };
    try { bgCfg = { ...bgCfg, ...JSON.parse(localStorage.getItem(BG_CFG_KEY) || "{}") }; } catch (e) {}
    let bgPollTimer = null;

    function saveBgCfg() {
      try { localStorage.setItem(BG_CFG_KEY, JSON.stringify(bgCfg)); } catch (e) {}
    }

    async function bgGhFetch(apiPath, opts = {}) {
      if (!bgCfg.repo || !bgCfg.token) throw new Error("먼저 Private 저장소와 GitHub 토큰을 입력해 주세요.");
      const method = String(opts.method || "GET").toUpperCase();
      const urlPath = method === "GET"
        ? `${apiPath}${apiPath.includes("?") ? "&" : "?"}_t=${Date.now()}`
        : apiPath;
      const res = await fetch(`https://api.github.com/repos/${bgCfg.repo}${urlPath}`, {
        ...opts,
        cache: "no-store",
        headers: {
          "Accept": "application/vnd.github+json",
          "Authorization": `Bearer ${bgCfg.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(opts.headers || {})
        }
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); if (j.message) msg += `: ${j.message}`; } catch (e) {}
        throw new Error(msg);
      }
      if (res.status === 204) return null;
      return await res.json();
    }

    function bgB64ToUtf8(b64) {
      const bin = atob(String(b64 || "").replace(/\s+/g, ""));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8").decode(bytes);
    }

    async function bgCheckConn() {
      const badge = document.getElementById("bgConnBadge");
      try {
        const info = await bgGhFetch("");
        const txt = info.private ? `연결됨 (${bgCfg.repo})` : `⚠ Public 주의 (${bgCfg.repo})`;
        const col = info.private ? "var(--accent, #3D6B56)" : "var(--danger, #B34037)";
        if (badge) { badge.textContent = txt; badge.style.color = col; }
        const stTxt = document.getElementById("bgConnStatusText");
        if (stTxt) { stTxt.textContent = txt; stTxt.style.color = col; }
        if (!info.private && (bgCfg.allowDirectKey || bgCfg.allowDirectCookie)) {
          toast("경고: Public 저장소에는 API 키·쿠키를 직접 전송하지 마세요! Private으로 변경해 주세요.");
        }
        return true;
      } catch (e) {
        if (badge) { badge.textContent = "연결 실패"; badge.style.color = "var(--danger, #B34037)"; }
        const stTxt = document.getElementById("bgConnStatusText");
        if (stTxt) { stTxt.textContent = "연결 실패 (설정 확인)"; stTxt.style.color = "var(--danger, #B34037)"; }
        toast(`저장소 연결 실패: ${e.message}`);
        return false;
      }
    }

    let bgProgHideTimer = null;
    let bgAutoRefreshing = false;
    function setBgLoadProgress(label, pct, done = false) {
      if (bgAutoRefreshing) return;
      const wrap = document.getElementById("bgLoadProgressWrap");
      const txt = document.getElementById("bgLoadProgressText");
      const pctEl = document.getElementById("bgLoadProgressPct");
      const fill = document.getElementById("bgLoadProgressFill");
      if (!wrap || !txt || !pctEl || !fill) return;
      clearTimeout(bgProgHideTimer);
      wrap.style.display = "block";
      const safePct = Math.max(0, Math.min(100, Math.round(pct)));
      txt.textContent = label;
      pctEl.textContent = `${safePct}%`;
      fill.style.width = `${safePct}%`;
      if (done) {
        bgProgHideTimer = setTimeout(() => {
          wrap.style.display = "none";
          fill.style.width = "0%";
        }, 1200);
      }
    }

    async function bgLoadRuns() {
      const box = document.getElementById("bgRunsList");
      try {
        const data = await bgGhFetch(`/actions/workflows/translate.yml/runs?per_page=5`);
        const runs = data?.workflow_runs || [];
        if (!runs.length) {
          box.innerHTML = `<span class="hint">아직 실행된 백그라운드 번역이 없습니다.</span>`;
          return false;
        }
        let hasActive = false;
        box.innerHTML = runs.map(r => {
          const active = r.status === "queued" || r.status === "in_progress" || r.status === "waiting";
          if (active) hasActive = true;
          const label = r.status === "queued" ? "대기 중" : r.status === "in_progress" ? "번역 중..." : (r.conclusion === "success" ? "완료" : (r.conclusion || "실패"));
          const t = new Date(r.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
          return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; border:1px solid var(--border); border-radius:8px; margin-bottom:6px; font-size:12px;">
            <div><strong>#${r.run_number}</strong> · <span>${label}</span> · <span style="color:var(--text-muted);">${t}</span></div>
            <div style="display:flex; gap:6px; align-items:center;">
              <a href="${r.html_url}" target="_blank" rel="noopener" style="color:var(--accent, #3D6B56); text-decoration:none; font-weight:600;">로그</a>
              ${active
                ? `<button type="button" class="btn-danger" data-bg-cancel="${r.id}" style="font-size:11px; padding:3px 7px;">중단</button>`
                : `<button type="button" class="btn-danger" data-bg-del-run="${r.id}" style="font-size:11px; padding:3px 7px;">삭제</button>`}
            </div>
          </div>`;
        }).join("");
        box.querySelectorAll("[data-bg-cancel]").forEach(btn => {
          btn.addEventListener("click", async () => {
            try {
              await bgGhFetch(`/actions/runs/${btn.dataset.bgCancel}/cancel`, { method: "POST" });
              toast("중단을 요청했습니다.");
              setTimeout(bgRefreshAll, 1500);
            } catch (e) { toast(`중단 실패: ${e.message}`); }
          });
        });
        box.querySelectorAll("[data-bg-del-run]").forEach(btn => {
          btn.addEventListener("click", () => {
            openBgSecWarn(
              "실행 기록 삭제",
              "이 GitHub Actions 실행 기록과 로그를 삭제할까요?",
              async (ok) => {
                if (!ok) return;
                try {
                  await bgGhFetch(`/actions/runs/${btn.dataset.bgDelRun}`, { method: "DELETE" });
                  const card = btn.closest("div[style*='border-radius']");
                  if (card) card.remove();
                  toast("실행 기록을 삭제했습니다.");
                  setTimeout(() => bgRefreshAll(true), 600);
                } catch (e) { toast(`삭제 실패: ${e.message}`); }
              }
            );
          });
        });
        return hasActive;
      } catch (e) {
        box.innerHTML = `<span style="color:var(--danger, #B34037); font-size:12px;">실행 내역 로드 실패: ${e.message}</span>`;
        return false;
      }
    }

    async function bgLoadWorks() {
      const box = document.getElementById("bgWorksList");
      try {
        const dirs = await bgGhFetch(`/contents/translations?ref=${encodeURIComponent(bgCfg.branch)}`);
        const works = (Array.isArray(dirs) ? dirs : []).filter(d => d.type === "dir");
        if (!works.length) {
          box.innerHTML = `<span class="hint">아직 저장된 번역본이 없습니다.</span>`;
          return;
        }
        let doneWorks = 0;
        setBgLoadProgress(`저장된 번역본 목록 읽는 중... (0/${works.length})`, 30);
        const rows = await Promise.all(works.map(async w => {
          let files = [];
          try { files = await bgGhFetch(`/contents/translations/${encodeURIComponent(w.name)}?ref=${encodeURIComponent(bgCfg.branch)}`); } catch (e) {}
          const arr = Array.isArray(files) ? files : [];
          const epFiles = arr.filter(f => /^ep_\d+\.json$/.test(f.name)).sort();
          let displayTitle = getLockedWorkTitle(/^n[a-z0-9]+$/i.test(w.name) ? `https://ncode.syosetu.com/${w.name}/` : `https://kakuyomu.jp/works/${w.name}`, "") || `작품 #${w.name}`;
          let statText = "";
          let metaObj = null;
          let statusObj = null;
          if (arr.some(f => f.name === "meta.json")) {
            try {
              const metaData = await bgGhFetch(`/contents/translations/${encodeURIComponent(w.name)}/meta.json?ref=${encodeURIComponent(bgCfg.branch)}`);
              metaObj = JSON.parse(bgB64ToUtf8(metaData.content));
              if (metaObj.workTitleKo || metaObj.workTitle) displayTitle = metaObj.workTitleKo || metaObj.workTitle;
              if (metaObj.lastRunStats) {
                const st = metaObj.lastRunStats;
                statText = ` · ${st.model || ""} · ${st.apiCalls || 0}콜`;
              }
            } catch (e) {}
          }
          if (arr.some(f => f.name === "status.json")) {
            try {
              const sData = await bgGhFetch(`/contents/translations/${encodeURIComponent(w.name)}/status.json?ref=${encodeURIComponent(bgCfg.branch)}`);
              statusObj = JSON.parse(bgB64ToUtf8(sData.content));
            } catch (e) {}
          }
          doneWorks += 1;
          setBgLoadProgress(`저장된 번역본 읽는 중... (${doneWorks}/${works.length})`, 30 + (doneWorks / works.length) * 65);
          return { id: w.name, displayTitle, statText, metaObj, statusObj, epFiles };
        }));

        const fmtEta = (sec) => {
          if (!Number.isFinite(sec) || sec <= 0) return "";
          if (sec < 60) return `약 ${sec}초 남음`;
          const m = Math.floor(sec / 60);
          return m < 60 ? `약 ${m}분 남음` : `약 ${Math.floor(m / 60)}시간 ${m % 60}분 남음`;
        };
        const renderStatusHtml = (s) => {
          if (!s) return "";
          if (s.phase === "running" && s.totalEps > 0) {
            const p = Math.max(0, Math.min(100, Math.round(((s.completedEps || 0) / s.totalEps) * 100)));
            const eta = fmtEta(s.etaSec);
            return `<div style="width:100%; margin-top:6px;">
              <div style="display:flex; justify-content:space-between; font-size:11px; color:var(--text-muted); margin-bottom:3px;">
                <span>진행 중: ${s.completedEps || 0}/${s.totalEps}화 (${s.label || "번역 중"})</span>
                <span><strong>${p}%</strong>${eta ? " · " + eta : ""}</span>
              </div>
              <div style="width:100%; height:6px; border-radius:999px; background:var(--surface-2, #E6ECE8); overflow:hidden;">
                <div style="height:100%; width:${p}%; background:var(--accent, #3D6B56); border-radius:999px;"></div>
              </div>
              ${(Array.isArray(s.recentLogs) && s.recentLogs.length) ? `<pre style="margin:5px 0 0; padding:6px 8px; max-height:130px; overflow:auto; font-size:10.5px; line-height:1.4; border-radius:6px; background:var(--surface-2, #EEF2EF); border:1px solid var(--border); white-space:pre-wrap; word-break:break-word;">${s.recentLogs.map(x => String(x || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")).join("\n")}</pre>` : ""}
            </div>`;
          }
          if (s.phase === "error" && s.lastError) {
            const escErr = (x) => String(x || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
            return `<div style="width:100%; margin-top:6px; padding:6px 8px; border-radius:6px; background:rgba(179,64,55,0.08); border:1px solid rgba(179,64,55,0.25); color:var(--danger, #B34037); font-size:11.5px; line-height:1.45;">
              <strong>실패 원인:</strong> ${escErr(s.lastError)}
              ${(Array.isArray(s.recentLogs) && s.recentLogs.length) ? `<pre style="margin:5px 0 0; padding:6px 8px; max-height:130px; overflow:auto; font-size:10.5px; line-height:1.4; border-radius:6px; background:var(--bg-surface, #fff); border:1px solid rgba(179,64,55,0.2); color:var(--text, #222); white-space:pre-wrap; word-break:break-word;">${s.recentLogs.map(escErr).join("\n")}</pre>` : ""}
            </div>`;
          }
          if (Array.isArray(s.recentLogs) && s.recentLogs.length) {
            const esc = (x) => String(x || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
            return `<details open style="width:100%; margin-top:6px;">
              <summary style="cursor:pointer; font-size:11px; color:var(--text-muted);">최근 실행 로그 (${s.recentLogs.length}줄)</summary>
              <pre style="margin:4px 0 0; padding:6px 8px; max-height:130px; overflow:auto; font-size:10.5px; line-height:1.4; border-radius:6px; background:var(--surface-2, #EEF2EF); border:1px solid var(--border); white-space:pre-wrap; word-break:break-word;">${s.recentLogs.map(esc).join("\n")}</pre>
            </details>`;
          }
          return "";
        };

        const liveBox = document.getElementById("bgActiveLiveLog");
        if (liveBox) {
          const candidates = rows
            .filter(w => w.status && (w.status.phase === "running" || w.status.phase === "error" || (Array.isArray(w.status.recentLogs) && w.status.recentLogs.length)))
            .sort((a, b) => {
              const pa = a.status.phase === "running" ? 2 : a.status.phase === "error" ? 1 : 0;
              const pb = b.status.phase === "running" ? 2 : b.status.phase === "error" ? 1 : 0;
              if (pa !== pb) return pb - pa;
              return String(b.status.updatedAt || b.status.startedAt || "").localeCompare(String(a.status.updatedAt || a.status.startedAt || ""));
            });
          const picked = candidates[0];
          if (picked && picked.status) {
            const safeT = String(picked.displayTitle || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
            liveBox.innerHTML = `<div style="padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:var(--bg-surface, #fff); font-size:12px;">
              <div style="font-weight:600; margin-bottom:2px;">실시간 진행 로그 · ${safeT}</div>
              ${renderStatusHtml(picked.status)}
            </div>`;
            liveBox.style.display = "block";
          } else {
            liveBox.style.display = "none";
            liveBox.innerHTML = "";
          }
        }

        box.innerHTML = rows.map(w => `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 10px; border:1px solid var(--border); border-radius:8px; margin-bottom:6px; font-size:12px;">
            <div style="min-width:0; flex:1;"><strong>${String(w.displayTitle || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</strong> · <span style="color:var(--accent, #3D6B56); font-weight:600;">완료 ${w.epFiles.length}화</span><span style="color:var(--text-muted);">${String(w.statText || "")}</span></div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn-primary" data-bg-import="${w.id}" style="font-size:12px; padding:4px 9px;">앱으로 불러오기 (PDF 출력)</button>
              <button type="button" class="btn-danger" data-bg-del-work="${w.id}" style="font-size:12px; padding:4px 8px;">삭제</button>
            </div>
            ${renderStatusHtml(w.statusObj)}
          </div>
        `).join("");

        box.querySelectorAll("[data-bg-import]").forEach(btn => {
          const hit = rows.find(r => r.id === btn.dataset.bgImport);
          btn.addEventListener("click", () => bgImportWorkIntoApp(hit, btn));
        });
        box.querySelectorAll("[data-bg-del-work]").forEach(btn => {
          const hit = rows.find(r => r.id === btn.dataset.bgDelWork);
          btn.addEventListener("click", () => {
            openBgSecWarn(
              "저장된 번역본 삭제",
              `'${hit.displayTitle}'의 번역 파일(GitHub Private 저장소 translations/${hit.id}/)을 모두 삭제할까요? 삭제 후 되돌릴 수 없습니다.`,
              async (ok) => {
                if (!ok) return;
                btn.disabled = true;
                btn.textContent = "삭제 중...";
                try {
                  setBgLoadProgress(`'${hit.displayTitle}' 삭제 중...`, 30);
                  const prefix = `translations/${hit.id}/`;
                  let fastDeleted = false;
                  try {
                    const refData = await bgGhFetch(`/git/ref/heads/${encodeURIComponent(bgCfg.branch)}`);
                    const headSha = refData?.object?.sha;
                    const commitData = await bgGhFetch(`/git/commits/${headSha}`);
                    const baseTreeSha = commitData?.tree?.sha;
                    const treeData = await bgGhFetch(`/git/trees/${baseTreeSha}?recursive=1`);
                    const removeItems = (treeData?.tree || [])
                      .filter(t => t.type === "blob" && t.path.startsWith(prefix))
                      .map(t => ({ path: t.path, mode: "100644", type: "blob", sha: null }));
                    if (removeItems.length) {
                      const newTree = await bgGhFetch(`/git/trees`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ base_tree: baseTreeSha, tree: removeItems })
                      });
                      const newCommit = await bgGhFetch(`/git/commits`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          message: `Delete translations/${hit.id}/`,
                          tree: newTree.sha,
                          parents: [headSha]
                        })
                      });
                      await bgGhFetch(`/git/refs/heads/${encodeURIComponent(bgCfg.branch)}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ sha: newCommit.sha, force: false })
                      });
                    }
                    fastDeleted = true;
                  } catch (treeErr) {
                    console.warn("Git Tree 일괄 삭제 폴백:", treeErr);
                  }
                  if (!fastDeleted) {
                    const files = await bgGhFetch(`/contents/translations/${encodeURIComponent(hit.id)}?ref=${encodeURIComponent(bgCfg.branch)}`);
                    const delList = Array.isArray(files) ? files : [];
                    for (let i = 0; i < delList.length; i++) {
                      const f = delList[i];
                      setBgLoadProgress(`'${hit.displayTitle}' 삭제 중... (${i + 1}/${delList.length})`, ((i + 1) / Math.max(1, delList.length)) * 100);
                      await bgGhFetch(`/contents/${f.path}`, {
                        method: "DELETE",
                        body: JSON.stringify({ message: `Delete ${f.path}`, sha: f.sha, branch: bgCfg.branch })
                      });
                    }
                  }
                  const card = btn.closest("div[style*='border-radius']");
                  if (card) card.remove();
                  setBgLoadProgress(`'${hit.displayTitle}' 삭제 완료`, 100, true);
                  toast(`'${hit.displayTitle}' 저장본을 삭제했습니다.`);
                  setTimeout(() => bgRefreshAll(true), 400);
                } catch (e) {
                  toast(`삭제 실패: ${e.message}`);
                  btn.disabled = false;
                  btn.textContent = "삭제";
                }
              }
            );
          });
        });
      } catch (e) {
        if (String(e.message).includes("404")) {
          box.innerHTML = `<span class="hint">아직 translations/ 폴더가 없습니다. 첫 번역을 실행하면 자동 생성됩니다.</span>`;
        } else {
          box.innerHTML = `<span style="color:var(--danger, #B34037); font-size:12px;">저장본 로드 실패: ${e.message}</span>`;
        }
      }
    }

    async function bgImportWorkIntoApp(workRow, btn) {
      if (!workRow || !workRow.epFiles.length) return toast("불러올 완료 회차가 없습니다.");
      const oldTxt = btn.textContent;
      btn.disabled = true;
      btn.textContent = "불러오는 중...";
      try {
        const imported = [];
        const totalEps = workRow.epFiles.length;
        setBgLoadProgress(`번역본 불러오는 중... (0/${totalEps}화)`, 5);
        for (let i = 0; i < totalEps; i++) {
          const f = workRow.epFiles[i];
          btn.textContent = `불러오는 중 (${i + 1}/${totalEps})`;
          setBgLoadProgress(`번역본 불러오는 중... (${i + 1}/${totalEps}화 · ${f.name})`, ((i + 1) / totalEps) * 95);
          const data = await bgGhFetch(`/contents/translations/${encodeURIComponent(workRow.id)}/${encodeURIComponent(f.name)}?ref=${encodeURIComponent(bgCfg.branch)}`);
          const ep = JSON.parse(bgB64ToUtf8(data.content));
          imported.push({
            episodeIndex: ep.episodeIndex,
            url: ep.url,
            workTitle: ep.workTitle || workRow.id,
            workTitleKo: ep.workTitleKo || "",
            chapterTitle: ep.chapterTitleKo || ep.chapterTitle || "",
            chapterTitleOrig: ep.chapterTitle || "",
            isFirstInChapter: Boolean(ep.isFirstInChapter),
            titleOrig: ep.titleOrig || "",
            titleKo: ep.titleKo || "",
            parasOrig: Array.isArray(ep.parasOrig) ? ep.parasOrig : [],
            parasKo: Array.isArray(ep.parasKo) ? ep.parasKo : [],
            savedAt: Date.now()
          });
        }
        imported.sort((a, b) => (a.episodeIndex || 0) - (b.episodeIndex || 0));
        if (imported[0].workTitleKo) {
          applyLockedWorkTitle(imported[0].url, imported[0].workTitle, imported[0].workTitleKo);
        }
        if (workRow.metaObj?.workStructure && typeof setLockedWorkStructure === "function") {
          setLockedWorkStructure(imported[0].url, imported[0].workTitle, workRow.metaObj.workStructure);
        }
        imported.forEach(it => {
          const k = it.url ? normalizeEpUrl(it.url) : "";
          if (k) cache = cache.filter(c => !(c.url && normalizeEpUrl(c.url) === k));
          cache.unshift(it);
        });
        saveCache();

        batchState.workTitle = imported[0].workTitle || workRow.id;
        batchState.workTitleKo = imported[0].workTitleKo || getLockedWorkTitle(imported[0].url, batchState.workTitle) || "";
        batchState.episodes = imported.map(it => ({
          url: it.url,
          title: it.titleKo || it.titleOrig,
          titleOrig: it.titleOrig,
          titleKo: it.titleKo,
          chapterTitle: it.chapterTitle,
          episodeIndex: it.episodeIndex,
          globalIndex: it.episodeIndex,
          isFirstInChapter: it.isFirstInChapter
        }));
        batchState.results = imported.slice();
        const brr = document.getElementById("batchRangeRow");
        if (brr) brr.style.display = "none";
        const bp = document.getElementById("batchPanel");
        if (bp) bp.style.display = "block";
        const bwt = document.getElementById("batchWorkTitle");
        if (bwt) bwt.textContent = batchState.workTitleKo || batchState.workTitle;
        const bci = document.getElementById("batchCountInfo");
        if (bci) bci.textContent = `백그라운드 ${imported.length}화 불러옴`;
        const firstEpUrl = String(imported[0]?.url || "").trim();
        let sourceWorkUrl = "";
        const km = firstEpUrl.match(/^(https?:\/\/kakuyomu\.jp\/works\/\d+)/i);
        const nm = firstEpUrl.match(/^(https?:\/\/(?:ncode|novel18)\.syosetu\.com\/[a-z0-9]+\/?)/i);
        if (km) sourceWorkUrl = km[1];
        else if (nm) sourceWorkUrl = nm[1].endsWith("/") ? nm[1] : nm[1] + "/";
        else if (/^\d+$/.test(workRow.id)) sourceWorkUrl = `https://kakuyomu.jp/works/${workRow.id}`;
        else if (/^n[a-z0-9]+$/i.test(workRow.id)) sourceWorkUrl = `https://ncode.syosetu.com/${workRow.id.toLowerCase()}/`;
        if (sourceWorkUrl) {
          batchState.sourceWorkUrl = sourceWorkUrl;
          const sRow = document.getElementById("batchSourceUrlRow");
          const sLink = document.getElementById("batchSourceUrlLink");
          if (sLink) { sLink.href = sourceWorkUrl; sLink.textContent = sourceWorkUrl; }
          if (sRow) sRow.style.display = "flex";
          const bgUrlIn = document.getElementById("bgWorkUrlInput");
          if (bgUrlIn && !bgUrlIn.value.trim()) bgUrlIn.value = sourceWorkUrl;
        }
        renderBatchTocGrid();
        renderEpisode(imported[0]);
        if (bp) bp.scrollIntoView({ behavior: "smooth", block: "nearest" });
        setBgLoadProgress(`불러오기 완료! (${imported.length}화)`, 100, true);
        toast(`${imported.length}화를 불러왔습니다! 전체 목차·전체 저장(PDF/DOC/TXT)을 바로 사용할 수 있어요.`);
      } catch (e) {
        toast(`불러오기 실패: ${e.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = oldTxt;
      }
    }

    async function bgRefreshAll(isAuto = false) {
      if (!bgCfg.repo || !bgCfg.token) return;
      const lbl = document.getElementById("bgAutoLabel");
      bgAutoRefreshing = Boolean(isAuto);
      if (isAuto && lbl) {
        lbl.innerHTML = `<span class="bg-spinner"></span>갱신 중...`;
      } else {
        setBgLoadProgress("실행 현황 새로고침 중...", 15);
      }
      let hasActive = false;
      try {
        hasActive = await bgLoadRuns();
        if (!isAuto) setBgLoadProgress("저장된 번역본 확인 중...", 30);
        await bgLoadWorks();
        if (!isAuto) setBgLoadProgress("새로고침 완료", 100, true);
      } finally {
        bgAutoRefreshing = false;
      }
      clearTimeout(bgPollTimer);
      if (lbl) {
        if (hasActive && document.getElementById("bgPanel").style.display !== "none") {
          lbl.textContent = "진행 중 · 7초마다 자동 갱신";
          bgPollTimer = setTimeout(() => bgRefreshAll(true), 7000);
        } else {
          lbl.textContent = "실행 후 앱을 꺼 두셔도 서버에서 계속 진행됩니다.";
        }
      }
    }

    window.__appEnvMode = "local";
    window.__modeSnapshots = { local: null, bg: null };

    function captureModeSnapshot() {
      const bp = document.getElementById("batchPanel");
      return {
        currentEpisode: currentEpisode ? { ...currentEpisode } : null,
        batchState: {
          workTitle: batchState.workTitle || "",
          workTitleKo: batchState.workTitleKo || "",
          episodes: Array.isArray(batchState.episodes) ? batchState.episodes.slice() : [],
          results: Array.isArray(batchState.results) ? batchState.results.slice() : [],
          running: false,
          stopRequested: false
        },
        batchPanelVisible: bp ? bp.style.display === "block" : false,
        batchWorkTitle: document.getElementById("batchWorkTitle")?.textContent || "소설 목차",
        batchCountInfo: document.getElementById("batchCountInfo")?.textContent || ""
      };
    }

    function clearActiveNovelUI(emptyMsg = "") {
      currentEpisode = null;
      batchState = { workTitle: "", workTitleKo: "", episodes: [], results: [], running: false, stopRequested: false };
      const bp = document.getElementById("batchPanel");
      if (bp) bp.style.display = "none";
      const grid = document.getElementById("batchTocGrid");
      if (grid) grid.innerHTML = "";
      const sRow = document.getElementById("batchSourceUrlRow");
      if (sRow) sRow.style.display = "none";
      const meta = document.getElementById("readerMeta");
      const chap = document.getElementById("readerChapter");
      const title = document.getElementById("readerTitle");
      const box = document.getElementById("readerContent");
      const rExit = document.getElementById("readerExitBtn");
      if (meta) { meta.textContent = ""; meta.style.display = "none"; }
      if (chap) { chap.textContent = ""; chap.style.display = "none"; }
      if (title) { title.textContent = ""; title.style.display = "none"; }
      if (rExit) rExit.style.display = "none";
      if (box) {
        box.innerHTML = `<div class="empty-state" style="padding:36px 16px; text-align:center; color:var(--text-muted); font-size:13.5px;">${emptyMsg || (window.__appEnvMode === "bg" ? "백그라운드 저장된 번역본에서 '앱으로 불러오기'를 누르면 여기에 표시됩니다." : "카쿠요무 또는 나로우 주소를 입력하거나 일본어 원문을 붙여넣어 주세요.")}</div>`;
      }
      ["prevEpBtn", "nextEpBtn", "retranslateBtn", "downloadBtn", "exportTxtBtn", "exportDocBtn", "exportPdfBtn", "openExportPickerBtn"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = true;
      });
    }

    function restoreModeSnapshot(snap) {
      if (!snap || (!snap.currentEpisode && !snap.batchPanelVisible)) {
        clearActiveNovelUI();
        return;
      }
      batchState = {
        ...snap.batchState,
        episodes: snap.batchState.episodes.slice(),
        results: snap.batchState.results.slice()
      };
      const bp = document.getElementById("batchPanel");
      if (bp) bp.style.display = snap.batchPanelVisible ? "block" : "none";
      const bwt = document.getElementById("batchWorkTitle");
      if (bwt) bwt.textContent = snap.batchWorkTitle || "소설 목차";
      const bci = document.getElementById("batchCountInfo");
      if (bci) bci.textContent = snap.batchCountInfo || "";
      const sRow = document.getElementById("batchSourceUrlRow");
      const sLink = document.getElementById("batchSourceUrlLink");
      if (batchState.sourceWorkUrl && sRow && sLink) {
        sLink.href = batchState.sourceWorkUrl;
        sLink.textContent = batchState.sourceWorkUrl;
        sRow.style.display = "flex";
      } else if (sRow) {
        sRow.style.display = "none";
      }
      const hasRes = batchState.results.length > 0;
      ["exportTxtBtn", "exportDocBtn", "exportPdfBtn", "openExportPickerBtn"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = !hasRes;
      });
      if (snap.batchPanelVisible) renderBatchTocGrid();
      if (snap.currentEpisode) {
        renderEpisode(snap.currentEpisode);
      } else {
        const box = document.getElementById("readerContent");
        if (box) box.innerHTML = "";
        const rExit = document.getElementById("readerExitBtn");
        if (rExit) rExit.style.display = "none";
      }
    }

    function exitCurrentNovel() {
      const m = window.__appEnvMode === "bg" ? "bg" : "local";
      window.__modeSnapshots[m] = null;
      clearActiveNovelUI();
      toast("열려 있던 소설에서 나왔습니다. (저장된 번역 기록은 유지됩니다)");
    }
    document.getElementById("batchSourceUrlCopyBtn")?.addEventListener("click", async () => {
      const u = (document.getElementById("batchSourceUrlLink")?.textContent || "").trim();
      if (!u) return;
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(u);
        else {
          const ta = document.createElement("textarea");
          ta.value = u; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
        }
        toast("원본 작품 링크를 복사했습니다!");
      } catch {
        toast("복사에 실패했습니다.");
      }
    });
    document.getElementById("exitNovelBtn")?.addEventListener("click", exitCurrentNovel);
    document.getElementById("readerExitBtn")?.addEventListener("click", exitCurrentNovel);

    function setEnvMode(mode, switchTab = true) {
      const prevMode = window.__appEnvMode === "bg" ? "bg" : "local";
      const isBg = mode === "bg";
      const nextMode = isBg ? "bg" : "local";
      if (prevMode !== nextMode) {
        window.__modeSnapshots[prevMode] = captureModeSnapshot();
      }
      window.__appEnvMode = nextMode;
      document.querySelectorAll(".env-mode-btn").forEach(b => {
        const on = b.dataset.envMode === window.__appEnvMode;
        b.style.background = on ? "var(--accent, #3D6B56)" : "transparent";
        b.style.color = on ? "#fff" : "var(--text-muted)";
      });
      const localTabs = document.getElementById("localModeTabs");
      const urlP = document.getElementById("urlPanel");
      const textP = document.getElementById("textPanel");
      const bgP = document.getElementById("bgPanel");
      const brr = document.getElementById("batchRangeRow");
      if (isBg) {
        if (localTabs) localTabs.style.display = "none";
        if (urlP) urlP.style.display = "none";
        if (textP) textP.style.display = "none";
        if (bgP) bgP.style.display = "block";
        if (brr) brr.style.display = "none";
        if (prevMode !== nextMode) restoreModeSnapshot(window.__modeSnapshots.bg);
        if (typeof window.__onOpenBgTab === "function") window.__onOpenBgTab();
      } else {
        if (localTabs) localTabs.style.display = "";
        if (bgP) bgP.style.display = "none";
        if (brr) brr.style.display = "";
        if (prevMode !== nextMode) restoreModeSnapshot(window.__modeSnapshots.local);
        if (switchTab) {
          const urlTab = document.querySelector('.mode-tab[data-mode="url"]');
          if (urlTab) urlTab.click();
        }
      }
    }
    document.querySelectorAll(".env-mode-btn").forEach(b => {
      b.addEventListener("click", () => setEnvMode(b.dataset.envMode, true));
    });
    document.querySelectorAll(".mode-tab").forEach(t => {
      t.addEventListener("click", () => {
        setEnvMode(t.dataset.mode === "bg" ? "bg" : "local", false);
      });
    });

    function updateBgSyncedSummary() {
      const el = document.getElementById("bgSyncedSummary");
      if (!el) return;
      const tCfg = getBgTransCfg();
      const prov = tCfg.provider || "gemini";
      const activeModel = prov === "openai" ? tCfg.openaiModel : prov === "anthropic" ? tCfg.anthropicModel : tCfg.geminiModel;
      const qNames = { keep: "따옴표 유지(「」)", curved: "둥근(“”)", straight: '직선("")', corner: "낫표 통일(「」)" };
      const parts = [];
      parts.push(activeModel || bgCfg.model || "gemini-3.6-flash");
      parts.push(`청크 ${tCfg.chunkChars || 3200}자`);
      if (prov === "gemini") parts.push(`thinking ${tCfg.thinkingLevel || "모델 자동"}`);
      parts.push(qNames[tCfg.quoteStyle || "keep"] || "따옴표 유지(「」)");
      if ((tCfg.transNote || "").trim()) parts.push("번역 노트");
      if ((tCfg.replaceRules || "").trim()) parts.push("치환 규칙");
      parts.push(bgCfg.allowDirectKey ? "직접 키 전송" : "Secrets");
      if (document.getElementById("bgPackShortEps")?.checked) parts.push("짧은화묶기");
      if (bgCfg.allowDirectCookie) parts.push("쿠키 직접 전송");
      el.textContent = `현재 설정: ${parts.join(" · ")}`;
    }
    window.__onOpenBgTab = () => {
      updateBgSyncedSummary();
      // 로컬 URL과 백그라운드 URL은 독립적으로 유지합니다.
      if (bgCfg.repo && bgCfg.token) {
        bgCheckConn().then(ok => { if (ok) bgRefreshAll(); });
      }
    };
    document.getElementById("bgEditSyncedBtn")?.addEventListener("click", () => {
      openSettings();
      const pTab = document.querySelector('.modal-tab[data-tab="api"]');
      if (pTab) pTab.click();
    });
    window.__bgPrefetchedToc = null;
    async function bgFetchTocInfo(showToast = true) {
      const rawUrl = (document.getElementById("bgWorkUrlInput")?.value || "").trim();
      const workUrl = extractWorkMainUrl(rawUrl) || rawUrl;
      if (!isNovelWorkUrl(workUrl)) {
        if (showToast) toast("올바른 카쿠요무 또는 나로우 URL을 먼저 입력해 주세요.");
        return null;
      }
      if (!isNative || typeof callBridge !== "function") {
        if (showToast) toast("목차 사전 확인은 iPad 앱(.ipa) 환경에서 동작합니다.");
        return null;
      }
      const btn = document.getElementById("bgCheckTocBtn");
      const badge = document.getElementById("bgTocInfoBadge");
      const oldTxt = btn ? btn.textContent : "목차 확인";
      if (btn) { btn.disabled = true; btn.textContent = "확인 중..."; }
      try {
        const toc = await callBridge("fetchWorkToc", { url: workUrl });
        const eps = Array.isArray(toc?.episodes) ? toc.episodes : [];
        window.__bgPrefetchedToc = {
          url: workUrl,
          workTitle: String(toc?.workTitle || "").trim(),
          episodes: eps
        };
        if (badge) {
          badge.textContent = `✓ 목차 확인됨: ${toc?.workTitle || "소설"} · 총 ${eps.length}화 (API 호출 0회)`;
          badge.style.display = "block";
        }
        if (showToast) toast(`총 ${eps.length}화 확인 완료! (API 호출 0회)`);
        return window.__bgPrefetchedToc;
      } catch (e) {
        if (badge) {
          badge.textContent = `목차 확인 실패: ${e.message || e}`;
          badge.style.display = "block";
        }
        if (showToast) toast(`목차 확인 실패: ${e.message || e}`);
        return null;
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = oldTxt; }
      }
    }
    document.getElementById("bgCheckTocBtn")?.addEventListener("click", () => bgFetchTocInfo(true));
    document.getElementById("bgOpenStructBtn")?.addEventListener("click", async () => {
      if (!getStructureSourceEpisodes().length) {
        const fetched = await bgFetchTocInfo(false);
        if (!fetched?.episodes?.length) return toast("먼저 올바른 작품 URL을 입력하고 '목차 확인'을 눌러 주세요.");
      }
      if (typeof openStructureModal === "function") openStructureModal();
    });
    document.getElementById("bgPackShortEps")?.addEventListener("change", updateBgSyncedSummary);
    document.getElementById("bgOpenBetaBtn")?.addEventListener("click", () => {
      if (typeof openBetaOptModal === "function") openBetaOptModal();
    });
    let bgSecWarnCb = null;
    function openBgSecWarn(title, msg, onResult) {
      const m = document.getElementById("bgSecWarnModal");
      if (!m) { onResult(true); return; }
      document.getElementById("bgSecWarnTitle").textContent = title;
      document.getElementById("bgSecWarnMsg").textContent = msg;
      bgSecWarnCb = onResult;
      m.classList.add("open");
    }
    function closeBgSecWarn(accepted) {
      const m = document.getElementById("bgSecWarnModal");
      if (m) m.classList.remove("open");
      const cb = bgSecWarnCb;
      bgSecWarnCb = null;
      if (cb) cb(accepted);
    }
    document.getElementById("bgSecWarnOkBtn")?.addEventListener("click", () => closeBgSecWarn(true));
    document.getElementById("bgSecWarnCancelBtn")?.addEventListener("click", () => closeBgSecWarn(false));
    document.getElementById("bgSecWarnCloseBtn")?.addEventListener("click", () => closeBgSecWarn(false));

    document.getElementById("bgAllowDirectKey")?.addEventListener("change", (e) => {
      if (e.target.checked) {
        openBgSecWarn(
          "API 키 직접 전송 · 보안 경고",
          "반드시 Private(비공개) 저장소에서만 사용하세요!\n\n앱에서 API 키를 직접 전송하면 GitHub Actions 실행 기록 메타데이터에 평문으로 남을 수 있습니다. Public(공개) 저장소에 연결하면 키가 외부에 그대로 노출되어 요금이 청구되거나 차단될 수 있습니다.\n\n연결된 저장소가 Private(비공개)임을 확인하셨나요?",
          (ok) => {
            e.target.checked = ok;
            bgCfg.allowDirectKey = ok;
            saveBgCfg();
            updateBgSyncedSummary();
          }
        );
        return;
      }
      bgCfg.allowDirectKey = false;
      saveBgCfg();
      updateBgSyncedSummary();
    });
    document.getElementById("bgAllowDirectCookie")?.addEventListener("change", (e) => {
      if (e.target.checked) {
        openBgSecWarn(
          "카쿠요무 쿠키 직접 전송 · 보안 경고",
          "반드시 Private(비공개) 저장소에서만 사용하세요!\n\n카쿠요무 로그인 쿠키는 계정 로그인 권한과 같아, Public(공개) 저장소에 전송하면 계정이 타인에게 노출될 수 있습니다. 가능하면 GitHub Secrets(KAKUYOMU_COOKIE) 사용을 권장합니다.\n\n연결된 저장소가 Private(비공개)임을 확인하셨나요?",
          (ok) => {
            e.target.checked = ok;
            bgCfg.allowDirectCookie = ok;
            saveBgCfg();
            updateBgSyncedSummary();
          }
        );
        return;
      }
      bgCfg.allowDirectCookie = false;
      saveBgCfg();
      updateBgSyncedSummary();
    });
    document.getElementById("bgCookieInput")?.addEventListener("input", (e) => {
      bgCfg.cookie = e.target.value.trim();
      saveBgCfg();
    });
    document.getElementById("bgAutoClearCookie")?.addEventListener("change", (e) => {
      bgCfg.autoClearCookie = Boolean(e.target.checked);
      saveBgCfg();
    });
    document.getElementById("bgClearCookieBtn")?.addEventListener("click", () => {
      bgCfg.cookie = "";
      saveBgCfg();
      const el = document.getElementById("bgCookieInput");
      if (el) el.value = "";
      toast("저장된 카쿠요무 쿠키를 지웠습니다.");
    });
    async function bgFetchNativeCookie(copyToo = false) {
      if (!isNative || typeof callBridge !== "function") {
        toast("iOS/iPadOS 앱 안에서만 로그인 쿠키를 직접 불러올 수 있습니다.");
        return null;
      }
      try {
        const res = await callBridge("getKakuyomuCookie", { copy: copyToo });
        if (!res || !res.cookie) {
          toast("앱에 저장된 카쿠요무 쿠키가 없습니다. 먼저 '카쿠요무 로그인'을 해 주세요.");
          return null;
        }
        return res;
      } catch (e) {
        toast(`쿠키 불러오기 실패: ${e.message || e}`);
        return null;
      }
    }
    document.getElementById("bgLoadNativeCookieBtn")?.addEventListener("click", async () => {
      const res = await bgFetchNativeCookie(false);
      if (!res) return;
      bgCfg.cookie = res.cookie;
      saveBgCfg();
      const el = document.getElementById("bgCookieInput");
      if (el) el.value = res.cookie;
      toast(`카쿠요무 쿠키 ${res.count || 0}개를 불러왔습니다! (HttpOnly 포함)`);
    });
    document.getElementById("bgCopyCookieBtn")?.addEventListener("click", async () => {
      const cur = (document.getElementById("bgCookieInput")?.value || bgCfg.cookie || "").trim();
      if (cur) {
        try {
          if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(cur);
          else {
            const ta = document.createElement("textarea");
            ta.value = cur; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
          }
          toast("쿠키를 클립보드에 복사했습니다! GitHub Secret 'KAKUYOMU_COOKIE'에 붙여 넣으세요.");
          return;
        } catch {}
      }
      const res = await bgFetchNativeCookie(true);
      if (!res) return;
      toast(res.copied
        ? `앱 로그인 쿠키 ${res.count || 0}개를 클립보드에 복사했습니다! 'KAKUYOMU_COOKIE' Secret에 붙여 넣으세요.`
        : "복사에 실패했습니다. 먼저 '앱 로그인 쿠키 불러오기'를 눌러 주세요.");
    });
    function updateBgSecretsLink() {
      const a = document.getElementById("bgSecretsLink");
      if (!a) return;
      const raw = (document.getElementById("bgRepoInput")?.value || bgCfg.repo || "").trim()
        .replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
      if (raw && raw.includes("/")) {
        a.href = `https://github.com/${raw}/settings/secrets/actions`;
        a.textContent = `${raw} Secrets 설정 열기 ↗`;
      } else {
        a.href = "https://github.com/settings/repositories";
        a.textContent = "저장소 Secrets 설정 열기 ↗";
      }
    }
    document.getElementById("bgRepoInput")?.addEventListener("input", updateBgSecretsLink);
    document.getElementById("bgOpenSettingsShortcutBtn")?.addEventListener("click", () => {
      if (window.__appEnvMode !== "bg") setEnvMode("bg", true);
      openSettings();
      const bgTab = document.querySelector('.modal-tab[data-tab="bg"]');
      if (bgTab) { bgTab.style.display = ""; bgTab.click(); }
      updateBgSecretsLink();
    });
    document.getElementById("bgSaveConnBtn")?.addEventListener("click", async () => {
      bgCfg.repo = document.getElementById("bgRepoInput").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
      bgCfg.branch = document.getElementById("bgBranchInput").value.trim() || "main";
      bgCfg.token = document.getElementById("bgTokenInput").value.trim();
      saveBgCfg();
      const ok = await bgCheckConn();
      if (ok) {
        toast("Private 저장소에 연결되었습니다!");
        bgRefreshAll();
      }
    });
    document.getElementById("bgClearConnBtn")?.addEventListener("click", () => {
      bgCfg.token = "";
      saveBgCfg();
      document.getElementById("bgTokenInput").value = "";
      document.getElementById("bgConnBadge").textContent = "미연결";
      document.getElementById("bgConnBadge").style.color = "var(--text-muted)";
      const stTxt = document.getElementById("bgConnStatusText"); if (stTxt) { stTxt.textContent = "미연결 (설정에서 Private 저장소 연결)"; stTxt.style.color = "var(--text-muted)"; }
      toast("토큰을 지웠습니다.");
    });
    document.getElementById("bgStartBtn")?.addEventListener("click", async () => {
      const rawWorkUrl = document.getElementById("bgWorkUrlInput").value.trim();
      const workUrl = extractWorkMainUrl(rawWorkUrl) || rawWorkUrl;
      if (!isNovelWorkUrl(workUrl)) return toast("지원하는 웹소설 URL(카쿠요무 · 나로우 · 노벨업+ · 알파폴리스)을 입력해 주세요.");
      const tCfg = getBgTransCfg();
      const provider = tCfg.provider || "gemini";
      const activeModel = provider === "openai" ? tCfg.openaiModel : provider === "anthropic" ? tCfg.anthropicModel : tCfg.geminiModel;
      bgCfg.model = activeModel || "gemini-3.6-flash";
      bgCfg.quote = tCfg.quoteStyle || "keep";
      saveBgCfg();
      const rawKeyForProvider = provider === "openai" ? tCfg.openaiKey : provider === "anthropic" ? tCfg.anthropicKey : tCfg.geminiKeys;
      const directKeys = bgCfg.allowDirectKey
        ? String(rawKeyForProvider || "").split(/[\n,]+/).map(k => k.trim()).filter(Boolean).join(",")
        : "";
      if (bgCfg.allowDirectKey && !directKeys) {
        return toast(`직접 전송을 켜두었지만 백그라운드 설정 > API 키 탭에 ${provider} 키가 비어 있습니다.`);
      }
      const lockedTitleKo = getLockedWorkTitle(workUrl, "") || "";
      const lockedStruct = (typeof getLockedWorkStructure === "function") ? (getLockedWorkStructure(workUrl, "") || null) : null;
      const directCookie = bgCfg.allowDirectCookie ? String(bgCfg.cookie || "").trim() : "";
      const settingsPayload = JSON.stringify({
        provider,
        openaiBaseUrl: tCfg.openaiBaseUrl || "https://api.openai.com/v1",
        systemPrompt: tCfg.systemPrompt || DEFAULT_PROMPT,
        transNote: tCfg.transNote || "",
        replaceRules: tCfg.replaceRules || "",
        temperature: tCfg.temperature ?? 0.7,
        thinkingLevel: tCfg.thinkingLevel || "", 
        lockedWorkTitleKo: lockedTitleKo,
        workStructure: lockedStruct,
        forceRetranslate: Boolean(document.getElementById("bgForceRetrans")?.checked),
        packShortEps: Boolean(document.getElementById("bgPackShortEps")?.checked),
        kakuyomuCookie: directCookie,
        pdfOptions: {
          pdfIndent: cfg.pdfIndent !== false,
          pdfFontSize: cfg.pdfFontSize || 10,
          pdfLineHeight: cfg.pdfLineHeight || 1.82,
          pdfAlign: cfg.pdfAlign || "justified",
          pdfPageBreak: cfg.pdfPageBreak !== false,
          pdfIncludeCover: cfg.pdfIncludeCover !== false,
          pdfIncludeToc: Boolean(cfg.pdfIncludeToc),
          pdfShowPageNumbers: cfg.pdfShowPageNumbers !== false,
          pdfShowChapterTitle: cfg.pdfShowChapterTitle !== false,
          pdfChapterOnSingle: Boolean(cfg.pdfChapterOnSingle)
        }
      });
      const btn = document.getElementById("bgStartBtn");
      btn.disabled = true;
      try {
        await bgGhFetch(`/actions/workflows/translate.yml/dispatches`, {
          method: "POST",
          body: JSON.stringify({
            ref: bgCfg.branch,
            inputs: {
              work_url: workUrl,
              start_ep: String(parseInt(document.getElementById("bgStartEpInput").value, 10) || 1),
              end_ep: String(parseInt(document.getElementById("bgEndEpInput").value, 10) || 0),
              model: bgCfg.model,
              chunk_chars: String(parseInt(tCfg.chunkChars, 10) || 3200),
              quote_style: bgCfg.quote,
              temperature: String(tCfg.temperature ?? 0.7),
              thinking_level: String(tCfg.thinkingLevel || ""),
              settings_json: settingsPayload,
              api_keys: directKeys
            }
          })
        });
        if (directCookie && bgCfg.autoClearCookie !== false) {
          bgCfg.cookie = "";
          saveBgCfg();
          const bcEl = document.getElementById("bgCookieInput");
          if (bcEl) bcEl.value = "";
        }
        toast(directCookie && bgCfg.autoClearCookie !== false
          ? "백그라운드 번역을 시작했고, 보안을 위해 앱의 쿠키를 즉시 비웠습니다."
          : "백그라운드 번역을 시작했습니다! 이제 앱을 꺼 두셔도 됩니다.");
        setBgLoadProgress("GitHub Actions 작업 시작 대기 중... (곧 진행률이 표시됩니다)", 10);
        setTimeout(bgRefreshAll, 2500);
      } catch (e) {
        toast(`실행 실패: ${e.message}`);
      } finally {
        btn.disabled = false;
      }
    });
    document.getElementById("bgRefreshBtn")?.addEventListener("click", () => bgRefreshAll(false));

  