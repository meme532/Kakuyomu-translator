    function getExportItems() {
      if (batchState.results.length) return batchState.results;
      if (batchState.episodes.length) {
        const list = [];
        batchState.episodes.forEach((ep, idx) => {
          const hit = findSavedEpisode(ep.url);
          if (hit) list.push({ ...hit, episodeIndex: hit.episodeIndex || (idx + 1) });
        });
        if (list.length) return list;
      }
      return currentEpisode ? [currentEpisode] : [];
    }
    function openExportInfo(title, msg, pathHint, payload) {
      lastExportPayload = payload;
      document.getElementById("exportModalTitle").textContent = title;
      document.getElementById("exportModalMsg").textContent = msg;
      document.getElementById("exportModalPath").textContent = pathHint;
      document.getElementById("exportShareAgainBtn").style.display = payload && payload.content ? "inline-flex" : "none";
      document.getElementById("exportModal").classList.add("open");
    }
    async function exportFileSmart(content, filename, mime, plainText) {
      const blob = new Blob([content], { type: mime });
      const file = (typeof File !== "undefined") ? new File([blob], filename, { type: mime }) : null;
      const saveHint = `저장 위치 안내: iPad 공유 창에서 '파일에 저장' 선택 → 파일 앱(나의 iPad 또는 다운로드 폴더) / 파일명: ${filename}`;
      // 1차: iOS/iPadOS WKWebView 기본 공유 시트 (파일에 저장 직접 지원)
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: filename });
          setStatus(`저장/공유 완료: ${filename}`);
          toast(`저장 완료/공유됨: ${filename} (파일 앱에서 선택한 폴더 확인)`);
          return;
        } catch (e) {
          if (e && e.name === "AbortError") {
            setStatus("파일 저장/공유 취소됨");
            return;
          }
        }
      }
      // 2차: 데스크톱/Safari 다운로드 시도 (Blob 해제 지연)
      try {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setStatus(`다운로드 시도됨: ${filename}`);
        toast(`다운로드 시작: ${filename} (브라우저/파일 앱 → 다운로드)`);
      } catch {}
      // 3차: WKWebView가 다운로드를 무시할 때를 대비한 안내/복사 창
      openExportInfo(
        "파일 저장 · 공유 안내",
        `iPad 앱 내부에서는 일반 파일 다운로드가 제한될 수 있습니다. 아래 버튼으로 공유 창에서 '파일에 저장'을 누르거나 전체 텍스트를 복사해 메모/한글 앱에 붙여 넣어 주세요.`,
        saveHint,
        { content, filename, mime, plainText: plainText || String(content) }
      );
    }
    document.getElementById("closeExportModalBtn").addEventListener("click", () => {
      document.getElementById("exportModal").classList.remove("open");
    });
    document.getElementById("exportShareAgainBtn").addEventListener("click", async () => {
      const p = lastExportPayload;
      if (!p || !p.content) return;
      const blob = new Blob([p.content], { type: p.mime });
      try {
        if (typeof File !== "undefined" && navigator.canShare) {
          const f = new File([blob], p.filename, { type: p.mime });
          if (navigator.canShare({ files: [f] })) {
            await navigator.share({ files: [f], title: p.filename });
            toast(`공유/저장 창 열림: ${p.filename}`);
            return;
          }
        }
        if (navigator.share) {
          await navigator.share({ title: p.filename, text: p.plainText || String(p.content) });
          toast("텍스트 공유 창을 열었습니다.");
          return;
        }
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
      toast("이 환경에서는 파일 공유 창을 열 수 없어 '전체 텍스트 복사'를 이용해 주세요.");
    });
    document.getElementById("exportCopyBtn").addEventListener("click", async () => {
      const txt = lastExportPayload.plainText || String(lastExportPayload.content || "");
      if (!txt) return toast("복사할 내용이 없습니다.");
      try {
        await navigator.clipboard.writeText(txt);
        toast("전체 번역본을 클립보드에 복사했습니다!");
      } catch {
        toast("복사에 실패했습니다. 본문을 길게 눌러 복사해 주세요.");
      }
    });

    function buildPdfDocPayload(items, workTitle) {
      const firstUrl = (items[0] && items[0].url) || "";
      const bookTitle = getLockedWorkTitle(firstUrl, workTitle) || workTitleCache[workTitle] || workTitle || "카쿠요무 번역본";
      const epRange = items.length > 1
        ? `총 ${items.length}화 수록`
        : (items[0]?.episodeIndex ? `${items[0].episodeIndex}화` : "1화 수록");
      const dateStr = new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
      const metas = resolveEpisodeDisplayMeta(items, bookTitle);
      const episodes = items.map((ep, i) => {
        const m = metas[i];
        return {
          num: m.globalNum,
          epLabel: m.epLabel,
          chapterTitle: m.chapterBanner,
          title: m.displayTitle,
          paras: Array.isArray(ep.parasKo) ? ep.parasKo.map(p => applyQuoteStyle(String(p || ""))) : []
        };
      });
      const options = {
        indent: cfg.pdfIndent !== false,
        fontSize: Number(cfg.pdfFontSize) || 10,
        lineHeight: Number(cfg.pdfLineHeight) || 1.82,
        align: cfg.pdfAlign || "justified",
        pageBreak: cfg.pdfPageBreak !== false,
        includeCover: cfg.pdfIncludeCover !== false,
        includeToc: Boolean(cfg.pdfIncludeToc),
        showPageNumbers: cfg.pdfShowPageNumbers !== false
      };
      return { title: bookTitle, epRange, dateStr, episodes, options };
    }

    function getSafeExportBase() {
      const raw = getLockedWorkTitle(batchState.episodes[0]?.url || currentEpisode?.url || "", batchState.workTitle || currentEpisode?.workTitle || "")
        || batchState.workTitle || currentEpisode?.workTitle || "kakuyomu";
      return raw.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
    }

    document.getElementById("exportTxtBtn").addEventListener("click", () => {
      const items = getExportItems();
      if (!items.length) return toast("저장할 번역된 회차가 없습니다.");
      const txt = buildExportText(items, batchState.workTitle || currentEpisode?.workTitle || "");
      exportFileSmart(txt, `${getSafeExportBase()}.txt`, "text/plain;charset=utf-8", txt);
    });

    document.getElementById("exportDocBtn").addEventListener("click", () => {
      const items = getExportItems();
      if (!items.length) return toast("저장할 번역된 회차가 없습니다.");
      const wt = batchState.workTitle || currentEpisode?.workTitle || "";
      const docHtml = buildExportHtmlDoc(items, wt);
      const txt = buildExportText(items, wt);
      exportFileSmart(docHtml, `${getSafeExportBase()}.doc`, "application/msword;charset=utf-8", txt);
    });

    document.getElementById("exportPdfBtn").addEventListener("click", async () => {
      const items = getExportItems();
      if (!items.length) return toast("PDF로 저장할 번역된 회차가 없습니다.");
      const wt = batchState.workTitle || currentEpisode?.workTitle || "";
      const printHtml = buildExportHtmlDoc(items, wt);
      const txt = buildExportText(items, wt);
      const base = getSafeExportBase();
      // 새 .ipa 앱에서는 네이티브 iOS 인쇄/PDF 저장 창을 즉시 호출
      if (isNative) {
        try {
          setStatus("인쇄 · PDF 저장 창 여는 중...");
          await callBridge("printHtml", { html: printHtml, title: base, pdfDoc: buildPdfDocPayload(items, wt) });
          setStatus("인쇄 · PDF 저장 창을 열었습니다.");
          return;
        } catch (err) {
          // 구버전 .ipa(printHtml 미지원)인 경우 폴백으로 안내 창 표시
        }
      }
      const prevEp = currentEpisode;
      renderBatchToReader(items, wt);
      setTimeout(() => {
        try { window.print(); } catch {}
        openExportInfo(
          "Pretendard PDF 인쇄 · 저장",
          "새 .ipa를 설치하시면 앱 안에서 바로 iOS 인쇄/PDF 저장 창이 뜹니다. 지금 구버전 앱에서는 아래 [파일에 저장 / 공유 열기]로 인쇄용 HTML을 저장한 뒤 파일 앱·Safari에서 [공유 → 프린트 → PDF로 저장]을 눌러 주세요.",
          `권장 파일명: ${base}_인쇄용.html (표지·목차·회차별 새 페이지·Pretendard·들여쓰기 적용)`,
          { content: printHtml, filename: `${base}_인쇄용.html`, mime: "text/html;charset=utf-8", plainText: txt }
        );
        if (prevEp) setTimeout(() => renderEpisode(prevEp), 400);
      }, 250);
    });

    document.getElementById("resetQuotaBtn").addEventListener("click", () => {
      usage = { date: todayKey(), models: {} };
      saveUsage();
      updateQuotaPill();
      renderQuotaModal();
      toast("사용량 기록을 초기화했습니다.");
    });
    setInterval(updateQuotaPill, 15000);

    applyTheme();
    updateQuotaPill();
    refreshLoginStatus();
  
    /* 작품 제목 비교 · 확정 모달 */
    let tcContext = { url: "", origTitle: "", startBatchAfter: false };
    function finishTitleCompareAndMaybeRun() {
      const shouldRun = tcContext.startBatchAfter;
      tcContext.startBatchAfter = false;
      document.getElementById("titleCompareModal").classList.remove("open");
      if (shouldRun && batchState.episodes.length && !batchState.running) {
        document.getElementById("batchRunBtn").click();
      }
    }
    function openTitleCompareModal(startBatchAfter = false) {
      const orig = (batchState.workTitle || currentEpisode?.workTitle || "").trim();
      const url = batchState.episodes[0]?.url || currentEpisode?.url || document.getElementById("urlInput").value.trim();
      if (!orig) return toast("먼저 소설 주소나 회차를 불러와 주세요.");
      tcContext = { url, origTitle: orig, startBatchAfter: Boolean(startBatchAfter) };
      const curKo = getLockedWorkTitle(url, orig) || "(미확정)";
      document.getElementById("tcOrigTitle").textContent = orig;
      document.getElementById("tcCurrentTitle").textContent = curKo;
      document.getElementById("tcCustomInput").value = curKo === "(미확정)" ? "" : curKo;
      document.getElementById("tcSkipAndRunBtn").style.display = startBatchAfter ? "inline-flex" : "none";
      document.getElementById("tcStatus").textContent = startBatchAfter
        ? "번역을 시작하기 전에 작품 제목을 먼저 확정해 주세요. (모든 회차에 통일됩니다)"
        : "아래 버튼을 누르면 AI가 스타일별 제목 후보 3개와 선정 이유·추천 1위를 비교해 줍니다.";
      document.getElementById("tcResults").innerHTML = "";
      document.getElementById("titleCompareModal").classList.add("open");
    }
    document.getElementById("openTitleCompareBtn").addEventListener("click", () => openTitleCompareModal(false));
    document.getElementById("tcSkipAndRunBtn").addEventListener("click", finishTitleCompareAndMaybeRun);
    document.getElementById("closeTitleCompareBtn").addEventListener("click", () => {
      document.getElementById("titleCompareModal").classList.remove("open");
    });
    document.getElementById("tcCustomSaveBtn").addEventListener("click", () => {
      const val = document.getElementById("tcCustomInput").value.trim();
      if (!val) return toast("확정할 제목을 입력해 주세요.");
      applyLockedWorkTitle(tcContext.url, tcContext.origTitle, val);
      document.getElementById("tcCurrentTitle").textContent = val;
      toast("작품 제목을 확정해 모든 회차에 고정했습니다.");
      finishTitleCompareAndMaybeRun();
    });
    document.getElementById("tcGenerateBtn").addEventListener("click", async () => {
      if (!tcContext.origTitle) return;
      const btn = document.getElementById("tcGenerateBtn");
      const st = document.getElementById("tcStatus");
      const box = document.getElementById("tcResults");
      btn.disabled = true;
      st.textContent = "AI가 제목 후보 3개와 추천 이유를 분석하는 중...";
      box.innerHTML = "";
      try {
        const sys = "당신은 일본 웹소설 한국어 정발 편집자입니다. 지정된 태그 형식 그대로 한국어 제목 후보 3개와 이유, 추천 1개를 간결하게 출력하세요.";
        const user = [
          `원문 작품 제목: ${tcContext.origTitle}`,
          `아래 형식을 정확히 지켜서 작성하세요 (다른 서론/코드펜스 금지):`,
          `[1] 스타일: 직역형`,
          `[1] 제목: (여기에 제목)`,
          `[1] 이유: (여기에 번역 이유 한두 문장)`,
          `[2] 스타일: 웹소설형`,
          `[2] 제목: (여기에 제목)`,
          `[2] 이유: (여기에 번역 이유 한두 문장)`,
          `[3] 스타일: 임팩트형`,
          `[3] 제목: (여기에 제목)`,
          `[3] 이유: (여기에 번역 이유 한두 문장)`,
          `[추천번호]: 2`,
          `[추천이유]: (왜 이 제목이 가장 좋은지 한두 문장)`
        ].join("\n");
        const res = await callAI(sys, user);
        const raw = String((res && typeof res === "object" ? res.text : res) || "").trim();
        let list = [];
        let recIdx = 0;
        let recReason = "";

        // 1차: 태그 형식 파싱 (경량 모델에서도 안정적)
        for (let k = 1; k <= 3; k++) {
          const stM = raw.match(new RegExp(`\\[${k}\\]\\s*스타일\\s*[:：]\\s*(.+)`));
          const tiM = raw.match(new RegExp(`\\[${k}\\]\\s*제목\\s*[:：]\\s*(.+)`));
          const reM = raw.match(new RegExp(`\\[${k}\\]\\s*이유\\s*[:：]\\s*(.+)`));
          if (tiM) {
            list.push({
              style: (stM ? stM[1] : (k === 1 ? "직역형" : k === 2 ? "웹소설형" : "임팩트형")).trim().replace(/^\*+|\*+$/g, ""),
              title: tiM[1].trim().replace(/^["'「『\*]+|["'」』\*]+$/g, ""),
              reason: (reM ? reM[1] : "").trim()
            });
          }
        }
        const rnM = raw.match(/\[추천번호\]\s*[:：]\s*([1-3])/);
        if (rnM) recIdx = parseInt(rnM[1], 10) - 1;
        const rrM = raw.match(/\[추천이유\]\s*[:：]\s*([\s\S]+)/);
        if (rrM) recReason = rrM[1].trim();

        // 2차 폴백: 혹시 JSON으로 응답한 경우 자동 해석
        if (!list.length) {
          const jsonStr = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
          const jm = jsonStr.match(/\{[\s\S]*\}/);
          if (jm) {
            try {
              const data = JSON.parse(jm[0]);
              if (Array.isArray(data.candidates)) list = data.candidates.slice(0, 3);
              if (Number.isInteger(data.recommendedIndex)) recIdx = data.recommendedIndex;
              if (data.recommendationReason) recReason = data.recommendationReason;
            } catch {}
          }
        }

        // 3차 폴백: 형식이 완전히 달라도 오류로 끝내지 않고 원문 응답 표시
        if (!list.length) {
          st.textContent = "자동 파싱 대신 AI 응답 원문을 표시합니다. 아래 직접 입력칸에 원하는 제목을 넣어 확정하세요.";
          const rawCard = document.createElement("div");
          rawCard.className = "title-opt-card";
          rawCard.style.whiteSpace = "pre-wrap";
          rawCard.style.fontSize = "13px";
          rawCard.style.lineHeight = "1.6";
          rawCard.textContent = raw || "(빈 응답)";
          box.appendChild(rawCard);
          return;
        }
        if (recIdx < 0 || recIdx >= list.length) recIdx = 0;
        st.textContent = recReason ? `AI 추천 이유: ${recReason}` : "마음에 드는 제목을 골라 확정하세요.";
        box.innerHTML = "";
        list.forEach((c, idx) => {
          const isRec = idx === recIdx;
          const card = document.createElement("div");
          card.className = "title-opt-card" + (isRec ? " rec" : "");
          const head = document.createElement("div");
          head.className = "title-opt-head";
          const stBadge = document.createElement("span");
          stBadge.className = "title-opt-badge";
          stBadge.textContent = c.style || `후보 ${idx + 1}`;
          head.appendChild(stBadge);
          if (isRec) {
            const recBadge = document.createElement("span");
            recBadge.className = "title-opt-badge";
            recBadge.textContent = "AI 추천 1위";
            head.appendChild(recBadge);
          }
          const main = document.createElement("div");
          main.className = "title-opt-main";
          main.textContent = c.title || "";
          const reason = document.createElement("div");
          reason.className = "title-opt-reason";
          reason.textContent = c.reason || "";
          const pick = document.createElement("button");
          pick.type = "button";
          pick.className = isRec ? "btn-primary" : "";
          pick.textContent = "이 제목으로 확정";
          pick.addEventListener("click", () => {
            applyLockedWorkTitle(tcContext.url, tcContext.origTitle, c.title);
            document.getElementById("tcCurrentTitle").textContent = c.title;
            document.getElementById("tcCustomInput").value = c.title;
            toast("작품 제목을 확정해 모든 회차에 고정했습니다.");
            finishTitleCompareAndMaybeRun();
          });
          card.appendChild(head);
          card.appendChild(main);
          card.appendChild(reason);
          card.appendChild(pick);
          box.appendChild(card);
        });
      } catch (err) {
        st.textContent = `생성 실패: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });

    /* 회차 선택 / 단일 화 형식 내보내기 모달 */
    let expAvailableItems = [];
    let expSelectedKeys = new Set();
    let expPickerMode = "multi";

    function getAllSavedForCurrentWork() {
      const seen = new Set();
      const list = [];
      const add = (item, authIdx, preferAuth = false) => {
        if (!item) return;
        const k = item.url ? normalizeEpUrl(item.url) : `ep:${authIdx}`;
        if (seen.has(k)) return;
        seen.add(k);
        const origCnt = Array.isArray(item.parasOrig) ? item.parasOrig.filter(t => (t || "").trim()).length : 0;
        const koCnt = Array.isArray(item.parasKo) ? item.parasKo.filter((t, i) => (item.parasOrig?.[i] || "").trim() && translatedRow(t)).length : 0;
        const isZeroDone = origCnt > 0 && koCnt === 0;
        list.push({
          ...item,
          _expKey: k,
          _isZeroDone: isZeroDone,
          episodeIndex: preferAuth ? authIdx : (item.episodeIndex || authIdx)
        });
      };
      if (batchState.episodes.length) {
        batchState.episodes.forEach((ep, idx) => {
          const hit = findSavedEpisode(ep.url);
          // A background import can contain only a few non-consecutive episodes.
          if (hit) add(hit, Number(ep.globalIndex || ep.episodeIndex) || idx + 1, true);
        });
      } else {
        batchState.results.forEach((it, idx) => add(it, it.episodeIndex || (idx + 1), false));
      }
      if (!list.length && currentEpisode) add(currentEpisode, currentEpisode.episodeIndex || 1, false);
      return list;
    }

    function updateExpSummary() {
      const chosen = expAvailableItems.filter(it => expSelectedKeys.has(it._expKey));
      const el = document.getElementById("expSelectedSummary");
      if (expPickerMode === "single" && chosen.length === 1) {
        const ep = chosen[0];
        const tag = ep.episodeIndex ? `${ep.episodeIndex}화` : "현재 글";
        el.textContent = `선택됨: ${tag} · 저장 형식을 고르세요. (TXT / DOC / Pretendard PDF)`;
      } else {
        const nums = chosen.map(c => c.episodeIndex).filter(Boolean);
        el.textContent = chosen.length
          ? `선택된 회차 ${chosen.length}개 (${nums.slice(0, 12).map(n => n + "화").join(", ")}${nums.length > 12 ? " ..." : ""})`
          : "내보낼 회차를 1개 이상 선택해 주세요.";
      }
      const noSel = chosen.length === 0;
      document.getElementById("expDoTxtBtn").disabled = noSel;
      document.getElementById("expDoDocBtn").disabled = noSel;
      document.getElementById("expDoPdfBtn").disabled = noSel;
    }

    function renderExpCheckGrid() {
      const grid = document.getElementById("expCheckGrid");
      grid.innerHTML = "";
      expAvailableItems.forEach((it) => {
        const label = document.createElement("label");
        label.className = "exp-check-item";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = expSelectedKeys.has(it._expKey);
        cb.addEventListener("change", () => {
          if (cb.checked) expSelectedKeys.add(it._expKey);
          else expSelectedKeys.delete(it._expKey);
          updateExpSummary();
        });
        const oCnt = Array.isArray(it.parasOrig) ? it.parasOrig.filter(t => (t || "").trim()).length : 0;
        const kCnt = Array.isArray(it.parasKo) ? it.parasKo.filter((t, i) => (it.parasOrig?.[i] || "").trim() && translatedRow(t)).length : 0;
        const status = oCnt > 0 && kCnt < oCnt ? `(${kCnt}/${oCnt})` : "완료";
        const span = document.createElement("span");
        span.textContent = `${it.episodeIndex || 1}화 ${status}`;
        label.appendChild(cb);
        label.appendChild(span);
        grid.appendChild(label);
      });
      updateExpSummary();
    }

    function openExportPicker(mode = "multi") {
      expPickerMode = mode;
      expAvailableItems = getAllSavedForCurrentWork();
      if (!expAvailableItems.length) return toast("내보낼 저장된 번역 회차가 없습니다.");
      expSelectedKeys.clear();
      const controls = document.getElementById("expPickerControls");
      if (mode === "single" && currentEpisode) {
        const curKey = currentEpisode.url ? normalizeEpUrl(currentEpisode.url) : expAvailableItems[0]._expKey;
        const found = expAvailableItems.find(it => it._expKey === curKey);
        if (found) expSelectedKeys.add(found._expKey);
        else {
          expAvailableItems = [{ ...currentEpisode, _expKey: curKey, episodeIndex: currentEpisode.episodeIndex || 1 }];
          expSelectedKeys.add(curKey);
        }
        document.getElementById("expPickerTitle").textContent = currentEpisode.episodeIndex ? `${currentEpisode.episodeIndex}화 저장` : "현재 회차 저장";
        controls.style.display = "none";
      } else {
        expAvailableItems.forEach(it => { if (!it._isZeroDone) expSelectedKeys.add(it._expKey); });
        const nums = expAvailableItems.map(it => Number(it.episodeIndex) || 1);
        document.getElementById("expRangeStart").value = String(Math.min(...nums));
        document.getElementById("expRangeEnd").value = String(Math.max(...nums));
        document.getElementById("expPickerTitle").textContent = "회차 선택 내보내기";
        controls.style.display = "block";
        renderExpCheckGrid();
      }
      const chTog = document.getElementById("expChapterToggle");
      if (chTog) chTog.checked = Boolean(cfg.pdfChapterOnSingle);
      updateExportStructureBadge();
      updateExpSummary();
      document.getElementById("exportPickerModal").classList.add("open");
    }

    async function runExportForItems(items, format) {
      if (!items.length) return toast("내보낼 회차를 선택해 주세요.");
      const wt = batchState.workTitle || currentEpisode?.workTitle || "";
      const base = items.length === 1 && items[0].episodeIndex
        ? `${getSafeExportBase()}_${items[0].episodeIndex}화`
        : `${getSafeExportBase()}_${items.length}화`;
      const txt = buildExportText(items, wt);
      if (format === "txt") {
        await exportFileSmart(txt, `${base}.txt`, "text/plain;charset=utf-8", txt);
        return;
      }
      const docHtml = buildExportHtmlDoc(items, wt);
      if (format === "doc") {
        await exportFileSmart(docHtml, `${base}.doc`, "application/msword;charset=utf-8", txt);
        return;
      }
      if (format === "pdf") {
        if (isNative) {
          try {
            setStatus("인쇄 · PDF 저장 창 여는 중...");
            await callBridge("printHtml", { html: docHtml, title: base, pdfDoc: buildPdfDocPayload(items, wt) });
            setStatus("인쇄 · PDF 저장 창을 열었습니다.");
            return;
          } catch {}
        }
        openExportInfo(
          "Pretendard PDF 인쇄 · 저장",
          "새 .ipa를 설치하시면 앱 안에서 바로 iOS 인쇄/PDF 저장 창이 뜹니다. 구버전에서는 아래 버튼으로 인쇄용 HTML을 저장한 뒤 파일 앱·Safari에서 [공유 → 프린트 → PDF로 저장]을 눌러 주세요.",
          `권장 파일명: ${base}_인쇄용.html`,
          { content: docHtml, filename: `${base}_인쇄용.html`, mime: "text/html;charset=utf-8", plainText: txt }
        );
      }
    }

    document.getElementById("openExportPickerBtn").addEventListener("click", () => openExportPicker("multi"));
    document.getElementById("expChapterToggle")?.addEventListener("change", (e) => {
      cfg.pdfChapterOnSingle = Boolean(e.target.checked);
      saveCfg();
    });
    document.getElementById("closeExpPickerBtn").addEventListener("click", () => {
      document.getElementById("exportPickerModal").classList.remove("open");
    });
    document.getElementById("expSelectAllDoneBtn").addEventListener("click", () => {
      expAvailableItems.forEach(it => expSelectedKeys.add(it._expKey));
      renderExpCheckGrid();
    });
    document.getElementById("expSelectCurrentBtn").addEventListener("click", () => {
      expSelectedKeys.clear();
      if (currentEpisode?.url) {
        const ck = normalizeEpUrl(currentEpisode.url);
        if (expAvailableItems.some(it => it._expKey === ck)) expSelectedKeys.add(ck);
      }
      renderExpCheckGrid();
    });
    document.getElementById("expClearAllBtn").addEventListener("click", () => {
      expSelectedKeys.clear();
      renderExpCheckGrid();
    });
    document.getElementById("expApplyRangeBtn").addEventListener("click", () => {
      const rs = parseInt(document.getElementById("expRangeStart").value, 10) || 1;
      const re = parseInt(document.getElementById("expRangeEnd").value, 10) || rs;
      const lo = Math.min(rs, re), hi = Math.max(rs, re);
      expSelectedKeys.clear();
      expAvailableItems.forEach(it => {
        const n = Number(it.episodeIndex) || 0;
        if (n >= lo && n <= hi) expSelectedKeys.add(it._expKey);
      });
      renderExpCheckGrid();
    });
    document.getElementById("expDoTxtBtn").addEventListener("click", () => {
      const items = expAvailableItems.filter(it => expSelectedKeys.has(it._expKey));
      document.getElementById("exportPickerModal").classList.remove("open");
      runExportForItems(items, "txt");
    });
    document.getElementById("expDoDocBtn").addEventListener("click", () => {
      const items = expAvailableItems.filter(it => expSelectedKeys.has(it._expKey));
      document.getElementById("exportPickerModal").classList.remove("open");
      runExportForItems(items, "doc");
    });
    document.getElementById("expDoPdfBtn").addEventListener("click", () => {
      const items = expAvailableItems.filter(it => expSelectedKeys.has(it._expKey));
      document.getElementById("exportPickerModal").classList.remove("open");
      runExportForItems(items, "pdf");
    });

    // ===== AI 목차 구조 분석 · 확정 · 피드백 재분석 =====
    let stContext = { url: "", origTitle: "", episodes: [], draftPlan: null };

    function cleanTocEpisodeTitle(raw) {
      let s = String(raw || "").trim();
      // 카쿠요무 DOM 폴백에서 붙어 오는 날짜/상대시간 제거
      s = s.replace(/\s*\d{4}年\d{1,2}月\d{1,2}日\s*公開\s*$/g, "");
      s = s.replace(/\s*\d+\s*(?:秒|分|時間|日|週間|か月|ヶ月|年)前\s*$/g, "");
      s = s.replace(/\s*公開\s*$/g, "");
      return s.replace(/\s+/g, " ").trim();
    }

    function getStructureSourceEpisodes() {
      const bgEps = (window.__appEnvMode === "bg" && (!batchState.episodes || !batchState.episodes.length) && window.__bgPrefetchedToc?.episodes?.length)
        ? window.__bgPrefetchedToc.episodes
        : null;
      const rawList = (batchState.episodes && batchState.episodes.length)
        ? batchState.episodes.map((ep, i) => ({
            idx: ep.episodeIndex || ep.globalIndex || (i + 1),
            url: ep.url || "",
            chapterTitle: cleanTocEpisodeTitle(ep.chapterTitle || ""),
            titleOrig: cleanTocEpisodeTitle(ep.title || ep.titleOrig || ""),
            titleKo: cleanTocEpisodeTitle(ep.titleKo || "")
          }))
        : (bgEps || getAllSavedForCurrentWork()).map((ep, i) => ({
            idx: ep.episodeIndex || (i + 1),
            url: ep.url || "",
            chapterTitle: cleanTocEpisodeTitle(ep.chapterTitle || ""),
            titleOrig: cleanTocEpisodeTitle(ep.titleOrig || ep.title || ""),
            titleKo: cleanTocEpisodeTitle(ep.titleKo || "")
          }));

      // 같은 에피소드 URL 중복 제거 (상단 "최신화 N분전" 배지 중복 방지)
      const seenUrl = new Set();
      const filtered = [];
      for (const ep of rawList) {
        const key = ep.url ? normalizeEpUrl(ep.url) : "";
        if (key && seenUrl.has(key)) continue;
        if (key) seenUrl.add(key);
        filtered.push(ep);
      }
      return filtered.map((ep, i) => ({ ...ep, idx: i + 1 }));
    }

    function modeLabelKo(mode) {
      if (mode === "native_chapter") return "기본 장 구분 (화 단위 유지 + 장 시작 배너)";
      if (mode === "embedded_chapter") return "회차별 장 포함 (장별 1화부터 리셋 + 외전 분리)";
      return "장 구분 없음 (화 단위)";
    }

    function renderStructurePlanPreview(plan) {
      const box = document.getElementById("stPlanBox");
      const modeEl = document.getElementById("stModeLabel");
      const reasonEl = document.getElementById("stReasoning");
      const tbody = document.getElementById("stPreviewBody");
      const saveBtn = document.getElementById("stSaveBtn");
      if (!plan || !Array.isArray(plan.episodes) || !plan.episodes.length) {
        box.style.display = "none";
        saveBtn.disabled = true;
        return;
      }
      box.style.display = "block";
      saveBtn.disabled = false;
      modeEl.textContent = modeLabelKo(plan.mode);
      reasonEl.textContent = plan.reasoning || "";
      const escS = s => String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
      tbody.innerHTML = plan.episodes.map(p => {
        const chCell = p.chapterBanner
          ? `<span style="color:#3D6B56; font-weight:700;">★ ${escS(p.chapterBanner)}</span>`
          : (p.chapterTitle ? `<span style="color:var(--text-muted); font-size:11px;">(${escS(p.chapterTitle)})</span>` : "");
        const roleStyle = p.role && p.role !== "main" ? "color:#9A6B20; font-weight:600;" : "";
        return `<tr style="border-bottom:1px solid var(--border);">
          <td style="padding:5px 8px; color:var(--text-muted);">${escS(p.idx)}</td>
          <td style="padding:5px 8px;">${escS(p.origTitle || "")}</td>
          <td style="padding:5px 8px;">${chCell}</td>
          <td style="padding:5px 8px; ${roleStyle}">${escS(p.epLabel || "")}</td>
          <td style="padding:5px 8px;">${escS(p.displayTitle || "")}</td>
        </tr>`;
      }).join("");
    }

    function openStructureModal() {
      const eps = getStructureSourceEpisodes();
      if (!eps.length) return toast("먼저 소설 목차나 번역된 회차를 불러와 주세요.");
      const orig = (batchState.workTitle || currentEpisode?.workTitle || (window.__appEnvMode === "bg" ? window.__bgPrefetchedToc?.workTitle : "") || "").trim() || "소설";
      const url = currentEpisode?.url || eps[0]?.url || (window.__appEnvMode === "bg" ? (window.__bgPrefetchedToc?.url || document.getElementById("bgWorkUrlInput")?.value.trim()) : document.getElementById("urlInput").value.trim());
      const locked = getLockedWorkStructure(url, orig);
      stContext = { url, origTitle: orig, episodes: eps, draftPlan: locked || null };
      document.getElementById("stWorkTitle").textContent = orig;
      document.getElementById("stEpCount").textContent = String(eps.length);
      document.getElementById("stCurrentStatus").textContent = locked ? `AI 확정됨 (${modeLabelKo(locked.mode)})` : "미확정 (자동 규칙)";
      document.getElementById("stResetBtn").style.display = locked ? "inline-flex" : "none";
      document.getElementById("stFeedbackInput").value = "";
      document.getElementById("stStatus").textContent = locked
        ? "저장된 AI 목차 구조를 불러왔습니다. 수정 사항이 있다면 아래 피드백 칸에 적고 다시 분석하세요."
        : ((cfg.geminiModel || "").includes("lite")
            ? "현재 경량(flash-lite) 모델입니다. 30화 이상은 줄 밀림이 생길 수 있으니 설정에서 gemini-3.8-flash 이상을 권장합니다."
            : "'AI로 전체 목차 분석'을 누르면 Gemini가 전체 제목 흐름을 보고 장 구분·화수 리셋·프롤로그/외전 예외를 판단합니다.");
      renderStructurePlanPreview(locked);
      document.getElementById("structureModal").classList.add("open");
    }

    function extractJsonObject(rawText) {
      let t = String(rawText || "").trim();
      const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fence) t = fence[1].trim();
      const first = t.indexOf("{");
      const last = t.lastIndexOf("}");
      if (first !== -1 && last > first) t = t.slice(first, last + 1);
      return JSON.parse(t);
    }

    async function runAiStructureAnalysis(feedbackText = "") {
      const eps = stContext.episodes;
      if (!eps.length) return toast("분석할 목차가 없습니다.");
      const statusEl = document.getElementById("stStatus");
      const analyzeBtn = document.getElementById("stAnalyzeBtn");
      const reviseBtn = document.getElementById("stReviseBtn");
      analyzeBtn.disabled = true;
      reviseBtn.disabled = true;
      statusEl.textContent = feedbackText
        ? "피드백을 반영해 Gemini가 목차 구조를 다시 정리 중입니다..."
        : `Gemini가 전체 ${eps.length}화 목차를 읽고 구조를 분석 중입니다...`;

      try {
        const tocLines = eps.map(ep => {
          const chPart = ep.chapterTitle ? ` | 카쿠요무장:${ep.chapterTitle}` : "";
          const koPart = ep.titleKo ? ` | 한국어:${ep.titleKo}` : "";
          return `${ep.idx}. ${ep.titleOrig}${chPart}${koPart}`;
        }).join("\n");

        const sys = `당신은 웹소설 전자책/PDF 편집장입니다.
작품 제목과 전체 목차 목록을 보고 한국 독자가 가장 읽기 편한 장/화수 표기 구조를 설계해 순수 JSON으로만 응답하세요.

반드시 지킬 규칙:
1. mode는 다음 셋 중 하나:
   - "native_chapter": 카쿠요무 기본 장 구분이 있고 각 장 안에 여러 화가 묶인 경우. 화수는 장과 무관하게 전역 화 단위("제 1 화", "제 2 화"...) 유지.
   - "flat": 장 구분이 없는 경우. 화수는 전역 화 단위("제 1 화", "제 2 화"...).
   - "embedded_chapter": 각 화 제목 자체에 장 제목이 반복 포함된 경우(예: 一章『...』 その一). 장이 바뀔 때마다 화수를 1화부터 다시 시작("1장 1화", "1장 2화", ..., "2장 1화").
2. 작품 제목이 화 제목에 그대로 중복되어 있거나, 단순 번호("第2話", "その一")뿐이면 displayTitle은 ""로 비워 두세요.
3. 프롤로그(예: 『はじまり』, プロローグ, 序章), 에필로그, 외전(番外編, 外伝, 閑話, 幕間, SS, おまけ, 작가 후기, 자유 제목 외전 등)은 role을 "prologue"/"epilogue"/"extra"/"afterword"로 구분하고 **본편 화수 카운터에서 반드시 제외**하세요.
4. chapterTitle은 해당 화가 속한 한국어 장 제목(모든 소속 화에 기입해 중간 화 단일 저장 토글에 활용).
5. chapterBanner는 **각 장이 시작하는 첫 화에만** 한국어 장 제목(예: "제1장 · 바다 냄새가 닿지 않는" 또는 번역된 장 제목)을 기입하고, 같은 장의 나머지 화는 ""로 비워 두세요.
6. 한국어 장 제목과 소제목은 자연스럽게 번역하세요.
7. 입력 목록의 모든 idx(1..N)를 **중복·누락·순서 변경 없이 정확히 1:1**로 출력하세요. 부가 표기("(姉視点)" 등)가 있는 화의 위치가 절대 밀리지 않도록 각 idx 원문과 직접 대조하세요.
8. 마크다운 설명 없이 아래 JSON 스키마만 출력하세요:
{
  "mode": "native_chapter" | "flat" | "embedded_chapter",
  "reasoning": "한국어 1~2문장으로 판단 이유",
  "episodes": [
    {
      "idx": 1,
      "role": "main" | "prologue" | "epilogue" | "extra" | "afterword",
      "chapterTitle": "소속 장 제목 또는 빈문자열",
      "chapterBanner": "장 시작 첫 화에만 채울 배너 제목 또는 빈문자열",
      "epLabel": "예: 제 1 화, 1장 1화, 2장 1화, 프롤로그, 외전, 작가 후기",
      "displayTitle": "중복 작품명/장 접두사/단순 번호를 뺀 소제목 또는 빈문자열"
    }
  ]
}`;

        let userMsg = `작품 원제: ${stContext.origTitle}\n총 화수: ${eps.length}화\n\n[목차 목록]\n${tocLines}`;
        if (feedbackText && stContext.draftPlan) {
          userMsg += `\n\n[이전 판단 결과]\n${JSON.stringify({ mode: stContext.draftPlan.mode, reasoning: stContext.draftPlan.reasoning, episodes: stContext.draftPlan.episodes.slice(0, 120) })}\n\n[사용자 수정 요청]\n${feedbackText}\n위 수정 요청을 최우선으로 반영해 전체 ${eps.length}화 JSON을 다시 출력하세요.`;
        }

        const raw = await callAI(sys, userMsg);
        const parsed = extractJsonObject(raw);
        if (!parsed || !Array.isArray(parsed.episodes) || !parsed.episodes.length) {
          throw new Error("AI 응답에서 episodes 배열을 찾지 못했습니다.");
        }

        // 중복·밀림 방지: 입력 eps의 idx 1..N 기준으로 엄격히 1:1 매핑
        const aiByIdx = new Map();
        parsed.episodes.forEach(item => {
          const idxNum = Number(item && item.idx);
          if (Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= eps.length) {
            aiByIdx.set(idxNum, item);
          }
        });
        let matchedCount = 0;
        const normalizedEpisodes = eps.map((origEp, i) => {
          const idxNum = origEp.idx;
          const item = aiByIdx.get(idxNum);
          if (item) matchedCount += 1;
          return {
            idx: idxNum,
            url: origEp.url || "",
            origTitle: origEp.titleOrig || "",
            role: item ? String(item.role || "main") : "main",
            chapterTitle: item ? String(item.chapterTitle || item.chapterBanner || "").trim() : origEp.chapterTitle,
            chapterBanner: item ? String(item.chapterBanner || "").trim() : "",
            epLabel: item ? String(item.epLabel || "").trim() : `제 ${idxNum} 화`,
            displayTitle: item ? String(item.displayTitle || "").trim() : ""
          };
        });

        const finalPlan = {
          mode: ["native_chapter", "flat", "embedded_chapter"].includes(parsed.mode) ? parsed.mode : "flat",
          reasoning: String(parsed.reasoning || ""),
          updatedAt: Date.now(),
          episodes: normalizedEpisodes
        };
        stContext.draftPlan = finalPlan;
        renderStructurePlanPreview(finalPlan);
        const mismatchNote = (matchedCount !== eps.length || parsed.episodes.length !== eps.length)
          ? ` (주의: AI 응답 ${parsed.episodes.length}개 / 실제 ${eps.length}화 — flash-lite 대신 gemini-3.8-flash 이상 사용을 권장합니다)`
          : "";
        statusEl.textContent = `분석이 완료되었습니다! 아래 표를 확인하고 괜찮으면 '이 구조 확정·저장'을 눌러주세요.${mismatchNote}`;
      } catch (e) {
        statusEl.textContent = `분석 실패: ${e.message || e}`;
        toast(`목차 분석 실패: ${e.message || e}`);
      } finally {
        analyzeBtn.disabled = false;
        reviseBtn.disabled = false;
      }
    }

    document.getElementById("openStructureBtn")?.addEventListener("click", openStructureModal);
    document.getElementById("expOpenStructureBtn")?.addEventListener("click", openStructureModal);
    document.getElementById("closeStructureBtn")?.addEventListener("click", () => {
      document.getElementById("structureModal").classList.remove("open");
    });
    document.getElementById("stAnalyzeBtn")?.addEventListener("click", () => runAiStructureAnalysis(""));
    document.getElementById("stReviseBtn")?.addEventListener("click", () => {
      const fb = document.getElementById("stFeedbackInput").value.trim();
      if (!fb) return toast("수정 요청이나 피드백을 먼저 입력해 주세요.");
      runAiStructureAnalysis(fb);
    });
    document.getElementById("stSaveBtn")?.addEventListener("click", () => {
      if (!stContext.draftPlan) return toast("먼저 AI 분석을 실행해 주세요.");
      setLockedWorkStructure(stContext.url, stContext.origTitle, stContext.draftPlan);
      document.getElementById("stCurrentStatus").textContent = `AI 확정됨 (${modeLabelKo(stContext.draftPlan.mode)})`;
      document.getElementById("stResetBtn").style.display = "inline-flex";
      toast("AI 목차 구조가 저장되었습니다. 앞으로 모든 출력(PDF/DOC/TXT)에 적용됩니다.");
      document.getElementById("structureModal").classList.remove("open");
    });
    document.getElementById("stResetBtn")?.addEventListener("click", () => {
      clearLockedWorkStructure(stContext.url, stContext.origTitle);
      stContext.draftPlan = null;
      document.getElementById("stCurrentStatus").textContent = "미확정 (자동 규칙)";
      document.getElementById("stResetBtn").style.display = "none";
      renderStructurePlanPreview(null);
      document.getElementById("stStatus").textContent = "초기화되었습니다. 이제 기본 자동 규칙이 적용됩니다.";
      toast("AI 목차 구조를 초기화했습니다.");
    });

  
    // ===== 베타: AI 초기 번역 · 토큰 최적화 (1클릭 백업/복구 지원) =====
    const BETA_OPT_BACKUP_KEY = "kakuyomu_beta_opt_backup_v1";
    let boContext = { origTitle: "", sampleText: "", recommendedChunkChars: 3000, recommendedThinking: "", recommendedPackShortEps: false, recommendedQuoteStyle: "keep" };

    function getBetaOptBackup() {
      try { return JSON.parse(localStorage.getItem(BETA_OPT_BACKUP_KEY) || "null"); } catch (e) { return null; }
    }
    function setBetaOptBackup(obj) {
      try {
        if (obj) localStorage.setItem(BETA_OPT_BACKUP_KEY, JSON.stringify(obj));
        else localStorage.removeItem(BETA_OPT_BACKUP_KEY);
      } catch (e) {}
    }

    function getBetaSampleEpisodeText() {
      const candidates = [];
      if (currentEpisode && Array.isArray(currentEpisode.parasOrig) && currentEpisode.parasOrig.length) {
        candidates.push(currentEpisode);
      }
      const saved = getAllSavedForCurrentWork();
      if (saved.length && Array.isArray(saved[0].parasOrig) && saved[0].parasOrig.length) {
        candidates.push(saved[0]);
      }
      const pick = candidates[0];
      if (!pick) return { text: "", label: "없음 (목차 제목만으로 분석)" };
      const joined = pick.parasOrig.map(p => String(p || "").trim()).filter(Boolean).join("\n").slice(0, 2600);
      const epNum = pick.episodeIndex ? `${pick.episodeIndex}화` : "현재 회차";
      return { text: joined, label: `${epNum} 원문 ${joined.length}자 사용` };
    }

    function updateBetaPromptStats() {
      const curLen = (cfg.systemPrompt || "").length;
      const newLen = (document.getElementById("boPromptInput").value || "").length;
      document.getElementById("boPromptBefore").textContent = String(curLen);
      document.getElementById("boPromptAfter").textContent = String(newLen);
      if (curLen > 0) {
        const pct = Math.round(((curLen - newLen) / curLen) * 100);
        document.getElementById("boPromptDelta").textContent = pct >= 0 ? `약 ${pct}% 단축` : `약 ${Math.abs(pct)}% 증가`;
      } else {
        document.getElementById("boPromptDelta").textContent = "-";
      }
    }

    function openBetaOptModal() {
      const isBgMode = window.__appEnvMode === "bg";
      const bgUrl = (document.getElementById("bgWorkUrlInput")?.value || "").trim();
      const orig = (batchState.workTitle || currentEpisode?.workTitle || "").trim();
      if (!orig && !(isBgMode && isNovelWorkUrl(bgUrl))) {
        return toast(isBgMode ? "먼저 백그라운드 작품 URL을 입력해 주세요." : "먼저 소설 목차나 회차를 불러와 주세요.");
      }
      const sample = orig ? getBetaSampleEpisodeText() : { text: "", label: "번역 시작 전: 분석 실행 시 목차 + 1~2화를 자동으로 불러옵니다." };
      boContext = {
        origTitle: orig || bgUrl,
        bgUrl: (isBgMode && isNovelWorkUrl(bgUrl)) ? bgUrl : "",
        prefetchedToc: null,
        sampleText: sample.text,
        recommendedChunkChars: Number((isBgMode ? getBgTransCfg().chunkChars : cfg.chunkChars)) || 3000
      };
      document.getElementById("boWorkTitle").textContent = orig || bgUrl;
      document.getElementById("boSampleInfo").textContent = sample.label;
      document.getElementById("boRevertBtn").style.display = getBetaOptBackup() ? "inline-flex" : "none";
      document.getElementById("boResultBox").style.display = "none";
      document.getElementById("boApplyBtn").disabled = true;
      document.getElementById("boStatus").textContent = isBgMode && boContext.bgUrl && !orig
        ? "'AI로 최적화안 생성'을 누르면 로컬 API 키로 목차와 1~2화 원문을 불러와 번역 시작 전에 최적화안을 제안합니다."
        : (getBetaOptBackup()
            ? "현재 베타 최적화 설정이 적용된 상태입니다. 다시 분석하거나 '적용 취소 · 원래대로 복구'를 누를 수 있습니다."
            : "'AI로 최적화안 생성'을 누르면 작품 특성에 맞춘 압축 프롬프트, 권장 청크 크기, 핵심 용어 노트를 제안합니다.");
      document.getElementById("betaOptModal").classList.add("open");
    }

    async function runBetaOptimization() {
      const btn = document.getElementById("boAnalyzeBtn");
      const statusEl = document.getElementById("boStatus");
      btn.disabled = true;
      statusEl.textContent = "Gemini가 작품 정보와 샘플을 분석해 최적화안을 생성 중입니다...";
      try {
        let eps = getStructureSourceEpisodes().slice(0, 40);
        // 백그라운드 번역 시작 전: URL에서 목차 + 1~2화 원문을 로컬 브리지로 직접 불러와 분석에 사용
        if (window.__appEnvMode === "bg" && boContext.bgUrl && (!eps.length || !boContext.sampleText)) {
          statusEl.textContent = "목차와 초반 1~2화 원문을 불러오는 중입니다...";
          const toc = (window.__bgPrefetchedToc && window.__bgPrefetchedToc.url === extractWorkMainUrl(boContext.bgUrl))
            ? window.__bgPrefetchedToc
            : await callBridge("fetchWorkToc", { url: extractWorkMainUrl(boContext.bgUrl) || boContext.bgUrl });
          if (toc?.episodes?.length && !window.__bgPrefetchedToc) {
            window.__bgPrefetchedToc = { url: extractWorkMainUrl(boContext.bgUrl) || boContext.bgUrl, workTitle: toc.workTitle || "", episodes: toc.episodes };
          }
          if (toc?.workTitle) {
            boContext.origTitle = toc.workTitle;
            document.getElementById("boWorkTitle").textContent = toc.workTitle;
          }
          const tocEps = Array.isArray(toc?.episodes) ? toc.episodes : [];
          eps = tocEps.slice(0, 40).map((ep, idx) => ({
            idx: idx + 1,
            titleOrig: ep.title || `${idx + 1}화`
          }));
          const pickEps = tocEps.slice(0, 2);
          const fetchedSamples = [];
          for (let pi = 0; pi < pickEps.length; pi++) {
            try {
              const epData = await callBridge("fetchEpisode", { url: pickEps[pi].url });
              if (!epData?.needsLogin && Array.isArray(epData?.paragraphs) && epData.paragraphs.length) {
                const body = epData.paragraphs.join("\n").slice(0, 1800);
                fetchedSamples.push(`[${pi + 1}화: ${epData.title || pickEps[pi].title || ""}]\n${body}`);
              }
            } catch {}
          }
          if (fetchedSamples.length) {
            boContext.sampleText = fetchedSamples.join("\n\n");
            document.getElementById("boSampleInfo").textContent = `목차 ${tocEps.length}화 + ${fetchedSamples.length}화 원문 (${boContext.sampleText.length}자) 자동 참조`;
          } else {
            document.getElementById("boSampleInfo").textContent = `목차 ${tocEps.length}화 참조 (본문 접근 불가 · 로그인/R18 확인)`;
          }
          statusEl.textContent = "로컬 API 키로 최적화안을 생성 중입니다...";
        }
        const activeCfg = window.__appEnvMode === "bg" ? getBgTransCfg() : cfg;
        const tocSample = eps.map(e => `${e.idx}. ${e.titleOrig}`).join("\n");
        const curPrompt = activeCfg.systemPrompt || cfg.systemPrompt || DEFAULT_PROMPT;
        const curChunk = Number(activeCfg.chunkChars || cfg.chunkChars) || 3000;

        const sys = `당신은 웹소설 AI 번역 비용·품질 최적화 엔지니어입니다.
작품 제목, 목차 일부, 본문 샘플, 현재 시스템 프롬프트를 보고 **순수 JSON**으로만 응답하세요.
주의: Gemini 3.5+/3.6+/4.x는 temperature/topP/topK가 무시되므로 temperature를 추천하지 마세요.

목표:
1. 이후 수십 화 번역에서 반복 전송되는 systemPrompt를 핵심 규칙("[ID] 번역문" 1:1 유지, 한국어 자연스러움, 작품 톤)만 남겨 짧고 강하게 압축하세요.
2. sample과 목차에서 확인되는 고유명사/인물/말투만 짧게 compactGlossary에 정리하세요(추측 금지).
3. 회차 평균 길이와 문체 밀도에 맞춰 recommendedChunkChars(1800~5500)와 chunkReason을 제안하세요.
4. recommendedThinking: "minimal" | "low" | "medium" | "high" 중 하나와 thinkingReason을 제안하세요. (가벼운 대화 위주 웹소설이면 "minimal" 또는 "low", 복잡한 추리/고전 문체면 "medium"/"high")
5. recommendedPackShortEps: 회차당 분량이 짧아 청크 1개에 2화 이상 묶어 보내 RPD를 아낄 수 있으면 true, 긴 회차거나 화별 문맥 분리가 중요하면 false + packReason.
6. recommendedQuoteStyle: "keep"(원본 「」 유지) | "curved"(둥근 “”) | "straight"(직선 "") | "corner"(낫표 통일 「」) 중 하나 + quoteReason.
7. estimatedSavingsNote에는 기대 효과(토큰·호출 수·속도)와 한계를 솔직하게 1~2문장으로 적으세요.

출력 스키마:
{
  "genre": "간단한 장르",
  "recommendedChunkChars": 4200,
  "chunkReason": "추천 이유 1줄",
  "recommendedThinking": "low",
  "thinkingReason": "추천 이유 1줄",
  "recommendedPackShortEps": true,
  "packReason": "추천 이유 1줄",
  "recommendedQuoteStyle": "keep",
  "quoteReason": "추천 이유 1줄",
  "speedTip": "최소 콜·속도·퀄리티 균형 팁 1줄",
  "compactGlossary": "짧은 용어/인물/말투 정리",
  "compactPrompt": "압축된 한국어 시스템 프롬프트 ([ID] 1:1 규칙 필수 포함)",
  "estimatedSavingsNote": "솔직한 효과·한계 1~2문장"
}`;

        const userMsg = `작품 원제: ${boContext.origTitle}
현재 chunkChars: ${curChunk}
현재 systemPrompt (${curPrompt.length}자):
${curPrompt}

[목차 일부]
${tocSample || "(목차 없음)"}

[본문 샘플]
${boContext.sampleText || "(본문 샘플 없음 - 목차/제목 기준으로만 보수적으로 제안)"}`;

        const raw = await callAI(sys, userMsg);
        const parsed = extractJsonObject(raw);
        const recChunk = Math.max(1200, Math.min(5500, Number(parsed.recommendedChunkChars) || curChunk));
        const validThink = ["minimal", "low", "medium", "high"].includes(parsed.recommendedThinking) ? parsed.recommendedThinking : "low";
        const recPack = Boolean(parsed.recommendedPackShortEps);
        const validQuote = ["keep", "curved", "straight", "corner"].includes(parsed.recommendedQuoteStyle) ? parsed.recommendedQuoteStyle : "keep";
        boContext.recommendedChunkChars = recChunk;
        boContext.recommendedThinking = validThink;
        boContext.recommendedPackShortEps = recPack;
        boContext.recommendedQuoteStyle = validQuote;

        const refChars = 10000;
        const callsBefore = Math.ceil(refChars / curChunk);
        const callsAfter = Math.ceil(refChars / recChunk);
        document.getElementById("boCallEst").textContent = `1만자당 약 ${callsBefore}콜 → ${callsAfter}콜${parsed.chunkReason ? " (" + parsed.chunkReason + ")" : ""}`;
        const quoteNames = { keep: "원본 유지(「」)", curved: "둥근(“”)", straight: '직선("")', corner: "낫표 통일(「」)" };
        const details = [
          `추론: ${validThink}${parsed.thinkingReason ? " (" + parsed.thinkingReason + ")" : ""}`,
          `짧은 화 묶기: ${recPack ? "ON" : "OFF"}${parsed.packReason ? " (" + parsed.packReason + ")" : ""}`,
          `따옴표: ${quoteNames[validQuote]}${parsed.quoteReason ? " (" + parsed.quoteReason + ")" : ""}`
        ];
        if (parsed.speedTip) details.push(`팁: ${String(parsed.speedTip)}`);
        document.getElementById("boSpeedRec").textContent = details.join(" · ");

        document.getElementById("boGenre").textContent = String(parsed.genre || "-");
        document.getElementById("boChunkBefore").textContent = String(curChunk);
        document.getElementById("boChunkAfter").textContent = String(recChunk);
        document.getElementById("boNote").textContent = String(parsed.estimatedSavingsNote || "");
        document.getElementById("boGlossaryInput").value = String(parsed.compactGlossary || "").trim();
        document.getElementById("boPromptInput").value = String(parsed.compactPrompt || curPrompt).trim();
        updateBetaPromptStats();

        document.getElementById("boResultBox").style.display = "block";
        document.getElementById("boApplyBtn").disabled = false;
        statusEl.textContent = "최적화안이 준비되었습니다! 내용을 확인·수정한 뒤 '이 최적화 적용'을 누르세요.";
      } catch (e) {
        statusEl.textContent = `분석 실패: ${e.message || e}`;
        toast(`초기 최적화 실패: ${e.message || e}`);
      } finally {
        btn.disabled = false;
      }
    }

    document.getElementById("openBetaOptBtn")?.addEventListener("click", openBetaOptModal);
    document.getElementById("closeBetaOptBtn")?.addEventListener("click", () => {
      document.getElementById("betaOptModal").classList.remove("open");
    });
    document.getElementById("boAnalyzeBtn")?.addEventListener("click", runBetaOptimization);
    document.getElementById("boPromptInput")?.addEventListener("input", updateBetaPromptStats);
    document.getElementById("boApplyBtn")?.addEventListener("click", () => {
      if (!getBetaOptBackup()) {
        setBetaOptBackup({
          chunkChars: cfg.chunkChars,
          systemPrompt: cfg.systemPrompt,
          transNote: cfg.transNote,
          thinkingLevel: cfg.thinkingLevel,
          temperature: cfg.temperature
        });
      }
      const newPrompt = document.getElementById("boPromptInput").value.trim();
      const newGloss = document.getElementById("boGlossaryInput").value.trim();
      const isBgMode = window.__appEnvMode === "bg";
      const target = isBgMode ? getBgTransCfg() : cfg;
      if (newPrompt) target.systemPrompt = newPrompt;
      if (boContext.recommendedChunkChars) target.chunkChars = boContext.recommendedChunkChars;
      target.thinkingLevel = boContext.recommendedThinking || "";
      if (boContext.recommendedQuoteStyle) target.quoteStyle = boContext.recommendedQuoteStyle;
      if (newGloss) {
        const curNote = String(target.transNote || "").trim();
        target.transNote = curNote && !curNote.includes(newGloss)
          ? `${curNote}\n\n[베타 최적화 용어집]\n${newGloss}`
          : (curNote || `[베타 최적화 용어집]\n${newGloss}`);
      }
      if (isBgMode) {
        bgCfg.trans = target;
        saveBgCfg();
        const packEl = document.getElementById("bgPackShortEps");
        if (packEl) packEl.checked = Boolean(boContext.recommendedPackShortEps);
        const chunkEl = document.getElementById("bgChunkInput");
        if (chunkEl && boContext.recommendedChunkChars) chunkEl.value = String(boContext.recommendedChunkChars);
        const qEl = document.getElementById("bgQuoteSelect");
        if (qEl && boContext.recommendedQuoteStyle) qEl.value = boContext.recommendedQuoteStyle;
        if (typeof updateBgSyncedSummary === "function") updateBgSyncedSummary();
      } else {
        Object.assign(cfg, target);
        saveCfg();
      }
      document.getElementById("boRevertBtn").style.display = "inline-flex";
      toast("베타 최적화 설정을 적용했습니다! 언제든 '원래대로 복구'할 수 있습니다.");
      document.getElementById("betaOptModal").classList.remove("open");
    });
    document.getElementById("boRevertBtn")?.addEventListener("click", () => {
      const bak = getBetaOptBackup();
      if (!bak) return toast("복구할 이전 설정 백업이 없습니다.");
      cfg.chunkChars = bak.chunkChars;
      cfg.systemPrompt = bak.systemPrompt;
      cfg.transNote = bak.transNote;
      if ("thinkingLevel" in bak) cfg.thinkingLevel = bak.thinkingLevel;
      if ("temperature" in bak) cfg.temperature = bak.temperature;
      saveCfg();
      setBetaOptBackup(null);
      document.getElementById("boRevertBtn").style.display = "none";
      toast("적용 전 원래 설정(프롬프트·청크·번역 노트)으로 복구했습니다.");
      document.getElementById("betaOptModal").classList.remove("open");
    });

  
    // ===== 웹 환경 샘플 체험(데모) 모드 =====
    const DEMO_WORKS = {
      native: {
        workId: "demo-native-1",
        workTitle: "放課後、図書室の窓辺で",
        workTitleKo: "방과 후, 도서실 창가에서",
        episodes: [
          {
            episodeIndex: 1,
            url: "demo://works/demo-native-1/episodes/1",
            chapterTitle: "春の約束",
            chapterTitleKo: "봄의 약속",
            isFirstInChapter: true,
            titleOrig: "第1話",
            titleKo: "제1화",
            parasOrig: [
              "「また今日もここにいるんだね」",
              "窓から差し込む西日が、机の上に置かれた文庫本を淡いオレンジ色に染めていた。",
              "『君が貸してくれた本』のしおりが、ちょうど半分を過ぎたところで揺れている。",
              "私はゆっくりと顔を上げ、笑いかける彼女を見つめた。"
            ],
            parasKo: [
              "「오늘도 또 여기 있네」",
              "창문으로 스며든 저녁 햇살이 책상 위에 놓인 문고본을 옅은 주황빛으로 물들이고 있었다.",
              "『네가 빌려준 책』에 끼워 둔 책갈피가 딱 절반을 넘긴 지점에서 흔들리고 있다.",
              "나는 천천히 고개를 들어, 미소 지으며 다가오는 그녀를 바라보았다."
            ]
          },
          {
            episodeIndex: 2,
            url: "demo://works/demo-native-1/episodes/2",
            chapterTitle: "春の約束",
            chapterTitleKo: "봄의 약속",
            isFirstInChapter: false,
            titleOrig: "第2話",
            titleKo: "제2화",
            parasOrig: [
              "「ねえ、今度の日曜日、少しだけ時間ある？」",
              "少し照れたように指先で髪の毛をいじる仕草が、やけに可愛らしく見えた。",
              "断る理由なんて、最初からどこにもなかった。"
            ],
            parasKo: [
              "「있잖아, 이번 주 일요일에 잠깐 시간 돼?」",
              "조금 쑥스러운 듯 손끝으로 머리카락을 만지작거리는 모습이 유난히 사랑스러워 보였다.",
              "거절할 이유 따위는 처음부터 어디에도 없었다."
            ]
          },
          {
            episodeIndex: 3,
            url: "demo://works/demo-native-1/episodes/3",
            chapterTitle: "夏の夕立",
            chapterTitleKo: "여름의 소나기",
            isFirstInChapter: true,
            titleOrig: "第3話",
            titleKo: "제3화",
            parasOrig: [
              "梅雨明けを告げるみたいに、突然大粒の雨が窓ガラスを叩き始めた。",
              "「傘、持ってきてないでしょ。一緒に帰ろう」",
              "差し出された透明なビニール傘が、少しだけ頼もしく見えた。"
            ],
            parasKo: [
              "장마의 끝을 알리듯 갑자기 굵은 빗방울이 창유리를 두드리기 시작했다.",
              "「우산, 안 가져왔지? 같이 가자」",
              "내밀어진 투명한 비닐우산이 조금은 든든하게 느껴졌다."
            ]
          },
          {
            episodeIndex: 4,
            url: "demo://works/demo-native-1/episodes/4",
            chapterTitle: "夏の夕立",
            chapterTitleKo: "여름의 소나기",
            isFirstInChapter: false,
            titleOrig: "第4話",
            titleKo: "제4화",
            parasOrig: [
              "アスファルトから立ち上る雨の匂いが、二人の距離を少しだけ近づけた。",
              "「『明日も晴れるといいね』って、さっきの続き、聞かせて」",
              "私は笑って、傘をそっと彼女の方へ傾けた。"
            ],
            parasKo: [
              "아스팔트에서 피어오르는 비 냄새가 두 사람의 거리를 조금 더 좁혀 놓았다.",
              "「『내일도 맑았으면 좋겠네』라고, 아까 하던 이야기 마저 들려줘」",
              "나는 웃으며 우산을 슬그머니 그녀 쪽으로 기울였다."
            ]
          }
        ]
      },
      flat: {
        workId: "demo-flat-2",
        workTitle: "何度もやり直した雨の朝（第一部）",
        workTitleKo: "몇 번이나 다시 시작한 비 오는 아침 (제1부)",
        episodes: [
          {
            episodeIndex: 1,
            url: "demo://works/demo-flat-2/episodes/1",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "何度もやり直した雨の朝（第一部）",
            titleKo: "몇 번이나 다시 시작한 비 오는 아침 (제1부)",
            parasOrig: [
              "目覚まし時計が鳴る三分前、私はいつも同じ天井を見つめて目を覚ます。",
              "「また、この朝からなんだね」",
              "窓の外は、昨日と寸分違わぬ灰色の雨模様だった。"
            ],
            parasKo: [
              "알람이 울리기 3분 전, 나는 언제나 똑같은 천장을 바라보며 눈을 뜬다.",
              "「또, 이 아침부터구나」",
              "창밖은 어제와 한 치도 다르지 않은 잿빛 비가 내리고 있었다."
            ]
          },
          {
            episodeIndex: 2,
            url: "demo://works/demo-flat-2/episodes/2",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "何度もやり直した雨の朝（第一部）",
            titleKo: "몇 번이나 다시 시작한 비 오는 아침 (제1부)",
            parasOrig: [
              "玄関のドアを開けた瞬間、冷たい風が頬を撫でた。",
              "今度こそ、違う選択をしてみようと思った。"
            ],
            parasKo: [
              "현관문을 여는 순간 차가운 바람이 뺨을 스쳤다.",
              "이번에는야말로 다른 선택을 해 보자고 생각했다."
            ]
          },
          {
            episodeIndex: 3,
            url: "demo://works/demo-flat-2/episodes/3",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "第3話(姉視点)",
            titleKo: "제3화(언니 시점)",
            parasOrig: [
              "妹が何かを隠していることは、最初から気づいていた。",
              "「『大丈夫』なんて、嘘をつかないで」",
              "今度こそ、この手を離さないと決めた。"
            ],
            parasKo: [
              "동생이 무언가를 숨기고 있다는 건 처음부터 알고 있었다.",
              "「『괜찮아』 같은 거짓말은 하지 마」",
              "이번에는야말로 이 손을 놓지 않겠다고 다짐했다."
            ]
          }
        ]
      },
      embedded: {
        workId: "demo-emb-3",
        workTitle: "潮風のノート",
        workTitleKo: "바닷바람의 노트",
        episodes: [
          {
            episodeIndex: 1,
            url: "demo://works/demo-emb-3/episodes/1",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "『はじまり』",
            titleKo: "『시작』",
            parasOrig: [
              "海沿いの小さな駅に降り立つと、潮の匂いが胸いっぱいに広がった。",
              "これが、長い夏の最初のページだった。"
            ],
            parasKo: [
              "바닷가의 작은 역에 내리자 짠 바닷바람 냄새가 가슴 가득 퍼졌다.",
              "이것이 길고 긴 여름의 첫 번째 페이지였다."
            ]
          },
          {
            episodeIndex: 2,
            url: "demo://works/demo-emb-3/episodes/2",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "一章『潮の匂いが届かない』 その一",
            titleKo: "1장 『바다 냄새가 닿지 않는』 그 1",
            parasOrig: [
              "「このノート、まだ覚えている？」",
              "机の引き出しの奥から、古びた青い表紙が見えた。"
            ],
            parasKo: [
              "「이 노트, 아직 기억하고 있어?」",
              "책상 서랍 깊숙한 곳에서 낡은 파란색 표지가 보였다."
            ]
          },
          {
            episodeIndex: 3,
            url: "demo://works/demo-emb-3/episodes/3",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "一章『潮の匂いが届かない』 その二",
            titleKo: "1장 『바다 냄새가 닿지 않는』 그 2",
            parasOrig: [
              "波の音だけが、静かな教室の隅まで響いていた。",
              "言葉にできない想いを、そっと余白に書き留める。"
            ],
            parasKo: [
              "파도 소리만이 고요한 교실 구석까지 울려 퍼지고 있었다.",
              "말로 다 하지 못한 마음을 조심스레 여백에 적어 둔다."
            ]
          },
          {
            episodeIndex: 4,
            url: "demo://works/demo-emb-3/episodes/4",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "番外編 放課後の寄り道",
            titleKo: "번외편 방과 후의 딴길",
            parasOrig: [
              "「たまには、いつもと違う道で帰ろうよ」",
              "夕焼けに染まる商店街で、私たちは冷たいラムネを分け合った。"
            ],
            parasKo: [
              "「가끔은 평소와 다른 길로 돌아가자」",
              "노을에 물든 상점가에서 우리는 시원한 라무네를 나누어 마셨다."
            ]
          },
          {
            episodeIndex: 5,
            url: "demo://works/demo-emb-3/episodes/5",
            chapterTitle: "",
            chapterTitleKo: "",
            isFirstInChapter: false,
            titleOrig: "二章『夏の終わり』 その一",
            titleKo: "2장 『여름의 끝』 그 1",
            parasOrig: [
              "八月も終わりに近づき、セミの声が少しだけ静かになった。",
              "「『また来年』って約束、忘れないからね」"
            ],
            parasKo: [
              "8월도 끝나 가면서 매미 소리가 조금씩 잦아들었다.",
              "「『내년에 또』라는 약속, 잊지 않을 거니까」"
            ]
          }
        ]
      }
    };

    function loadDemoWork(kind) {
      const demo = DEMO_WORKS[kind];
      if (!demo) return;
      const items = demo.episodes.map(ep => ({
        ...ep,
        workTitle: demo.workTitle,
        workTitleKo: demo.workTitleKo,
        savedAt: Date.now()
      }));
      cache = cache.filter(c => !(c.url && c.url.startsWith(`demo://works/${demo.workId}/`)));
      items.forEach(it => cache.unshift(it));
      saveCache();

      workTitleCache[demo.workTitle] = demo.workTitleKo;
      saveWorkTitles();

      batchState.workTitle = demo.workTitle;
      batchState.episodes = items.map(it => ({
        url: it.url,
        title: it.titleOrig,
        titleOrig: it.titleOrig,
        titleKo: it.titleKo,
        chapterTitle: it.chapterTitle,
        chapterTitleKo: it.chapterTitleKo,
        episodeIndex: it.episodeIndex,
        globalIndex: it.episodeIndex,
        isFirstInChapter: it.isFirstInChapter
      }));
      batchState.results = items.slice();
      document.getElementById("batchStart").value=1;
      document.getElementById("batchEnd").value=1;
      document.getElementById("batchEnd").max=items.length;
      window.EpisodeDesk?.reset("local");

      const bp = document.getElementById("batchPanel");
      if (bp) bp.style.display = "block";
      const bwt = document.getElementById("batchWorkTitle");
      if (bwt) bwt.textContent = demo.workTitleKo;
      const bci = document.getElementById("batchCountInfo");
      if (bci) bci.textContent = `샘플 ${items.length}화`;
      const urlIn = document.getElementById("urlInput");
      if (urlIn) urlIn.value = items[0].url;

      renderBatchTocGrid();
      renderEpisode(items[0]);
      setStatus(`샘플 체험 모드: '${demo.workTitleKo}' (${items.length}화) 로드 완료 — API 키 없이 바로 변환·저장·PDF 테스트 가능`);
      document.getElementById("demoModal").classList.remove("open");
      toast(`샘플 ${items.length}화를 불러왔습니다!`);
    }

    document.getElementById("demoModeBtn")?.addEventListener("click", () => {
      document.getElementById("demoModal").classList.add("open");
    });
    document.getElementById("closeDemoBtn")?.addEventListener("click", () => {
      document.getElementById("demoModal").classList.remove("open");
    });
    document.getElementById("loadDemo1Btn")?.addEventListener("click", () => loadDemoWork("native"));
    document.getElementById("loadDemo2Btn")?.addEventListener("click", () => loadDemoWork("flat"));
    document.getElementById("loadDemo3Btn")?.addEventListener("click", () => loadDemoWork("embedded"));
    document.getElementById("clearDemoBtn")?.addEventListener("click", () => {
      cache = cache.filter(c => !(c.url && c.url.startsWith("demo://")));
      saveCache();
      if (currentEpisode && currentEpisode.url && currentEpisode.url.startsWith("demo://")) {
        currentEpisode = null;
        window.PaperUI?.home();
      }
      if (batchState.episodes.some(e => e.url && e.url.startsWith("demo://"))) {
        batchState.episodes = [];
        batchState.results = [];
        batchState.workTitle = "";
        renderBatchTocGrid();
      }
      toast("샘플 데이터를 모두 지웠습니다.");
      document.getElementById("demoModal").classList.remove("open");
    });

  
