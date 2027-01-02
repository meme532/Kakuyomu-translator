    function resolveEpisodeDisplayMeta(items, bookTitle) {
      const isSingle = items.length === 1;
      const showChFirst = cfg.pdfShowChapterTitle !== false;
      const forceChAll = Boolean(cfg.pdfChapterOnSingle);
      const bookNorm = normTitle(bookTitle);
      const firstUrl = (items[0] && items[0].url) || "";
      const firstWork = (items[0] && items[0].workTitle) || batchState.workTitle || "";
      const lockedPlan = getLockedWorkStructure(firstUrl, firstWork);

      if (lockedPlan && Array.isArray(lockedPlan.episodes) && lockedPlan.episodes.length) {
        const byUrl = new Map();
        const byIdx = new Map();
        const byOrig = new Map();
        lockedPlan.episodes.forEach(p => {
          if (p.url) byUrl.set(normalizeEpUrl(p.url), p);
          if (p.idx) byIdx.set(Number(p.idx), p);
          if (p.origTitle) byOrig.set(normTitle(p.origTitle), p);
        });
        let prevPlanCh = "";
        return items.map((ep, i) => {
          const globalNum = ep.episodeIndex || (i + 1);
          const urlKey = ep.url ? normalizeEpUrl(ep.url) : "";
          const match = (urlKey && byUrl.get(urlKey))
            || byIdx.get(Number(globalNum))
            || (ep.titleOrig && byOrig.get(normTitle(ep.titleOrig)));
          if (match) {
            const chTitle = String(match.chapterTitle || match.chapterBanner || "").trim();
            const isStart = Boolean(match.chapterBanner) || (Boolean(chTitle) && chTitle !== prevPlanCh);
            if (chTitle) prevPlanCh = chTitle;
            let banner = "";
            if (chTitle) {
              if (isSingle ? forceChAll : (showChFirst && (isStart || forceChAll))) {
                banner = String(match.chapterBanner || chTitle).trim();
              }
            }
            const rawSub = String(match.displayTitle ?? "").trim();
            const cleanSub = (bookNorm && rawSub && normTitle(rawSub) === bookNorm) ? "" : rawSub;
            return {
              globalNum,
              epLabel: String(match.epLabel ?? `제 ${globalNum} 화`).trim(),
              displayTitle: cleanSub,
              chapterBanner: banner,
              isSameAsWork: !cleanSub
            };
          }
          // Fallback for any newly added episode beyond locked plan
          const rawSubtitle = String(ep.titleKo || ep.titleOrig || "").trim();
          const isSame = (ep.workTitle && ep.titleOrig && normTitle(ep.workTitle) === normTitle(ep.titleOrig))
            || (bookNorm && rawSubtitle && normTitle(rawSubtitle) === bookNorm);
          return {
            globalNum,
            epLabel: `제 ${globalNum} 화`,
            displayTitle: isSame ? "" : rawSubtitle,
            chapterBanner: "",
            isSameAsWork: isSame
          };
        });
      }

      const hasNativeChapter = items.some(ep => Boolean((ep.chapterTitleKo || ep.chapterTitle || "").trim()));
      const embeddedList = items.map(ep => {
        const ko = parseEmbeddedChapterTitle(ep.titleKo || "");
        const orig = parseEmbeddedChapterTitle(ep.titleOrig || "");
        if (ko && orig) {
          return {
            chNum: orig.chNum || ko.chNum,
            chLabel: `제${orig.chNum || ko.chNum}장`,
            chName: ko.chName || orig.chName,
            fullChapterTitle: `제${orig.chNum || ko.chNum}장 · ${ko.chName || orig.chName}`,
            subNum: Number.isFinite(orig.subNum) ? orig.subNum : ko.subNum,
            tail: ko.tail || ""
          };
        }
        return ko || orig || null;
      });
      const embeddedCount = embeddedList.filter(Boolean).length;
      const useEmbeddedMode = !hasNativeChapter && (embeddedCount >= 2 || (isSingle && embeddedCount === 1));

      let prevChapterKey = "";
      const chCounters = {};

      return items.map((ep, i) => {
        const globalNum = ep.episodeIndex || (i + 1);
        const origT = String(ep.titleOrig || "").trim();
        const koT = String(ep.titleKo || "").trim();
        const rawSubtitle = koT || origT || "";
        const isSameAsWork = (ep.workTitle && origT && normTitle(ep.workTitle) === normTitle(origT))
          || (bookNorm && rawSubtitle && normTitle(rawSubtitle) === bookNorm)
          || (bookNorm && origT && normTitle(origT) === bookNorm);

        let epLabel = `제 ${globalNum} 화`;
        let displayTitle = isSameAsWork ? "" : rawSubtitle;
        let chapterBanner = "";

        if (useEmbeddedMode) {
          const emb = embeddedList[i];
          if (emb) {
            const chKey = `emb:${emb.chNum}:${normTitle(emb.chName)}`;
            const isFirstInCh = chKey !== prevChapterKey;
            prevChapterKey = chKey;
            const cnt = (chCounters[emb.chNum] || 0) + 1;
            const sub = Number.isFinite(emb.subNum) ? emb.subNum : cnt;
            chCounters[emb.chNum] = Math.max(chCounters[emb.chNum] || 0, sub);
            epLabel = `${emb.chNum}장 ${sub}화`;
            displayTitle = (emb.tail && !isBareEpisodeLabel(emb.tail) && !isSameAsWork) ? emb.tail : "";
            if (isSingle ? forceChAll : (showChFirst && (isFirstInCh || forceChAll))) {
              chapterBanner = emb.fullChapterTitle;
            }
          } else {
            const extraFlag = isExtraEpisodeTitle(origT) || isExtraEpisodeTitle(koT);
            epLabel = extraFlag ? "외전 · 특별편" : "";
            displayTitle = isSameAsWork ? "" : rawSubtitle;
            if (/はじまり|プロローグ|프롤로그|序章|서장/.test(origT + " " + koT)) epLabel = "프롤로그";
            else if (/エピローグ|에필로그|終章|종장/.test(origT + " " + koT)) epLabel = "에필로그";
            else if (/あとがき|후기/.test(origT + " " + koT)) epLabel = "작가 후기";
          }
        } else if (hasNativeChapter) {
          const chTitle = (ep.chapterTitleKo || ep.chapterTitle || "").trim();
          const chKey = chTitle ? `nat:${normTitle(chTitle)}` : "";
          const isFirstInCh = Boolean(chTitle) && (Boolean(ep.isFirstInChapter) || chKey !== prevChapterKey);
          prevChapterKey = chKey;
          epLabel = `제 ${globalNum} 화`;
          displayTitle = (isSameAsWork || isBareEpisodeLabel(displayTitle)) ? "" : displayTitle;
          if (chTitle && (isSingle ? forceChAll : (showChFirst && (isFirstInCh || forceChAll)))) {
            chapterBanner = chTitle;
          }
        } else {
          epLabel = `제 ${globalNum} 화`;
          displayTitle = (isSameAsWork || isBareEpisodeLabel(displayTitle)) ? "" : displayTitle;
        }

        return {
          globalNum,
          epLabel,
          displayTitle,
          chapterBanner,
          isSameAsWork
        };
      });
    }

    function buildExportText(items, workTitle) {
      const firstUrl = (items[0] && items[0].url) || "";
      const bookTitle = getLockedWorkTitle(firstUrl, workTitle) || workTitleCache[workTitle] || workTitle || "카쿠요무 번역본";
      const metas = resolveEpisodeDisplayMeta(items, bookTitle);
      const lines = [bookTitle, ""];
      items.forEach((ep, i) => {
        const m = metas[i];
        if (m.chapterBanner) {
          lines.push("", `==============================`, `   ${m.chapterBanner}`, `==============================`, "");
        }
        const head = [m.epLabel, m.displayTitle].filter(Boolean).join(" — ");
        if (head) lines.push(head, "");
        lines.push(...(ep.parasKo || []).map(p => applyQuoteStyle(p)));
        lines.push("", "");
      });
      return lines.join("\n");
    }

    function buildExportHtmlDoc(items, workTitle) {
      const esc = s => String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
      const firstUrl = (items[0] && items[0].url) || "";
      const bookTitle = getLockedWorkTitle(firstUrl, workTitle) || workTitleCache[workTitle] || workTitle || "카쿠요무 번역본";
      const epRange = items.length > 1
        ? `총 ${items.length}화 수록`
        : (items[0]?.episodeIndex ? `${items[0].episodeIndex}화` : "1화 수록");
      const todayStr = new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
      const metas = resolveEpisodeDisplayMeta(items, bookTitle);

      let body = "";
      if (cfg.pdfIncludeCover !== false) {
        body += `
        <section class="cover">
          <div class="cover-eyebrow">카쿠요무 번역본</div>
          <h1 class="cover-title">${esc(bookTitle)}</h1>
          <div class="cover-rule"></div>
          <div class="cover-meta">${esc(epRange)} · ${esc(todayStr)}</div>
        </section>`;
      }

      if (Boolean(cfg.pdfIncludeToc) && items.length > 1) {
        body += `<br clear="all" style="page-break-before:always; mso-break-type:section-break;" />`;
        body += `<section class="toc"><h2 class="toc-title">목 차</h2><ol>`;
        items.forEach((ep, i) => {
          const m = metas[i];
          const epT = [m.epLabel, m.displayTitle].filter(Boolean).join("  ") || `${m.globalNum}화`;
          body += `<li><a href="#ep-${i + 1}">${esc(epT)}</a></li>`;
        });
        body += `</ol></section>`;
      }

      items.forEach((ep, i) => {
        const m = metas[i];
        if ((cfg.pdfPageBreak !== false || i === 0) && body.length > 0) body += `<br clear="all" style="page-break-before:always; mso-break-type:section-break;" />`;
        body += `<article class="episode" id="ep-${i + 1}">`;
        if (m.chapterBanner) {
          body += `<div class="chapter-badge" style="text-align:center; font-size:15pt; font-weight:700; color:#3D6B56; border-top:1.5px solid #3D6B56; border-bottom:1.5px solid #3D6B56; padding:10px 8px; margin:0 0 22px; background:#F4F7F5;">${esc(m.chapterBanner)}</div>`;
        }
        if (m.epLabel) body += `<div class="ep-num-line">${esc(m.epLabel)}</div>`;
        if (m.displayTitle) body += `<h2 class="ep-title">${esc(m.displayTitle)}</h2>`;
        const koList = ep.parasKo || [];
        koList.forEach(p => {
          const t = applyQuoteStyle(String(p || "").trim());
          if (!t) {
            body += `<div class="para-gap">&nbsp;</div>`;
            return;
          }
          const isDialogue = /^[「『“"'(\[―…\-]/.test(t);
          const cls = isDialogue ? "para dialogue" : "para";
          body += `<p class="${cls}">${esc(t)}</p>`;
        });
        body += `</article>`;
      });

      return `<!DOCTYPE html>
<html lang="ko" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(bookTitle)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" />
  <!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
  <style>
    @page {
      size: A4;
      margin: 22mm 20mm 22mm 20mm;
      @bottom-center {
        content: counter(page);
        font-family: "Pretendard", -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 9pt;
        color: #7b807c;
      }
    }
    @page :first {
      @bottom-center { content: ""; }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      padding: 28px 22px 60px;
      max-width: 680px;
      background: #fff;
      color: #1c1d1b;
      font-family: "Pretendard", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      font-size: 10.5pt;
      line-height: 1.82;
      letter-spacing: -0.01em;
      word-break: keep-all;
    }
    .cover {
      padding: 150pt 12pt 48pt;
      text-align: center;
    }
    .cover-eyebrow {
      font-size: 10pt;
      font-weight: 600;
      letter-spacing: 0.14em;
      color: #3d6b56;
      margin-bottom: 14pt;
    }
    .cover-title {
      font-size: 24pt;
      font-weight: 700;
      line-height: 1.38;
      margin: 0 auto 18pt;
      max-width: 440pt;
      color: #121513;
    }
    .cover-rule {
      width: 48pt;
      height: 1.5pt;
      background: #3d6b56;
      margin: 0 auto 16pt;
    }
    .cover-meta {
      font-size: 10pt;
      color: #6b716c;
    }
    .toc {
      margin: 0;
      padding: 20pt 22pt;
      border-top: 1pt solid #d9d6ce;
      border-bottom: 1pt solid #d9d6ce;
    }
    .toc-title {
      font-size: 14pt;
      font-weight: 700;
      text-align: center;
      letter-spacing: 0.2em;
      color: #3d6b56;
      margin: 0 0 16pt;
    }
    .toc ol {
      margin: 0;
      padding-left: 20pt;
    }
    .toc li {
      margin: 5pt 0;
      font-size: 10pt;
      line-height: 1.6;
    }
    .toc a {
      color: #262926;
      text-decoration: none;
    }
    .episode {
      margin: 0;
      padding-top: 10pt;
    }
    .chapter-badge {
      display: inline-block;
      font-size: 9pt;
      font-weight: 700;
      color: #3d6b56;
      border: 0.75pt solid #b8cdc2;
      background: #f2f7f4;
      padding: 2pt 9pt;
      border-radius: 999px;
      margin-bottom: 10pt;
    }
    .ep-num-line {
      font-size: 9.5pt;
      font-weight: 600;
      letter-spacing: 0.12em;
      color: #3d6b56;
      margin-bottom: 4pt;
    }
    .ep-title {
      font-size: 16pt;
      font-weight: 700;
      line-height: 1.4;
      margin: 0 0 22pt;
      padding-bottom: 10pt;
      border-bottom: 1pt solid #d9d6ce;
      color: #141715;
    }
    p.para {
      margin: 0 0 7pt;
      text-align: ${cfg.pdfAlign === "left" ? "left" : "justify"};
      text-indent: ${cfg.pdfIndent !== false ? "1em" : "0"};
      font-family: "Pretendard", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      font-size: ${Number(cfg.pdfFontSize) || 10}pt;
      line-height: ${Number(cfg.pdfLineHeight) || 1.82};
      orphans: 3;
      widows: 3;
    }
    p.para.dialogue {
      text-indent: 0;
    }
    .para-gap {
      height: 10pt;
      line-height: 10pt;
    }
    @media print {
      body {
        max-width: none;
        padding: 0;
        font-size: 10pt;
        line-height: 1.82;
      }
      .ep-title {
        page-break-after: avoid;
        break-after: avoid;
      }
      p.para {
        page-break-inside: avoid;
        break-inside: avoid;
      }
    }
  </style>
</head>
<body>${body}  <div class="modal-backdrop" id="bgSecWarnModal" style="z-index: 1200;">
    <div class="modal" style="max-width: 440px;">
      <div class="modal-header">
        <h3 id="bgSecWarnTitle" style="color:var(--danger, #B34037); margin:0;">보안 경고</h3>
        <button type="button" id="bgSecWarnCloseBtn">닫기</button>
      </div>
      <div class="modal-body" style="font-size:13.5px; line-height:1.65;">
        <p id="bgSecWarnMsg" style="margin:0 0 14px; white-space:pre-line;"></p>
        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button type="button" id="bgSecWarnCancelBtn">취소</button>
          <button type="button" id="bgSecWarnOkBtn" class="btn-primary">Private 저장소 확인 · 사용</button>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
    }

    function renderBatchToReader(items, workTitle) {
      const meta = document.getElementById("readerMeta");
      const chapEl = document.getElementById("readerChapter");
      const title = document.getElementById("readerTitle");
      const box = document.getElementById("readerContent");
      const wt = workTitleCache[workTitle] || workTitle;
      meta.textContent = `${wt} · 총 ${items.length}화`;
      meta.style.display = "block";
      if (chapEl) chapEl.style.display = "none";
      title.textContent = `${wt} (전체 번역본)`;
      title.style.display = "block";
      box.innerHTML = "";
      items.forEach(ep => {
        if (ep.isFirstInChapter && (ep.chapterTitleKo || ep.chapterTitle)) {
          const ch = document.createElement("div");
          ch.className = "reader-chapter";
          ch.style.marginTop = "26px";
          ch.textContent = `[장 제목] ${ep.chapterTitleKo || ep.chapterTitle}`;
          box.appendChild(ch);
        }
        const h = document.createElement("h2");
        const tag = ep.episodeIndex ? `${ep.episodeIndex}화 · ` : "";
        h.style.cssText = "font-size:1.15em; margin:18px 0 10px; border-bottom:1px solid var(--border); padding-bottom:4px;";
        h.textContent = `${tag}${ep.titleKo || ep.titleOrig || ""}`;
        box.appendChild(h);
        const origList = ep.parasOrig || [];
        (ep.parasKo || []).forEach((txt, idx) => {
          const orig = origList[idx] || "";
          if (!txt.trim() && !orig.trim()) {
            const sp = document.createElement("div");
            sp.className = "para-empty";
            box.appendChild(sp);
            return;
          }
          const div = document.createElement("div");
          div.className = "para-block";
          const pKo = document.createElement("p");
          pKo.className = "para-ko";
          pKo.textContent = txt;
          div.appendChild(pKo);
          if (orig) {
            const pOrig = document.createElement("p");
            pOrig.className = "para-orig";
            pOrig.textContent = orig;
            div.appendChild(pOrig);
          }
          box.appendChild(div);
        });
      });
    }

    async function handleTranslateUrl(targetUrl, forceRetranslate = false) {
      const url = (targetUrl || document.getElementById("urlInput").value).trim();
      if (!url) return toast("카쿠요무 주소를 입력해 주세요.");
      document.getElementById("urlInput").value = url;

      if (!isNative) {
        setStatus("앱(.ipa) 환경 필요");
        return toast("웹소설 URL 직접 불러오기는 iOS 앱(.ipa)에서 동작합니다.");
      }

      if (isWorkMainUrl(url)) {
        try {
          await loadWorkToc(url);
        } catch (err) {
          setProgress(null);
          setStatus(`오류: ${err.message}`);
          toast(err.message);
        }
        return;
      }

      if (!forceRetranslate && !targetUrl) {
        const workMain = extractWorkMainUrl(url);
        if (workMain) {
          const choice = await askWholeOrSingle();
          if (choice === "all") {
            try {
              await loadWorkToc(workMain);
            } catch (err) {
              setProgress(null);
              setStatus(`오류: ${err.message}`);
              toast(err.message);
            }
            return;
          }
        }
      }

      currentAbort = new AbortController();
      try {
        setStatus("본문 불러오는 중...");
        setProgress(0.05);
        const item = await translateSingleEpisodeObj(url, {}, forceRetranslate, true);
        setProgress(null);
        renderEpisode(item);
        renderBatchTocGrid();
        const oCnt = Array.isArray(item.parasOrig) ? item.parasOrig.filter(t => (t || "").trim()).length : 0;
        const kCnt = Array.isArray(item.parasKo) ? item.parasKo.filter((t, i) => (item.parasOrig?.[i] || "").trim() && translatedRow(t)).length : 0;
        if (oCnt > 0 && kCnt < oCnt) {
          setStatus(`부분 완료 (${kCnt}/${oCnt}문단 · 원문 보기 · 직접 번역 가능)`);
        } else {
          setStatus("번역 완료");
        }
      } catch (err) {
        setProgress(null);
        const msg = err.name === "AbortError" ? "번역을 중단했습니다." : `오류: ${err.message}`;
        setStatus(msg);
        toast(msg);
      } finally {
        currentAbort = null;
      }
    }

    function askWholeOrSingle() {
      return new Promise(resolve => {
        const modal = document.getElementById("askBatchModal");
        const yesBtn = document.getElementById("askAllBtn");
        const noBtn = document.getElementById("askOnlyOneBtn");
        const cleanup = (val) => {
          modal.classList.remove("open");
          yesBtn.removeEventListener("click", onYes);
          noBtn.removeEventListener("click", onNo);
          resolve(val);
        };
        const onYes = () => cleanup("all");
        const onNo = () => cleanup("one");
        yesBtn.addEventListener("click", onYes);
        noBtn.addEventListener("click", onNo);
        modal.classList.add("open");
      });
    }

    async function handleTranslateText() {
      const raw = document.getElementById("rawTextInput").value;
      if (!raw.trim()) return toast("번역할 텍스트를 입력해 주세요.");
      try {
        const paras = raw.split(/\r?\n/);
        const translated = await translateLines(paras);
        const item = {
          url: "",
          workTitle: "직접 입력",
          titleOrig: "",
          titleKo: "",
          parasOrig: paras,
          parasKo: translated,
          prevUrl: "",
          nextUrl: ""
        };
        saveToCache(item);
        renderEpisode(item);
        setStatus(missingRows(item) ? "미번역 " + missingRows(item) + "문단 · 원문 보기 가능" : "번역 완료");
      } catch (err) {
        setProgress(null);
        setStatus(`오류: ${err.message}`);
        toast(err.message);
      }
    }

    /* 이벤트 바인딩 */
    document.querySelectorAll(".mode-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-tab").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        document.getElementById("urlPanel").style.display = mode === "url" ? "block" : "none";
        document.getElementById("textPanel").style.display = mode === "text" ? "block" : "none";
        const bgP = document.getElementById("bgPanel");
        if (bgP) bgP.style.display = mode === "bg" ? "block" : "none";
        if (mode === "bg" && typeof window.__onOpenBgTab === "function") window.__onOpenBgTab();
      });
    });

    document.getElementById("translateUrlBtn").addEventListener("click", () => handleTranslateUrl());
    function extractWorkMainUrl(raw) {
      const s = String(raw || "").trim();
      const km = s.match(/^(https?:\/\/kakuyomu\.jp\/works\/\d+)/i);
      if (km) return km[1];
      const nm = s.match(/^(https?:\/\/(?:ncode|novel18)\.syosetu\.com\/[a-z0-9]+)\/?/i);
      if (nm) return `${nm[1].toLowerCase()}/`;
      const num = s.match(/^(https?:\/\/novelup\.plus\/story\/\d+)/i);
      if (num) return num[1];
      const am = s.match(/^(https?:\/\/(?:www\.)?alphapolis\.co\.jp\/novel\/\d+\/\d+)/i);
      if (am) return am[1];
      return "";
    }

    document.getElementById("translateAllBtn").addEventListener("click", async () => {
      const raw = (document.getElementById("urlInput").value || currentEpisode?.url || "").trim();
      if (!raw) return toast("소설 페이지나 회차 주소를 먼저 입력해 주세요.");
      if (!isNative) return toast("전체 번역은 iOS 앱(.ipa)에서 동작합니다.");
      const workMain = extractWorkMainUrl(raw);
      if (!workMain) return toast("지원하는 웹소설 주소(카쿠요무 · 나로우 · 노벨업+ · 알파폴리스)가 아닙니다.");
      try {
        await loadWorkToc(workMain);
      } catch (err) {
        setProgress(null);
        setStatus(`오류: ${err.message}`);
        toast(err.message);
      }
    });
    document.getElementById("translateTextBtn").addEventListener("click", handleTranslateText);
    function openCachedOrTranslate(url, metaOverride = {}) {
      const hit = findSavedEpisode(url);
      if (hit) {
        const total = Array.isArray(hit.parasOrig) ? hit.parasOrig.filter(t => (t || "").trim()).length : 0;
        const done = Array.isArray(hit.parasKo) ? hit.parasKo.filter((t, i) => (hit.parasOrig?.[i] || "").trim() && translatedRow(t)).length : 0;
        renderEpisode({ ...hit, ...metaOverride });
        document.getElementById("urlInput").value = hit.url || url;
        if (total > 0 && done < total) {
          setStatus(`저장된 부분 번역 열기 (${done}/${total}문단 완료 · 원문 보기 · 직접 번역 가능)`);
        } else {
          setStatus("저장된 번역 열기 (다시 번역하려면 '다시 번역' 클릭)");
        }
        renderBatchTocGrid();
        return;
      }
      if (!confirm("저장된 번역 기록이 없는 회차입니다. 새로 번역을 시작할까요?")) {
        setStatus("저장된 번역 없음 (자동 번역 취소)");
        return;
      }
      handleTranslateUrl(url, false);
    }
    document.getElementById("prevEpBtn").addEventListener("click", () => currentEpisode?.prevUrl && openCachedOrTranslate(currentEpisode.prevUrl));
    document.getElementById("nextEpBtn").addEventListener("click", () => currentEpisode?.nextUrl && openCachedOrTranslate(currentEpisode.nextUrl));
    document.getElementById("retranslateBtn").addEventListener("click", () => {
      if (!currentEpisode) return;
      if (currentEpisode.url) handleTranslateUrl(currentEpisode.url, true);
      else handleTranslateText();
    });
    document.getElementById("toggleOrigBtn").addEventListener("click", () => {
      const on = document.body.classList.toggle("show-orig");
      document.getElementById("toggleOrigBtn").textContent = on ? "원문 닫기" : "원문 대조";
    });
    document.getElementById("downloadBtn").addEventListener("click", () => {
      if (!currentEpisode) return toast("저장할 번역 내용이 없습니다.");
      openExportPicker("single");
    });

    /* 설정 모달 */
    function updateKeyCountBadge() {
      const el = document.getElementById("geminiKeyCount");
      if (!el) return;
      const n = (document.getElementById("geminiKeys")?.value || "").split("\n").map(s => s.trim()).filter(Boolean).length;
      el.textContent = n > 0 ? `(현재 ${n}개 등록됨)` : "";
    }
    function syncProviderPanels() {
      const p = document.getElementById("providerSelect").value;
      document.getElementById("cfgGemini").style.display = p === "gemini" ? "block" : "none";
      document.getElementById("cfgOpenAI").style.display = p === "openai" ? "block" : "none";
      document.getElementById("cfgAnthropic").style.display = p === "anthropic" ? "block" : "none";
    }
    function getBgTransCfg() {
      const defaults = {
        provider: cfg.provider || "gemini",
        geminiKeys: cfg.geminiKeys || "",
        geminiModel: cfg.geminiModel || "gemini-3.6-flash",
        openaiKey: cfg.openaiKey || "",
        openaiBaseUrl: cfg.openaiBaseUrl || "https://api.openai.com/v1",
        openaiModel: cfg.openaiModel || "gpt-6-luna",
        anthropicKey: cfg.anthropicKey || "",
        anthropicModel: cfg.anthropicModel || "claude-haiku-5-5",
        thinkingLevel: cfg.thinkingLevel || "",
        temperature: cfg.temperature ?? 0.7,
        chunkChars: cfg.chunkChars || 3200,
        systemPrompt: cfg.systemPrompt || DEFAULT_PROMPT,
        transNote: cfg.transNote || "",
        replaceRules: cfg.replaceRules || "",
        quoteStyle: cfg.quoteStyle || "keep"
      };
      return { ...defaults, ...(bgCfg.trans || {}) };
    }
    function showRecovery(mode) {
      const select=document.getElementById("recoveryLimit");
      const toggle=document.getElementById("offlineEnabled");
      toggle.checked=useOffline(mode);
      toggle.disabled=mode==="local"&&!appleAvailable();
      document.getElementById("offlineLabel").textContent=mode==="bg"?"M2M100으로 차단 문단 보완":appleAvailable()?"Apple 기기 번역으로 차단 문단 보완":"Apple 번역 · IPA 1.0.61 및 iOS 18 이상 필요";
      toggle.onchange=()=>{try{localStorage.setItem("kaku_offline_"+mode,toggle.checked?"on":"off");}catch{toggle.checked=useOffline(mode);toast("저장 공간을 확인해 주세요.");}};
      select.value=String(recoveryLimit(mode));
      select.onchange=()=>{
        try { localStorage.setItem("kaku_recovery_v1_"+mode,select.value); }
        catch { select.value=String(recoveryLimit(mode)); toast("복구 설정 저장 실패"); }
      };
    }
    function openSettings() {
      const isBgMode = window.__appEnvMode === "bg";
      const tCfg = isBgMode ? getBgTransCfg() : cfg;
      showRecovery(isBgMode ? "bg" : "local");
      const banner = document.getElementById("settingsModeBanner");
      if (banner) banner.style.display = isBgMode ? "flex" : "none";
      document.querySelectorAll(".api-key-field-local").forEach(el => {
        el.style.display = isBgMode ? "none" : "";
      });
      const bgGkEl = document.getElementById("bgGeminiKeys");
      if (bgGkEl) {
        bgGkEl.value = (isBgMode ? (tCfg.geminiKeys || "") : (getBgTransCfg().geminiKeys || ""));
        const bgCntEl = document.getElementById("bgGeminiKeyCount");
        if (bgCntEl) {
          const n = bgGkEl.value.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean).length;
          bgCntEl.textContent = n > 0 ? `(${n}개 입력됨)` : "";
        }
      }
      const bgSettingsTab = document.querySelector('.modal-tab[data-tab="bg"]');
      if (bgSettingsTab) {
        bgSettingsTab.style.display = isBgMode ? "" : "none";
        if (!isBgMode && bgSettingsTab.classList.contains("active")) {
          const apiTab = document.querySelector('.modal-tab[data-tab="api"]');
          if (apiTab) apiTab.click();
        }
      }
      document.getElementById("providerSelect").value = tCfg.provider;
      document.getElementById("geminiKeys").value = tCfg.geminiKeys;
      document.getElementById("geminiModel").value = tCfg.geminiModel;
      document.getElementById("openaiKey").value = tCfg.openaiKey;
      document.getElementById("openaiBaseUrl").value = tCfg.openaiBaseUrl;
      document.getElementById("openaiModel").value = tCfg.openaiModel;
      document.getElementById("anthropicKey").value = tCfg.anthropicKey;
      document.getElementById("anthropicModel").value = tCfg.anthropicModel;
      document.getElementById("thinkingLevel").value = tCfg.thinkingLevel ?? "low";
      const tempEl1 = document.getElementById("temperature"); if (tempEl1) tempEl1.value = tCfg.temperature ?? 0.7;
      document.getElementById("chunkChars").value = tCfg.chunkChars;
      document.getElementById("systemPrompt").value = tCfg.systemPrompt;
      document.getElementById("transNote").value = tCfg.transNote;
      document.getElementById("replaceRules").value = tCfg.replaceRules;
      document.getElementById("themeSelect").value = cfg.theme;
      document.getElementById("fontSelect").value = cfg.font;
      document.getElementById("fontSize").value = cfg.fontSize;
      document.getElementById("lineHeight").value = cfg.lineHeight;
      document.getElementById("paraGap").value = cfg.paraGap;
      document.getElementById("padX").value = cfg.padX;
      document.getElementById("indentEm").value = cfg.indentEm;
      document.getElementById("origOpacity").value = cfg.origOpacity;
      document.getElementById("quoteStyle").value = cfg.quoteStyle || "keep";
      document.getElementById("pdfAlign").value = cfg.pdfAlign || "justified";
      document.getElementById("pdfFontSize").value = String(cfg.pdfFontSize || 10);
      document.getElementById("pdfLineHeight").value = String(cfg.pdfLineHeight || 1.82);
      document.getElementById("pdfIndent").checked = cfg.pdfIndent !== false;
      document.getElementById("pdfPageBreak").checked = cfg.pdfPageBreak !== false;
      document.getElementById("pdfIncludeCover").checked = cfg.pdfIncludeCover !== false;
      document.getElementById("pdfIncludeToc").checked = cfg.pdfIncludeToc !== false;
      document.getElementById("pdfShowPageNumbers").checked = cfg.pdfShowPageNumbers !== false;
      document.getElementById("pdfShowChapterTitle").checked = cfg.pdfShowChapterTitle !== false;
      document.getElementById("pdfChapterOnSingle").checked = Boolean(cfg.pdfChapterOnSingle);
      const br = document.getElementById("bgRepoInput");
      if (br) br.value = bgCfg.repo || "";
      const bb = document.getElementById("bgBranchInput");
      if (bb) bb.value = bgCfg.branch || "main";
      const bt = document.getElementById("bgTokenInput");
      if (bt) bt.value = bgCfg.token || "";
      const adk = document.getElementById("bgAllowDirectKey");
      if (adk) adk.checked = Boolean(bgCfg.allowDirectKey);
      const adc = document.getElementById("bgAllowDirectCookie");
      if (adc) adc.checked = Boolean(bgCfg.allowDirectCookie);
      const bc = document.getElementById("bgCookieInput");
      if (bc) bc.value = bgCfg.cookie || "";
      const acc = document.getElementById("bgAutoClearCookie");
      if (acc) acc.checked = bgCfg.autoClearCookie !== false;
      if (typeof updateBgSecretsLink === "function") updateBgSecretsLink();
      syncProviderPanels();
      updateKeyCountBadge();
      document.getElementById("settingsModal").classList.add("open");
    }
    document.getElementById("settingsBtn").addEventListener("click", openSettings);
    document.getElementById("closeSettingsBtn").addEventListener("click", () => document.getElementById("settingsModal").classList.remove("open"));
    document.getElementById("providerSelect").addEventListener("change", syncProviderPanels);
    document.getElementById("geminiKeys").addEventListener("input", updateKeyCountBadge);
    document.querySelectorAll(".model-chip").forEach(btn => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.target || "geminiModel";
        document.getElementById(targetId).value = btn.dataset.model;
        toast(`${btn.dataset.model} 선택됨 (저장 버튼을 눌러 적용)`);
      });
    });
    document.querySelectorAll(".modal-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".modal-tab").forEach(t => t.classList.remove("active"));
        tab.classList.add("active");
        const target = tab.dataset.tab;
        document.querySelectorAll(".tab-pane").forEach(p => {
          p.style.display = p.dataset.pane === target ? "block" : "none";
        });
      });
    });
    document.getElementById("resetPromptBtn").addEventListener("click", () => {
      document.getElementById("systemPrompt").value = DEFAULT_PROMPT;
    });
    document.getElementById("copyLocalToBgSettingsBtn")?.addEventListener("click", () => {
      document.getElementById("providerSelect").value = cfg.provider;
      document.getElementById("geminiKeys").value = cfg.geminiKeys;
      document.getElementById("geminiModel").value = cfg.geminiModel;
      document.getElementById("openaiKey").value = cfg.openaiKey;
      document.getElementById("openaiBaseUrl").value = cfg.openaiBaseUrl;
      document.getElementById("openaiModel").value = cfg.openaiModel;
      document.getElementById("anthropicKey").value = cfg.anthropicKey;
      document.getElementById("anthropicModel").value = cfg.anthropicModel;
      document.getElementById("thinkingLevel").value = cfg.thinkingLevel ?? "low";
      const tempEl2 = document.getElementById("temperature"); if (tempEl2) tempEl2.value = cfg.temperature ?? 0.7;
      document.getElementById("chunkChars").value = cfg.chunkChars;
      document.getElementById("systemPrompt").value = cfg.systemPrompt;
      document.getElementById("transNote").value = cfg.transNote;
      document.getElementById("replaceRules").value = cfg.replaceRules;
      document.getElementById("quoteStyle").value = cfg.quoteStyle || "keep";
      syncProviderPanels();
      updateKeyCountBadge();
      toast("로컬 설정을 불러왔습니다. '저장'을 누르면 백그라운드 전용 설정으로 저장됩니다.");
    });
    let __autoSaveTimer = null;
    let __autoSaveBadgeTimer = null;
    function flashAutoSaveBadge() {
      const badge = document.getElementById("settingsAutoSaveBadge");
      if (!badge) return;
      badge.textContent = "자동 저장됨";
      badge.style.opacity = "1";
      clearTimeout(__autoSaveBadgeTimer);
      __autoSaveBadgeTimer = setTimeout(() => { badge.style.opacity = "0"; }, 1800);
    }
    function persistSettings({ closeModal = false, silent = false } = {}) {
      const isBgMode = window.__appEnvMode === "bg";
      const transVals = {
        provider: document.getElementById("providerSelect").value,
        geminiKeys: (isBgMode ? (document.getElementById("bgGeminiKeys")?.value ?? document.getElementById("geminiKeys").value) : document.getElementById("geminiKeys").value),
        geminiModel: document.getElementById("geminiModel").value.trim().replace(/^gemini-4-helium$/i,"gemini-helium") || "gemini-3.6-flash",
        openaiKey: document.getElementById("openaiKey").value.trim(),
        openaiBaseUrl: document.getElementById("openaiBaseUrl").value.trim() || "https://api.openai.com/v1",
        openaiModel: document.getElementById("openaiModel").value.trim() || "gpt-6-luna",
        anthropicKey: document.getElementById("anthropicKey").value.trim(),
        anthropicModel: document.getElementById("anthropicModel").value.trim() || "claude-haiku-5-5",
        thinkingLevel: document.getElementById("thinkingLevel").value,
        temperature: Number(document.getElementById("temperature")?.value) || 0.7,
        chunkChars: Number(document.getElementById("chunkChars").value) || 3200,
        systemPrompt: document.getElementById("systemPrompt").value,
        transNote: document.getElementById("transNote").value,
        replaceRules: document.getElementById("replaceRules").value,
        quoteStyle: document.getElementById("quoteStyle").value || "keep"
      };
      if (isBgMode) {
        bgCfg.trans = transVals;
        saveBgCfg();
        if (typeof updateBgSyncedSummary === "function") updateBgSyncedSummary();
      }
      cfg = {
        ...(isBgMode ? cfg : { ...cfg, ...transVals }),
        theme: document.getElementById("themeSelect").value,
        font: document.getElementById("fontSelect").value,
        fontSize: Number(document.getElementById("fontSize").value) || 17,
        lineHeight: Number(document.getElementById("lineHeight").value) || 1.75,
        paraGap: Number(document.getElementById("paraGap").value) || 12,
        padX: Number(document.getElementById("padX").value) || 24,
        indentEm: Number(document.getElementById("indentEm").value) || 0,
        origOpacity: Number(document.getElementById("origOpacity").value) || 60,
        pdfAlign: document.getElementById("pdfAlign").value || "justified",
        pdfFontSize: Number(document.getElementById("pdfFontSize").value) || 10,
        pdfLineHeight: Number(document.getElementById("pdfLineHeight").value) || 1.82,
        pdfIndent: document.getElementById("pdfIndent").checked,
        pdfPageBreak: document.getElementById("pdfPageBreak").checked,
        pdfIncludeCover: document.getElementById("pdfIncludeCover").checked,
        pdfIncludeToc: document.getElementById("pdfIncludeToc").checked,
        pdfShowPageNumbers: document.getElementById("pdfShowPageNumbers").checked,
        pdfShowChapterTitle: document.getElementById("pdfShowChapterTitle").checked,
        pdfChapterOnSingle: document.getElementById("pdfChapterOnSingle").checked
      };
      saveCfg();
      applyTheme();
      updateQuotaPill();
      if (!silent && currentEpisode) renderEpisode(currentEpisode);
      if (closeModal) {
        document.getElementById("settingsModal").classList.remove("open");
        toast("설정을 저장했습니다.");
      } else {
        flashAutoSaveBadge();
      }
    }
    document.getElementById("saveSettingsBtn").addEventListener("click", () => persistSettings({ closeModal: true }));
    (function bindSettingsAutoSave() {
      const modal = document.getElementById("settingsModal");
      if (!modal) return;
      modal.addEventListener("change", (ev) => {
        const el = ev.target;
        if (!el || !el.matches("input, select, textarea")) return;
        clearTimeout(__autoSaveTimer);
        persistSettings({ closeModal: false, silent: false });
      });
      modal.addEventListener("input", (ev) => {
        const el = ev.target;
        if (!el || !el.matches("input, textarea")) return;
        if (el.type === "checkbox" || el.type === "radio") return;
        if (el.id === "bgGeminiKeys") {
          const bgCntEl = document.getElementById("bgGeminiKeyCount");
          if (bgCntEl) {
            const n = el.value.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean).length;
            bgCntEl.textContent = n > 0 ? `(${n}개 입력됨)` : "";
          }
          if (window.__appEnvMode === "bg") {
            const localGk = document.getElementById("geminiKeys");
            if (localGk) localGk.value = el.value;
          }
        }
        clearTimeout(__autoSaveTimer);
        __autoSaveTimer = setTimeout(() => persistSettings({ closeModal: false, silent: false }), 250);
      });
    })();

    /* 기록 모달 */
    document.getElementById("historySearch").addEventListener("input",renderHistory);
    document.getElementById("pendingOnly").addEventListener("change",renderHistory);
    function renderHistory() {
      const box = document.getElementById("historyList");
      box.innerHTML = "";
      if (!cache.length) {
        document.getElementById("historyStats").textContent="저장 0건";
        box.innerHTML = '<div class="empty-state">저장된 번역 기록이 없습니다.</div>';
        return;
      }
      const only = document.getElementById("pendingOnly").checked;
      const q=String(document.getElementById("historySearch").value||"").trim().toLowerCase();
      document.getElementById("historyStats").textContent="저장 "+cache.length+"건 · 미번역 "+cache.filter(missingRows).length+"건";
      if (only && !cache.some(missingRows)) {
        box.textContent = "미번역 문단이 없습니다.";
        return;
      }
      cache.forEach(item => {
        if (only && !missingRows(item)) return;
        if (q && ![item.workTitleKo,item.workTitle,item.titleKo,item.titleOrig,item.episodeIndex?item.episodeIndex+"화":""].join(" ").toLowerCase().includes(q)) return;
        const row = document.createElement("div");
        row.className = "history-item";
        const info = document.createElement("div");
        info.className = "history-info";
        info.innerHTML = `<div class="history-title"></div><div class="history-sub"></div>`;
        const origCnt = Array.isArray(item.parasOrig) ? item.parasOrig.filter(t => (t || "").trim()).length : 0;
        const koCnt = Array.isArray(item.parasKo) ? item.parasKo.filter((t, i) => (item.parasOrig?.[i] || "").trim() && translatedRow(t)).length : 0;
        const epMatch = String(item.url || "").match(/\/episodes\/(\d+)/i);
        const epNumLabel = item.episodeIndex ? `${item.episodeIndex}화 · ` : "";
        const statusLabel = origCnt > 0 ? (koCnt >= origCnt ? "완료" : `부분 ${koCnt}/${origCnt}`) : "저장됨";
        const shortId = epMatch ? ` · #${epMatch[1].slice(-5)}` : "";
        info.querySelector(".history-title").textContent = `${epNumLabel}${item.titleKo || item.titleOrig || "직접 입력 번역"}`;
        const stamp = String(item.savedAt || "");
        const date = /^\d{13}$/.test(stamp) ? new Date(Number(stamp)).toLocaleDateString("ko-KR") : stamp;
        info.querySelector(".history-sub").textContent = [statusLabel,(item.workTitleKo || item.workTitle || "카쿠요무")+shortId,date].filter(Boolean).join(" · ");
        info.addEventListener("click", () => {
          renderEpisode(item);
          if (item.url) {
            document.getElementById("urlInput").value = item.url;
            const bgUrlEl = document.getElementById("bgWorkUrlInput");
            if (bgUrlEl) {
              const norm = extractWorkMainUrl(item.url) || item.url;
              if (bgUrlEl.value.trim() !== norm) {
                bgUrlEl.value = norm;
                bgUrlEl.dispatchEvent(new Event("input",{bubbles:true}));
                const badge = document.getElementById("bgTocInfoBadge");
                if (badge) { badge.style.display = "none"; badge.textContent = ""; }
              }
            }
          }
          document.getElementById("historyModal").classList.remove("open");
        });
        const del = document.createElement("button");
        del.textContent = "삭제";
        del.className = "btn-danger";
        del.addEventListener("click", () => {
          if(!cache.includes(item))return renderHistory();
          if(!confirm([item.workTitleKo||item.workTitle,info.querySelector(".history-title").textContent].filter(Boolean).join(" · ")+"\n이 회차의 기기 번역 기록을 삭제할까요?"))return;
          const before=cache;
          cache=cache.filter(x=>x!==item);
          if(!saveCache()){cache=before;return;}
          renderHistory();
        });
        row.appendChild(info);
        const heldRows = (item.parasOrig || []).map((text,id)=>({text,id})).filter(x=>
          x.text?.trim() && /^\[API 차단[^\]]*PROHIBITED_CONTENT/i.test(item.parasKo?.[x.id] || ""));
        const device=typeof appleAvailable==="function" && appleAvailable();
        if (heldRows.length && (device || cfg.provider==="gemini")) {
          const recover=document.createElement("button");
          recover.type="button";
          recover.textContent=device?"Apple 보완":"복구";
          recover.onclick=async()=>{
            if (currentAbort || batchState.running) return toast("진행 중인 번역을 먼저 마쳐 주세요.");
            if (!confirm(device ? "Apple 기기 번역으로 차단된 "+heldRows.length+"문단만 보완할까요?" : "로컬 Gemini로 보류된 "+heldRows.length+"문단만 번역할까요? 추가 호출 요금이 발생할 수 있습니다.")) return;
            recover.disabled=true;
            const controller=new AbortController();
            currentAbort=controller;
            try {
              const lines=heldRows.map(x=>x.text);
              const saved=new Set();
              const merge=arr=>{
                const pos=cache.indexOf(item);
                if (pos<0) return;
                const next=item.parasKo.slice();
                const added=[];
                heldRows.forEach((row,k)=>{
                  if (!translatedRow(next[row.id]) && translatedRow(arr[k])) {
                    next[row.id]=arr[k]; added.push(row.id);
                  }
                });
                if (!added.length) return;
                const old={...item};
                Object.assign(item,{parasKo:next,savedAtMs:Date.now(),savedAt:new Date().toLocaleString("ko-KR")});
                if (!saveCache()) { Object.assign(item,old); throw new Error("저장 실패 · 기존 기록 유지"); }
                added.forEach(id=>saved.add(id));
                if (item.url) batchState.results=batchState.results.map(x=>isSameEpisodeUrl(x.url,item.url) ? protectTranslation(item,x,true) : x);
              };
              if(device) {
                const mapped=lines.map((text,id)=>({text,id}));
                await appleOnly(mapped,accepted=>{
                  const output=[];
                  accepted.forEach(([r,ko])=>{output[r.id]=applyReplace(ko);});
                  merge(output);
                });
              } else merge(await translateLines(lines,merge,null,"",0,item.url));
              toast("복구 완료 "+saved.size+"/"+lines.length+"문단");
            } catch(err) { toast(err.message); }
            finally {
              if (currentAbort===controller) currentAbort=null;
              setProgress(null);renderHistory();renderBatchTocGrid();
            }
          };
          row.appendChild(recover);
        }
        row.appendChild(del);
        box.appendChild(row);
      });
      if (!box.childElementCount && q) box.textContent="일치하는 기록이 없습니다.";
    }
    document.getElementById("historyBtn").addEventListener("click", () => {
      renderHistory();
      document.getElementById("historyModal").classList.add("open");
    });
    document.getElementById("closeHistoryBtn").addEventListener("click", () => document.getElementById("historyModal").classList.remove("open"));
    document.getElementById("readerSourceUrlCopyBtn")?.addEventListener("click", async () => {
      const u = document.getElementById("readerSourceUrlLink")?.textContent?.trim() || "";
      if (!u) return;
      try {
        await navigator.clipboard.writeText(u);
        toast("원본 링크를 복사했습니다.");
      } catch {
        toast("복사 실패 — 링크를 길게 눌러 복사하세요.");
      }
    });
    document.getElementById("clearHistoryBtn").addEventListener("click", () => {
      if(!cache.length || !confirm("기기에 저장된 번역 기록 "+cache.length+"건을 모두 삭제할까요? 이 작업은 되돌릴 수 없어요."))return;
      const before=cache;
      cache = [];
      if(!saveCache()){cache=before;return;}
      renderHistory();
      toast("기록을 모두 삭제했습니다.");
    });

    /* 초기 실행 */
    function openQuotaModal() {
      renderQuotaModal();
      document.getElementById("quotaModal").classList.add("open");
    }
    document.getElementById("quotaBtn").addEventListener("click", openQuotaModal);
    document.getElementById("quotaPill").addEventListener("click", openQuotaModal);
    document.getElementById("closeQuotaBtn").addEventListener("click", () => document.getElementById("quotaModal").classList.remove("open"));
    document.querySelectorAll(".open-ext-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const url = btn.dataset.url;
        if (isNative) {
          try {
            await callBridge("openExternal", { url });
            return;
          } catch {
            try { await navigator.clipboard.writeText(url); } catch {}
            document.getElementById("extLinkHint").textContent = "구버전 앱에서는 링크를 복사했습니다. Safari 주소창에 붙여넣어 열어주세요.";
            toast("링크 복사됨 — Safari에서 열어주세요");
          }
        } else {
          window.open(url, "_blank", "noopener");
        }
      });
    });
    document.querySelectorAll(".copy-url-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const url = btn.dataset.url;
        try {
          await navigator.clipboard.writeText(url);
          toast("AI Studio 비율제한 링크를 복사했습니다.");
        } catch {
          prompt("아래 링크를 복사해 Safari에서 열어주세요:", url);
        }
      });
    });
    (function initLocalPackCheckbox() {
      const cb = document.getElementById("localPackShortEps");
      if (!cb) return;
      cb.checked = Boolean(cfg.packShortEps);
      cb.addEventListener("change", () => {
        cfg.packShortEps = cb.checked;
        saveCfg();
      });
    })();

    async function translateLocalPackedEpisodes(packItems, startLabel = "") {
      // packItems: [{ meta, globalNum, ep, workTitle, workKey, needWorkTitle, chTitle, isFirst, epTitleOrig, epTitleSameAsWork, existingOut, headLines, allLines, workIdx, chapIdx, titleIdx }]
      const tagged = [];
      for (const b of packItems) {
        b.allLines.forEach((line, li) => {
          const t = String(line || "").trim();
          if (!t) return;
          const prev = b.existingOut && b.existingOut[li];
          if (prev && !prev.startsWith("[번역 중단") && !isUntranslatedJapanese(t, prev)) return;
          tagged.push({ id: tagged.length, text: t, target: b, lineIdx: li });
        });
        b.outArr = (b.existingOut && b.existingOut.length === b.allLines.length) ? b.existingOut.slice() : b.allLines.map(() => "");
      }
      const sys = translationInstructions(packItems[0]?.ep?.url || packItems[0]?.meta?.url, packItems.flatMap(b=>b.ep?.rubyHints || []));
      if (!currentAbort) currentAbort = new AbortController();
      let remaining = tagged.slice();
      for (let pass = 1; pass <= 4 && remaining.length > 0; pass++) {
        if (currentAbort.signal.aborted || batchState.stopRequested) {
          throw new Error("번역을 중단했습니다. (진행된 분량 저장됨)");
        }
        setStatus(`${startLabel} 묶음 번역 중 (${tagged.length - remaining.length}/${tagged.length}문단 · ${pass}패스)`);
        const prompt = remaining.map(it => `[${it.id}] ${it.text}`).join("\n");
        let raw = "", held = "";
        try {
          const reply = await callAIStream(sys, prompt, text => { raw = text.slice(0,text.lastIndexOf("\n")+1); });
          if (!reply.finishReason || reply.finishReason === "STOP") raw = reply.text;
          else if (reply.finishReason === "MAX_TOKENS") held = "[번역 중단: 출력 길이 제한]";
        } catch (err) {
          held = deferredReason(err);
          if (!held || err.name === "AbortError") throw err;
        }
        const parsed = parseTaggedOutput(raw, remaining.map(it => it.id));
        const nextRem = [];
        remaining.forEach((it, idx) => {
          const ko = (parsed[idx] || "").trim();
          if (ko && !needsTranslationRetry(it.text, ko)) {
            it.target.outArr[it.lineIdx] = applyReplace(ko);
          } else if (held) {
            it.target.outArr[it.lineIdx] = held;
          } else {
            nextRem.push(it);
          }
        });
        if (held.includes("PROHIBITED_CONTENT")) {
          const pending = remaining.filter(it => it.lineIdx >= it.target.headLines.length &&
            it.target.outArr[it.lineIdx] === held);
          await recoverLocal(pending,sys,accepted=>{
            for (const [it,ko] of accepted) {
              const value=applyReplace(ko);
              if (value.trim()) it.target.outArr[it.lineIdx]=value;
            }
          });
        }
        remaining = nextRem;
        if (remaining.length > 0) await new Promise(r => setTimeout(r, 400));
      }
      for (const b of packItems) {
        if (b.workIdx >= 0 && b.outArr[b.workIdx] && translatedRow(b.outArr[b.workIdx])) {
          const cleanKo = b.outArr[b.workIdx].trim();
          if (b.workKey) workTitleCache[b.workKey] = cleanKo;
          if (b.workTitle) workTitleCache[b.workTitle] = cleanKo;
          saveWorkTitles();
        }
        const finalWorkTitleKo = (b.workKey && workTitleCache[b.workKey]) || workTitleCache[b.workTitle] || b.cachedWt || b.workTitle;
        const finalTitleKo = b.titleIdx >= 0 ? (translatedRow(b.outArr[b.titleIdx]) ? b.outArr[b.titleIdx] : b.epTitleOrig) : (b.epTitleSameAsWork ? finalWorkTitleKo : b.epTitleOrig);
        b.finalItem = {
          url: b.ep.url || b.meta.url,
          workTitle: b.workTitle,
          workTitleKo: finalWorkTitleKo,
          chapterTitle: b.chTitle,
          chapterTitleKo: b.chapIdx >= 0 ? (translatedRow(b.outArr[b.chapIdx]) ? b.outArr[b.chapIdx] : b.chTitle) : "",
          chapterIndex: b.meta.chapterIndex || 0,
          episodeIndex: b.globalNum,
          isFirstInChapter: b.isFirst,
          titleOrig: b.epTitleOrig,
          titleKo: finalTitleKo,
          parasOrig: b.ep.paragraphs || [],
          parasKo: b.outArr.slice(b.headLines.length),
          prevUrl: b.ep.prevUrl || "",
          nextUrl: b.ep.nextUrl || ""
        };
        saveToCache(b.finalItem);
      }
    }

    document.getElementById("batchRunBtn").addEventListener("click", async () => {
      if (!batchState.episodes.length || batchState.running) return;
      if(window.__appEnvMode==="bg")return;
      if(!window.EpisodeDesk)return toast("화수 선택 화면을 불러오지 못했어요. 앱을 다시 열어 주세요.");
      const choice=window.EpisodeDesk.read("local");
      if(choice.error)return toast(choice.error);
      const {s,e}=choice;
      const typed=extractWorkMainUrl(document.getElementById("urlInput").value);
      const loaded=extractWorkMainUrl(batchState.episodes[0]?.url);
      if(typed && loaded && typed!==loaded)return toast("주소와 목차가 달라요. 목차를 다시 불러와 주세요.");
      const firstBatchUrl = batchState.episodes[0]?.url || "";
      if (batchState.workTitle && !getLockedWorkTitle(firstBatchUrl, batchState.workTitle) && !batchState.titlePromptShown) {
        batchState.titlePromptShown = true;
        openTitleCompareModal(true);
        return;
      }
      batchState.running = true;
      batchState.stopRequested = false;
      batchState.results = [];
      document.getElementById("batchRunBtn").disabled = true;
      document.getElementById("batchStopBtn").disabled = false;

      const positions=choice.list || Array.from({length:e-s+1},(_,i)=>s+i);
      const queue = positions.map(n=>batchState.episodes[n-1]);
      window.PaperUI?.busy(true);
      let skippedCount = 0;
      const useLocalPack = Boolean(document.getElementById("localPackShortEps")?.checked);
      const localMaxChars = Math.max(800, Number(cfg.chunkChars) || 3000);
      try {
        if (useLocalPack) {
          let pack = [];
          let packLen = 0;
          const pushDone = (done, firstRefIdx) => {
            batchState.results.push(done);
            if (batchState.results.length === 1) {
              const firstIdx = Math.max(0, firstRefIdx);
              renderEpisode({
                ...done,
                episodeIndex: done.episodeIndex || (firstIdx + 1),
                prevUrl: firstIdx > 0 ? batchState.episodes[firstIdx - 1].url : done.prevUrl,
                nextUrl: firstIdx < batchState.episodes.length - 1 ? batchState.episodes[firstIdx + 1].url : done.nextUrl
              });
            }
          };
          const flushLocalPack = async () => {
            if (!pack.length) return;
            const epNums = pack.map(b => `${b.globalNum}화`).join("+");
            currentRunningUrl = pack[0].meta.url;
            renderBatchTocGrid();
            setStatus(`일괄 묶음 번역 (${epNums} · ${packLen}자)`);
            await translateLocalPackedEpisodes(pack, epNums);
            for (const b of pack) pushDone(b.finalItem, s - 1);
            renderBatchTocGrid();
            setProgress(batchState.results.length / queue.length);
            pack = [];
            packLen = 0;
          };
          for (let i = 0; i < queue.length; i++) {
            if (batchState.stopRequested) break;
            const meta = queue[i];
            const globalNum = positions[i];
            const hit = findSavedEpisode(meta.url);
            const hasPartial = hit && Array.isArray(hit.parasKo) && hit.parasKo.some((t, idx) => (hit.parasOrig?.[idx] || "").trim() && !t);
            if (hit && !hasPartial) {
              pushDone({ ...hit, episodeIndex: globalNum, workTitleKo: hit.workTitleKo || workTitleCache[getWorkKey(meta.url, hit.workTitle || batchState.workTitle)] || "" }, s - 1);
              renderBatchTocGrid();
              setProgress((i + 1) / queue.length);
              continue;
            }
            const ep = await callBridge("fetchEpisode", { url: meta.url });
            if (ep.needsLogin) throw new Error("구독/로그인 회차입니다. 우측 상단에서 카쿠요무 로그인 후 다시 시도해 주세요.");
            const origWorkTitle = (batchState.workTitle || ep.workTitle || "").trim();
            const workKey = getWorkKey(ep.url || meta.url, origWorkTitle);
            const cachedWt = (workKey && workTitleCache[workKey]) || (origWorkTitle && workTitleCache[origWorkTitle]) || "";
            const needWorkTitle = Boolean(origWorkTitle && !cachedWt);
            const chTitle = meta.chapterTitle || ep.chapterTitle || "";
            const isFirst = Boolean(meta.isFirstInChapter || (chTitle && !ep.prevUrl));
            const epTitleOrig = (ep.title || "").trim();
            const epTitleSameAsWork = Boolean(origWorkTitle && epTitleOrig && normTitle(epTitleOrig) === normTitle(origWorkTitle));
            const headLines = [];
            let workIdx = -1; if (needWorkTitle) { workIdx = headLines.length; headLines.push(origWorkTitle); }
            let chapIdx = -1; if (isFirst && chTitle) { chapIdx = headLines.length; headLines.push(chTitle); }
            let titleIdx = -1; if (epTitleOrig && !epTitleSameAsWork) { titleIdx = headLines.length; headLines.push(epTitleOrig); }
            const allLines = [...headLines, ...(ep.paragraphs || [])];
            const existingOut = hasPartial ? [...headLines.map(() => ""), ...(hit.parasKo || [])] : null;
            const estLen = allLines.reduce((acc, t) => acc + String(t || "").trim().length + 6, 0);
            if (estLen > localMaxChars) {
              await flushLocalPack();
              currentRunningUrl = meta.url;
              renderBatchTocGrid();
              const done = await translateSingleEpisodeObj(meta.url, {
                workTitle: batchState.workTitle,
                chapterTitle: meta.chapterTitle || "",
                chapterIndex: meta.chapterIndex || 0,
                episodeIndex: globalNum,
                isFirstInChapter: Boolean(meta.isFirstInChapter)
              }, false, true);
              pushDone(done, s - 1);
              renderBatchTocGrid();
              setProgress((i + 1) / queue.length);
              continue;
            }
            if (pack.length && packLen + estLen > localMaxChars) await flushLocalPack();
            pack.push({ meta, globalNum, ep, workTitle: origWorkTitle, workKey, cachedWt, needWorkTitle, chTitle, isFirst, epTitleOrig, epTitleSameAsWork, existingOut, headLines, allLines, workIdx, chapIdx, titleIdx });
            packLen += estLen;
          }
          await flushLocalPack();
        } else for (let i = 0; i < queue.length; i++) {
          if (batchState.stopRequested) break;
          const meta = queue[i];
          const globalNum = positions[i];
          currentRunningUrl = meta.url;
          renderBatchTocGrid();
          setStatus(`일괄 번역 (${globalNum}화 · ${i + 1}/${queue.length}): ${meta.title || ""}`);
          setProgress((i + 0.08) / queue.length);
          let done;
          try {
            done = await translateSingleEpisodeObj(meta.url, {
              workTitle: batchState.workTitle,
              chapterTitle: meta.chapterTitle || "",
              chapterIndex: meta.chapterIndex || 0,
              episodeIndex: globalNum,
              isFirstInChapter: Boolean(meta.isFirstInChapter)
            }, false, true);
          } catch (epErr) {
            if (epErr.name === "AbortError" || batchState.stopRequested) throw epErr;
            const msg = String(epErr.message || "");
            if (msg.includes("PROHIBITED_CONTENT") || msg.includes("SAFETY") || msg.includes("입력 차단") || msg.includes("빈 응답")) {
              skippedCount += 1;
              done = {
                url: meta.url,
                workTitle: batchState.workTitle,
                chapterTitle: meta.chapterTitle || "",
                chapterTitleKo: "",
                chapterIndex: meta.chapterIndex || 0,
                episodeIndex: globalNum,
                isFirstInChapter: Boolean(meta.isFirstInChapter),
                titleOrig: meta.title || `${globalNum}화`,
                titleKo: `${meta.title || `${globalNum}화`} [API 차단으로 건너뜀]`,
                parasOrig: [],
                parasKo: [`[이 회차는 AI 제공자 정책(${msg})으로 번역되지 않아 건너뛰었습니다.]`],
                prevUrl: "",
                nextUrl: ""
              };
            } else {
              throw epErr;
            }
          }
          batchState.results.push(done);
          if (batchState.results.length === 1) {
            const firstIdx = Math.max(0, s - 1);
            renderEpisode({
              ...done,
              episodeIndex: done.episodeIndex || (firstIdx + 1),
              prevUrl: firstIdx > 0 ? batchState.episodes[firstIdx - 1].url : done.prevUrl,
              nextUrl: firstIdx < batchState.episodes.length - 1 ? batchState.episodes[firstIdx + 1].url : done.nextUrl
            });
          } else if (currentEpisode && isSameEpisodeUrl(currentEpisode.url, done.url)) {
            const curIdx = batchState.episodes.findIndex(e => isSameEpisodeUrl(e.url, currentEpisode.url));
            document.getElementById("prevEpBtn").disabled = !(curIdx > 0 || currentEpisode.prevUrl);
            document.getElementById("nextEpBtn").disabled = !(curIdx >= 0 && curIdx < batchState.episodes.length - 1) && !currentEpisode.nextUrl;
          }
          renderBatchTocGrid();
          setProgress((i + 1) / queue.length);
        }
        const skipNote = skippedCount > 0 ? ` · ${skippedCount}화 차단 건너뜀` : "";
        setStatus(batchState.stopRequested ? `일괄 번역 중단됨 (${batchState.results.length}화 저장${skipNote})` : `저장 ${batchState.results.length}화 · 미번역 포함 ${batchState.results.filter(missingRows).length}화${skipNote}`);
      } catch (err) {
        setStatus(`일괄 번역 오류: ${err.message}`);
        toast(err.message);
      } finally {
        batchState.running = false;
        currentRunningUrl = "";
        window.PaperUI?.busy(false);
        currentAbort = null;
        renderBatchTocGrid();
        setProgress(null);
        document.getElementById("batchRunBtn").disabled = false;
        document.getElementById("batchStopBtn").disabled = true;
      }
    });

    document.getElementById("cancelTransBtn").addEventListener("click", () => {
      batchState.stopRequested = true;
      if (currentAbort) currentAbort.abort();
      toast("번역을 중단했습니다.");
    });

    document.getElementById("batchStopBtn").addEventListener("click", () => {
      batchState.stopRequested = true;
      if (currentAbort) currentAbort.abort();
      toast("번역을 즉시 중단합니다.");
    });

    let lastExportPayload = { content: "", filename: "", mime: "text/plain;charset=utf-8", plainText: "" };

document.addEventListener("DOMContentLoaded",()=>{
  document.getElementById("jumpToShelf").onclick=()=>document.getElementById("bgWorksList").scrollIntoView({behavior:"smooth",block:"start"});
  function refreshBadge(){
    document.getElementById("localOfflineBadge").textContent=cfg.provider==="gemini"&&appleAvailable()&&useOffline("local")?"Apple 번역 대기":"로컬";
  }
  refreshBadge();
  document.getElementById("settingsModal").addEventListener("change",refreshBadge);
});
