    async function bgImportWorkIntoApp(workRow, btn) {
      if (!workRow || !workRow.epFiles.length) return toast("불러올 완료 회차가 없습니다.");
      const oldTxt = btn.textContent;
      btn.disabled = true;
      btn.textContent = "불러오는 중...";
      try {
        const totalEps=workRow.epFiles.length;
        let done=0;
        const source=new Map(cache.filter(c=>c.bgFileKey).map(c=>[c.bgFileKey,c]));
        const imported=await mapLimited(workRow.epFiles,async f=>{
          const bgFileKey=bgCacheKey(workRow,f);
          const prev=f.sha && source.get(bgFileKey);
          const ep=prev || await loadEpisodeFile(workRow,f);
          done++;
          btn.textContent="불러오는 중 "+done+"/"+totalEps;
          setBgLoadProgress(btn.textContent,done/totalEps*95);
          if(prev)return prev;
          return {
            bgFileKey,
            offlineRows:ep.offlineRows||{},
            manualRows:ep.manualRows||{},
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
          };
        });
        imported.sort((a, b) => (a.episodeIndex || 0) - (b.episodeIndex || 0));
        if (imported[0].workTitleKo) {
          applyLockedWorkTitle(imported[0].url, imported[0].workTitle, imported[0].workTitleKo);
        }
        if (workRow.metaObj?.workStructure && typeof setLockedWorkStructure === "function") {
          setLockedWorkStructure(imported[0].url, imported[0].workTitle, workRow.metaObj.workStructure);
        }
        const before = cache;
        const byUrl=new Map(before.filter(x=>x.url).map(x=>[normalizeEpUrl(x.url),x]));
        const used=new Set();
        imported.forEach((it,i)=>{
          const previous=it.url?byUrl.get(normalizeEpUrl(it.url)):null;
          if(previous) {
            imported[i]=protectTranslation(it,previous,true);
            used.add(previous);
          }
        });
        cache=[...imported.slice().reverse(),...before.filter(x=>!used.has(x))];
        if (!saveCache()) {
          cache = before;
          throw new Error("저장 공간 부족 · 기존 번역 기록을 유지했습니다.");
        }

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
          if (bgUrlIn && !bgUrlIn.value.trim()) {
            bgUrlIn.value = sourceWorkUrl;
            bgUrlIn.dispatchEvent(new Event("input",{bubbles:true}));
          }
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
        [hasActive] = await Promise.all([bgLoadRuns(),bgLoadWorks()]);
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
          episodes: Array.isArray(batchState.episodes) ? batchState.episodes : [],
          sourceWorkUrl:batchState.sourceWorkUrl, titlePromptShown:batchState.titlePromptShown,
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
        episodes: snap.batchState.episodes,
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
        currentEpisode = null;
        window.PaperUI?.home();
        for (const id of ["readerTitle","readerMeta","readerChapter"]) document.getElementById(id).style.display="none";
        for (const id of ["prevEpBtn","nextEpBtn","retranslateBtn","downloadBtn"]) document.getElementById(id).disabled=true;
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
      window.PaperUI?.home();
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
      if(batchState.running && mode!==window.__appEnvMode)return toast("번역 중에는 모드를 바꿀 수 없어요.");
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
      window.PaperUI?.mode(nextMode);
      window.EpisodeDesk?.refresh("bg");
      window.EpisodeDesk?.refresh("local");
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
      const concVal = parseInt(document.getElementById("bgParallelConcurrency")?.value || "3", 10);
      if (concVal > 1) parts.push(`병렬 ${concVal}`);
      if (document.getElementById("bgRetrySwitchModel")?.checked) parts.push("모델전환");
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
