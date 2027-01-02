    const bgWorkCache = new Map();
    const bgEpisodeCache = new Map();
    async function mapLimited(list, fn, count=4) {
      let cursor=0;
      const result=new Array(list.length);
      await Promise.all(Array.from({length:Math.min(count,list.length)},async()=>{
        while(cursor<list.length) {
          const i=cursor++;
          result[i]=await fn(list[i],i);
        }
      }));
      return result;
    }
    function epIndex(f) {return Number(f.name.match(/^ep_(\d+)/)?.[1]);}
    const bgCacheKey=(work,f)=>[bgCfg.repo,bgCfg.branch,work.id,f.name,f.sha].join("|");
    async function loadEpisodeFile(work,f) {
      const key=bgCacheKey(work,f);
      if(f.sha && bgEpisodeCache.has(key))return bgEpisodeCache.get(key);
      const data=await bgGhFetch(f.sha ? "/git/blobs/"+encodeURIComponent(f.sha) :
        "/contents/translations/"+encodeURIComponent(work.id)+"/"+encodeURIComponent(f.name)+"?ref="+encodeURIComponent(bgCfg.branch));
      const ep=JSON.parse(bgB64ToUtf8(data.content));
      if(!Array.isArray(ep.parasOrig)||!Array.isArray(ep.parasKo)||Number(ep.episodeIndex)!==epIndex(f))throw Error(f.name+" 형식 확인 필요");
      if(f.sha) {
        if(bgEpisodeCache.size>=120)bgEpisodeCache.delete(bgEpisodeCache.keys().next().value);
        bgEpisodeCache.set(key,ep);
      }
      return ep;
    }
    function showWorkRepair(work,host) {
      host.hidden=!host.hidden;
      if(host.hidden)return;
      host.replaceChildren();
      const controls=document.createElement("div");
      controls.className="repair-controls";
      const field=document.createElement("input");
      field.type="number";field.min="1";field.placeholder="회차 번호";
      field.setAttribute("aria-label","회차 번호");
      const status=document.createElement("div");
      status.className="hint";
      const list=document.createElement("div");
      list.className="repair-episodes";
      const file=()=>work.epFiles.find(f=>epIndex(f)===Number(field.value));
      function button(parent,label,handler) {
        const btn=document.createElement("button");
        btn.type="button";btn.textContent=label;
        btn.onclick=async()=>{
          btn.disabled=true;
          try{await handler(btn);}catch(e){status.textContent=e.message;}
          finally{btn.disabled=false;}
        };
        parent.append(btn);
        return btn;
      }
      function showInventory(rows) {
        list.replaceChildren();
        status.textContent=rows.length ? "미번역 포함 "+rows.length+"화 · 회차를 선택하세요" : "미번역 문단이 없습니다.";
        for(const row of rows)button(list,row.episode+"화 · 미번역 "+row.pending+" / 차단 "+row.held,()=>{
          field.value=row.episode;status.textContent=row.episode+"화 선택 · 차단된 "+row.held+"문단만 보완 가능";
        });
      }
      controls.append(field);
      button(controls,"한 화 열기",async btn=>{
        const f=file();
        if(!f)throw Error("저장된 회차 번호를 입력해 주세요.");
        await bgImportWorkIntoApp({...work,epFiles:[f]},btn);
      });
      button(controls,"차단 문단 보완",async btn=>{
        const f=file();
        if(!f)throw Error("저장된 회차 번호를 입력해 주세요.");
        const ep=await loadEpisodeFile(work,f);
        const n=ep.parasKo.filter((t,i)=>/^\[API 차단[^\]]*PROHIBITED_CONTENT/i.test(t||"") && !ep.manualRows?.[i]).length;
        if(!n)throw Error("이 회차에는 보완할 차단 문단이 없습니다.");
        if(!confirm(ep.episodeIndex+"화의 차단 "+n+"문단만 M2M100으로 보완합니다. GitHub Actions 실행 시간이 사용됩니다. 계속할까요?"))return;
        const num=String(ep.episodeIndex);
        await bgGhFetch("/actions/workflows/translate.yml/dispatches",{method:"POST",body:JSON.stringify({
          ref:bgCfg.branch||"main",inputs:{work_url:ep.url||"saved",start_ep:num,end_ep:num,
            settings_json:JSON.stringify({repairOnly:true,repairWorkId:work.id})}
        })});
        status.textContent=num+"화 보완 시작 · 실행이 끝나면 한 화 열기로 확인하세요.";
        toast(status.textContent);
        setTimeout(()=>bgRefreshAll(false),3000);
      }).className="btn-primary";
      button(controls,"미번역 확인",async()=>{
        let done=0;
        const rows=await mapLimited(work.epFiles,async f=>{
          const ep=await loadEpisodeFile(work,f);
          status.textContent="확인 중 "+(++done)+" / "+work.epFiles.length+"화";
          return {episode:ep.episodeIndex,pending:missingRows(ep),held:ep.parasKo.filter(t=>/^\[API 차단[^\]]*PROHIBITED_CONTENT/i.test(t||"")).length};
        });
        showInventory(rows.filter(x=>x.pending));
      });
      host.append(controls,status,list);
      if(Array.isArray(work.metaObj?.pendingEpisodes))showInventory(work.metaObj.pendingEpisodes);
      else status.textContent="번호로 바로 열거나 미번역 확인으로 전체 회차를 검사하세요.";
    }
    // ===== 앱 내 통합 백그라운드 번역 (Private GitHub Actions 연동) =====
    const APP_WEB_VERSION = "v2027.01.02-7";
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
        window.__bgLatestFailedRunId = null;
        box.innerHTML = runs.map(r => {
          const active = r.status === "queued" || r.status === "in_progress" || r.status === "waiting";
          const failed = !active && r.conclusion !== "success";
          if (active) hasActive = true;
          if (failed && !window.__bgLatestFailedRunId) window.__bgLatestFailedRunId = r.id;
          const label = r.status === "queued" ? "대기 중" : r.status === "in_progress" ? "번역 중..." : (r.conclusion === "success" ? "완료" : (r.conclusion === "cancelled" ? "중단됨" : (r.conclusion || "실패")));
          const t = new Date(r.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
          return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; border:1px solid var(--border); border-radius:8px; margin-bottom:6px; font-size:12px;">
            <div><strong>#${r.run_number}</strong> · <span>${label}</span> · <span style="color:var(--text-muted);">${t}</span></div>
            <div style="display:flex; gap:6px; align-items:center;">
              <a href="${r.html_url}" target="_blank" rel="noopener" style="color:var(--accent, #3D6B56); text-decoration:none; font-weight:600;">로그</a>
              ${failed ? `<button type="button" class="btn-primary" data-bg-rerun="${r.id}" style="font-size:11px; padding:3px 7px;">재시도</button>` : ""}
              ${active
                ? `<button type="button" class="btn-danger" data-bg-cancel="${r.id}" style="font-size:11px; padding:3px 7px;">중단</button>`
                : `<button type="button" class="btn-danger" data-bg-del-run="${r.id}" style="font-size:11px; padding:3px 7px;">삭제</button>`}
            </div>
          </div>`;
        }).join("");
        window.__bgRerunWorkflow = async (runId, btn) => {
          if (!runId) return toast("재시도할 실행 기록을 찾지 못했습니다.");
          if (btn) { btn.disabled = true; btn.textContent = "요청 중..."; }
          try {
            let savedRaw = null;
            try { savedRaw = JSON.parse(localStorage.getItem("kakuyomu_bg_last_dispatch_v1") || "null"); } catch (e) {}
            if (savedRaw && savedRaw.inputs && savedRaw.inputs.work_url) {
              const tCfg = (typeof getBgTransCfg === "function") ? getBgTransCfg() : {};
              const prov = tCfg.provider || "gemini";
              const rawKey = prov === "openai" ? tCfg.openaiKey : prov === "anthropic" ? tCfg.anthropicKey : tCfg.geminiKeys;
              const directKeys = bgCfg.allowDirectKey
                ? String(rawKey || "").split(/[\n,]+/).map(k => k.trim()).filter(Boolean).join(",")
                : "";
              const inputs = { ...savedRaw.inputs, api_keys: directKeys };
              const settings = JSON.parse(inputs.settings_json || "{}");
              if ((settings.provider || "gemini") !== prov)
                return toast("제공자가 바뀌었습니다. 현재 설정에서 번역 시작을 눌러 주세요.");
              delete settings.supplement;
              settings.offlineFallback=useOffline("bg");
              settings.recoverHeld = false;
              settings.geminiRecoveryLimit = recoveryLimit("bg");
              inputs.settings_json = JSON.stringify(settings);
              await bgGhFetch(`/actions/workflows/translate.yml/dispatches`, {
                method: "POST",
                body: JSON.stringify({ ref: bgCfg.branch || "main", inputs })
              });
              toast("최신 코드로 재시도를 시작했습니다! 완료된 회차는 건너뛰고 이어서 진행합니다.");
            } else {
              return toast("이전 코드 실행을 방지하기 위해 현재 설정에서 번역 시작을 눌러 주세요.");
            }
            setBgLoadProgress("재시도 작업 시작 대기 중...", 10);
            setTimeout(() => bgRefreshAll(false), 2500);
          } catch (e) {
            toast(`재시도 실패: ${e.message}`);
            if (btn) { btn.disabled = false; btn.textContent = "재시도"; }
          }
        };
        box.querySelectorAll("[data-bg-rerun]").forEach(btn => {
          btn.addEventListener("click", () => window.__bgRerunWorkflow(btn.dataset.bgRerun, btn));
        });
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
        const rows = await mapLimited(works,async w => {
          const cacheKey=[bgCfg.repo,bgCfg.branch,w.name].join("|");
          const previous=bgWorkCache.get(cacheKey);
          if(w.sha && previous?.sha===w.sha) {
            doneWorks++;
            return {...previous.row,displayTitle:previous.row.metaObj?.workTitleKo || previous.row.displayTitle};
          }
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
          const row={id:w.name,displayTitle,statText,metaObj,statusObj,epFiles};
          if (w.sha && epFiles.length && metaObj) bgWorkCache.set(cacheKey,{sha:w.sha,row});
          return row;
        });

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
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <span><strong>실패 원인:</strong> ${escErr(s.lastError)}</span>
                ${window.__bgLatestFailedRunId ? `<button type="button" class="btn-primary" data-bg-rerun-live="${window.__bgLatestFailedRunId}" style="font-size:11px; padding:3px 8px;">실패한 작업 재시도</button>` : ""}
              </div>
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

        const activeManager=box.querySelector(".repair-box:not([hidden])")?.parentElement?.querySelector("[data-manage]")?.dataset.manage;
        const activeNumber=box.querySelector(".repair-box:not([hidden]) input")?.value;
        box.innerHTML = rows.map(w => `
          <div class="work-record" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding:10px; border:1px solid var(--border); border-radius:12px; margin-bottom:8px; font-size:13px;">
            <div style="min-width:0; flex:1;"><strong>${String(w.displayTitle || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</strong> · <span style="color:var(--accent, #3D6B56); font-weight:600;">저장 ${w.epFiles.length}화${w.metaObj?.pendingEpisodes?.length ? " · 미번역 포함 "+Number(w.metaObj.pendingEpisodes.length)+"화" : ""}</span><span style="color:var(--text-muted);">${String(w.statText || "").replace(/&/g,"&amp;").replace(/</g,"&lt;")}</span></div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" data-manage="${w.id}">회차 관리</button>
              <button type="button" class="btn-primary" data-bg-import="${w.id}" style="font-size:12px; padding:4px 9px;">전체 불러오기</button>
              <button type="button" class="btn-danger" data-bg-del-work="${w.id}" style="font-size:12px; padding:4px 8px;">삭제</button>
            </div>
            <div class="repair-box" hidden></div>
            ${renderStatusHtml(w.statusObj)}
          </div>
        `).join("");

        document.querySelectorAll("[data-bg-rerun-live]").forEach(btn => {
          btn.addEventListener("click", () => window.__bgRerunWorkflow?.(btn.dataset.bgRerunLive, btn));
        });
        box.querySelectorAll("[data-manage]").forEach(btn=>{
          const work=rows.find(w=>w.id===btn.dataset.manage);
          const host=btn.parentElement.parentElement.querySelector(".repair-box");
          btn.onclick=()=>showWorkRepair(work,host);
          if(work.id===activeManager){showWorkRepair(work,host);host.querySelector("input").value=activeNumber||"";}
        });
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
