    async function bgFetchTocInfo(showToast = true) {
      const rawUrl = (document.getElementById("bgWorkUrlInput")?.value || "").trim();
      const workUrl = extractWorkMainUrl(rawUrl) || rawUrl;
      if (!isNovelWorkUrl(workUrl)) {
        if (showToast) toast("올바른 카쿠요무 또는 나로우 URL을 먼저 입력해 주세요.");
        return null;
      }
      if (!isNative || typeof callBridge !== "function") {
        if (showToast) toast("목차 사전 확인은 iOS 앱(.ipa) 환경에서 동작합니다.");
        return null;
      }
      const btn = document.getElementById("bgCheckTocBtn");
      const badge = document.getElementById("bgTocInfoBadge");
      if (btn?.disabled) return null;
      const current=()=>{
        const input=document.getElementById("bgWorkUrlInput").value.trim();
        return (extractWorkMainUrl(input)||input)===workUrl;
      };
      const oldTxt = btn ? btn.textContent : "목차 확인";
      if (btn) { btn.disabled = true; btn.textContent = "확인 중..."; }
      try {
        const toc = await callBridge("fetchWorkToc", { url: workUrl });
        const eps = Array.isArray(toc?.episodes) ? toc.episodes : [];
        if (!current())return null;
        if (!eps.length)throw new Error("회차가 없습니다. 주소나 로그인을 확인해 주세요.");
        const previous=window.__bgPrefetchedToc;
        const same=previous?.url===workUrl && previous.episodes.length===eps.length &&
          eps.every((ep,i)=>ep.url && ep.url===previous.episodes[i].url);
        if(same)previous.episodes.forEach((ep,i)=>Object.assign(ep,eps[i]));
        else if(previous)window.EpisodeDesk?.resetBackground();
        window.__bgPrefetchedToc = {
          url: workUrl,
          workTitle: String(toc?.workTitle || "").trim(),
          episodes: same?previous.episodes:eps
        };
        if (badge) {
          badge.textContent = `✓ 목차 확인됨: ${toc?.workTitle || "소설"} · 총 ${eps.length}화 (API 호출 0회)`;
          badge.style.display = "block";
        }
        window.EpisodeDesk?.refresh("bg");
        if(showToast&&window.__appEnvMode==="bg")window.EpisodeDesk?.open("bg",same);

        return window.__bgPrefetchedToc;
      } catch (e) {
        if(!current())return null;
        if(window.__bgPrefetchedToc)window.EpisodeDesk?.resetBackground();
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
    ["bgParallelConcurrency", "bgRetryKeyRounds", "bgRetryDeepSplit", "bgRetryLowerThinking", "bgRetrySwitchModel"].forEach(id => {
      document.getElementById(id)?.addEventListener("change", updateBgSyncedSummary);
    });
    document.getElementById("bgOpenBetaBtn")?.addEventListener("click", () => {
      if (typeof openBetaOptModal === "function") openBetaOptModal();
    });
    let bgSecWarnCb = null;
    function ensureBgSecWarnModal() {
      let m = document.getElementById("bgSecWarnModal");
      if (!m) {
        m = document.createElement("div");
        m.id = "bgSecWarnModal";
        m.className = "modal-backdrop";
        m.style.cssText = "padding:16px; align-items:center; justify-content:center; z-index:9999;";
        m.innerHTML = `<div style="background:var(--bg-surface, #ffffff); color:var(--text-main, #1c1d1b); width:min(92vw, 390px); border-radius:14px; border:1px solid var(--border, #d8ddd9); box-shadow:0 18px 48px rgba(0,0,0,0.28); overflow:hidden; display:flex; flex-direction:column;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:13px 16px; border-bottom:1px solid var(--border, #e5e7eb); background:var(--bg-surface, #ffffff);">
        <strong id="bgSecWarnTitle" style="font-size:15px; font-weight:700;">확인</strong>
        <button type="button" id="bgSecWarnCloseBtn" aria-label="닫기" style="border:none; background:transparent; color:var(--text-muted, #666); font-size:20px; line-height:1; padding:2px 6px; cursor:pointer;">×</button>
      </div>
      <div id="bgSecWarnMsg" style="padding:16px; font-size:13.5px; line-height:1.58; white-space:pre-line; word-break:break-word; color:var(--text-main, #1c1d1b); background:var(--bg-surface, #ffffff);"></div>
      <div style="display:flex; justify-content:flex-end; gap:8px; padding:12px 16px; border-top:1px solid var(--border, #e5e7eb); background:var(--surface-2, #f4f7f5);">
        <button type="button" id="bgSecWarnCancelBtn" style="font-size:13px; font-weight:600; padding:7px 14px; border-radius:8px; border:1px solid var(--border, #cbd5ce); background:var(--bg-surface, #ffffff); color:var(--text-main, #1c1d1b); cursor:pointer;">취소</button>
        <button type="button" id="bgSecWarnOkBtn" class="btn-danger" style="font-size:13px; font-weight:600; padding:7px 14px; border-radius:8px; border:none; background:#b34037; color:#ffffff; cursor:pointer;">확인</button>
      </div>
    </div>`;
        document.body.appendChild(m);
      }
      if (!m.dataset.bound) {
        m.dataset.bound = "1";
        m.querySelector("#bgSecWarnOkBtn")?.addEventListener("click", () => closeBgSecWarn(true));
        m.querySelector("#bgSecWarnCancelBtn")?.addEventListener("click", () => closeBgSecWarn(false));
        m.querySelector("#bgSecWarnCloseBtn")?.addEventListener("click", () => closeBgSecWarn(false));
      }
      return m;
    }
    function openBgSecWarn(title, msg, onResult) {
      const m = ensureBgSecWarnModal();
      const tEl = m.querySelector("#bgSecWarnTitle");
      const msgEl = m.querySelector("#bgSecWarnMsg");
      if (tEl) tEl.textContent = title;
      if (msgEl) msgEl.textContent = msg;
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
      if(!window.EpisodeDesk)return toast("화수 선택 화면을 불러오지 못했어요. 앱을 다시 열어 주세요.");
      const range=window.EpisodeDesk.read("bg");
      if(range.error)return toast(range.error);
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
      const force=document.getElementById("bgForceRetrans").checked;
      const noteState=globalThis.WorkNotes?.active(workUrl) ? "이 작품에 저장한 노트를 함께 전송합니다." : "";
      if (!confirm([window.__bgPrefetchedToc?.url===workUrl?window.__bgPrefetchedToc.workTitle:workUrl,range.label,noteState,force?"강제 재번역이 켜져 있어 기존 번역도 변경됩니다.":"기존 완료 회차는 유지합니다.","백그라운드 번역을 시작할까요?"].filter(Boolean).join("\n")))return;
      const settingsPayload = JSON.stringify({
        episodeNumbers:range.list,
        geminiRecoveryLimit: recoveryLimit("bg"),
        offlineFallback: useOffline("bg"),
        provider,
        openaiBaseUrl: tCfg.openaiBaseUrl || "https://api.openai.com/v1",
        systemPrompt: tCfg.systemPrompt || DEFAULT_PROMPT,
        transNote: (tCfg.transNote || "") + (globalThis.WorkNotes?.prompt(workUrl) || ""),
        replaceRules: tCfg.replaceRules || "",
        temperature: tCfg.temperature ?? 0.7,
        thinkingLevel: tCfg.thinkingLevel || "", 
        lockedWorkTitleKo: lockedTitleKo,
        workStructure: lockedStruct,
        forceRetranslate: Boolean(document.getElementById("bgForceRetrans")?.checked),
        packShortEps: Boolean(document.getElementById("bgPackShortEps")?.checked),
        parallelConcurrency: Math.max(1, Math.min(4, parseInt(document.getElementById("bgParallelConcurrency")?.value || "3", 10) || 3)),
        retryKeyRounds: Math.max(1, Math.min(5, parseInt(document.getElementById("bgRetryKeyRounds")?.value || "1", 10) || 1)),
        recoverHeld: provider === "gemini" && Boolean(document.getElementById("bgRecoverHeld")?.checked),
        retryLowerThinking: document.getElementById("bgRetryLowerThinking")?.checked !== false,
        retrySwitchModel: document.getElementById("bgRetrySwitchModel")?.checked !== false,
        idleTimeoutSec: Math.max(60, Math.min(900, parseInt(document.getElementById("bgIdleTimeoutSec")?.value || localStorage.getItem("kakuyomu_bg_idle_timeout_sec") || "300", 10) || 300)),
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
        const dispatchInputs = {
          work_url: workUrl,
          start_ep: String(range.s),
          end_ep: String(range.list ? range.s : range.e),
          model: bgCfg.model,
          chunk_chars: String(parseInt(tCfg.chunkChars, 10) || 3200),
          quote_style: bgCfg.quote,
          temperature: String(tCfg.temperature ?? 0.7),
          thinking_level: String(tCfg.thinkingLevel || ""),
          settings_json: settingsPayload,
          api_keys: directKeys
        };
        await bgGhFetch(`/actions/workflows/translate.yml/dispatches`, {
          method: "POST",
          body: JSON.stringify({ ref: bgCfg.branch, inputs: dispatchInputs })
        });
        try {
          const safeSettings = JSON.parse(settingsPayload);
          safeSettings.kakuyomuCookie = "";
          localStorage.setItem("kakuyomu_bg_last_dispatch_v1", JSON.stringify({
            inputs: { ...dispatchInputs, settings_json: JSON.stringify(safeSettings), api_keys: "" },
            savedAt: Date.now()
          }));
        } catch (e) {}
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
