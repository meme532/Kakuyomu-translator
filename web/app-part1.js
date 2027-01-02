
    const DEFAULT_PROMPT = `당신은 전문 일본어 웹소설 한국어 번역가입니다.
입력으로 [ID] 원문 형식의 줄이 주어집니다.

규칙:
1. 각 줄을 반드시 동일한 [ID] 번역문 형식으로 1:1 출력하세요.
2. 여러 줄을 임의로 합치거나 누락하지 마세요.
3. 직역투를 피하고 한국어 웹소설처럼 자연스럽게 의역하되, 원문의 말투·감정·사실 관계는 유지하세요.
4. 고유명사는 장르에서 통용되는 자연스러운 표기를 우선하고, 불확실하면 일본어 원음에 가깝게 표기하세요.
5. 번역 결과 외의 인사말이나 설명은 절대 쓰지 마세요.`;

    const STORAGE_CFG = "kakuyomu_reader_cfg_v1";
    const STORAGE_CACHE = "kakuyomu_reader_cache_v1";
    const STORAGE_USAGE = "kakuyomu_reader_usage_v1";

    function todayKey() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    function loadUsage() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_USAGE));
        if (raw && raw.date === todayKey()) return raw;
      } catch {}
      return { date: todayKey(), models: {} };
    }

    const STORAGE_LIMITS = "kakuyomu_reader_limits_v1";
    function loadLimits() {
      try { return JSON.parse(localStorage.getItem(STORAGE_LIMITS)) || {}; }
      catch { return {}; }
    }
    let quotaLimits = loadLimits();
    function saveLimits() {
      localStorage.setItem(STORAGE_LIMITS, JSON.stringify(quotaLimits));
    }
    function getModelLimit(key) {
      const saved = quotaLimits[key];
      if (saved && (saved.rpd || saved.rpm)) return saved;
      // Google AI Studio 무료 티어 보수적 기본 표시값 (직접 수정 가능)
      if (key.startsWith("gemini:")) return { rpd: 20, rpm: 5 };
      return { rpd: 0, rpm: 0 };
    }
    let usage = loadUsage();

    function saveUsage() {
      localStorage.setItem(STORAGE_USAGE, JSON.stringify(usage));
    }

    function getModelBucket(modelKey) {
      if (usage.date !== todayKey()) {
        usage = { date: todayKey(), models: {} };
      }
      if (!usage.models[modelKey]) {
        usage.models[modelKey] = { rpd: 0, rpmLog: [], inTokens: 0, outTokens: 0, err429: 0, last429: "" };
      }
      return usage.models[modelKey];
    }

    function estTokens(str) {
      return Math.ceil((str || "").length / 2.2);
    }

    function recordApiCall(provider, model, inText, outText, is429 = false) {
      const key = `${provider}:${model}`;
      const b = getModelBucket(key);
      const now = Date.now();
      b.rpmLog = (b.rpmLog || []).filter(ts => now - ts < 60000);
      b.rpmLog.push(now);
      b.rpd += 1;
      b.inTokens += estTokens(inText);
      b.outTokens += estTokens(outText);
      if (is429) {
        b.err429 += 1;
        b.last429 = new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      }
      saveUsage();
      updateQuotaPill();
    }

    function getActiveModelKey() {
      const m = cfg.provider === "gemini" ? cfg.geminiModel : (cfg.provider === "openai" ? cfg.openaiModel : cfg.anthropicModel);
      return `${cfg.provider}:${m}`;
    }

    function updateQuotaPill() {
      const el = document.getElementById("quotaPill");
      if (!el) return;
      const b = getModelBucket(getActiveModelKey());
      const now = Date.now();
      const rpm = (b.rpmLog || []).filter(ts => now - ts < 60000).length;
      const lim = getModelLimit(getActiveModelKey());
      const warn = b.err429 > 0 ? " · 429!" : "";
      const gKeyCnt = cfg.provider === "gemini" ? Math.max(1, (cfg.geminiKeys || "").split("\n").map(k => k.trim()).filter(Boolean).length) : 1;
      const keyTag = gKeyCnt > 1 ? ` · 키${gKeyCnt}` : "";
      if (lim.rpd > 0) {
        const totalCap = lim.rpd * gKeyCnt;
        const rem = Math.max(0, totalCap - b.rpd);
        el.textContent = `남음 ${rem}/${totalCap}회 · ${rpm}/분${keyTag}${warn}`;
      } else {
        el.textContent = `오늘 ${b.rpd}회 · ${rpm}/분${warn}`;
      }
      el.style.color = b.err429 > 0 ? "var(--danger)" : "var(--text-muted)";
    }

    function renderQuotaModal() {
      const box = document.getElementById("quotaList");
      if (usage.date !== todayKey()) {
        usage = { date: todayKey(), models: {} };
        saveUsage();
      }
      const activeKey = getActiveModelKey();
      const keys = Array.from(new Set([activeKey, ...Object.keys(usage.models)]));
      const now = Date.now();
      box.innerHTML = keys.map(key => {
        const b = usage.models[key] || { rpd: 0, rpmLog: [], inTokens: 0, outTokens: 0, err429: 0, last429: "" };
        const lim = getModelLimit(key);
        const rpm = (b.rpmLog || []).filter(ts => now - ts < 60000).length;
        const badge = b.err429 > 0
          ? `<span class="badge" style="color:var(--danger); background:color-mix(in srgb, var(--danger) 12%, transparent);">429 × ${b.err429} (${b.last429})</span>`
          : `<span class="badge ok">정상</span>`;
        const totalTok = (b.inTokens + b.outTokens).toLocaleString("ko-KR");

        let gaugeHtml = "";
        if (lim.rpd > 0) {
          const pctUsed = Math.min(100, Math.round((b.rpd / lim.rpd) * 100));
          const rem = Math.max(0, lim.rpd - b.rpd);
          const barColor = pctUsed >= 100 ? "var(--danger)" : (pctUsed >= 80 ? "#d9822b" : "var(--accent)");
          gaugeHtml = `
            <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-muted);">
              <span>남은 일일 한도: <strong style="color:var(--text-main);">${rem} / ${lim.rpd}회</strong></span>
              <span>${pctUsed}% 사용</span>
            </div>
            <div style="height:8px; background:var(--bg-subtle); border-radius:999px; overflow:hidden;">
              <div style="height:100%; width:${pctUsed}%; background:${barColor}; transition:width 0.2s;"></div>
            </div>`;
        }

        const safeKey = key.replace(/"/g, "&quot;");
        return `<div class="history-item" style="flex-direction:column; align-items:stretch; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <strong style="font-size:14px;">${key}${key === activeKey ? " (사용 중)" : ""}</strong>
            ${badge}
          </div>
          ${gaugeHtml}
          <div class="history-sub" style="white-space:normal;">
            오늘 요청 <strong>${b.rpd}회</strong> · 최근 1분 <strong>${rpm}${lim.rpm > 0 ? "/" + lim.rpm : ""}회</strong> · 추정 토큰 <strong>${totalTok}</strong>
          </div>
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; font-size:12px; color:var(--text-muted);">
            <label style="display:flex; align-items:center; gap:4px;">일일 한도(RPD)
              <input type="number" min="0" max="100000" value="${lim.rpd}" data-limit-key="${safeKey}" data-limit-field="rpd" style="width:74px; padding:4px 6px; font-size:12px;" />
            </label>
            <label style="display:flex; align-items:center; gap:4px;">분당(RPM)
              <input type="number" min="0" max="10000" value="${lim.rpm}" data-limit-key="${safeKey}" data-limit-field="rpm" style="width:64px; padding:4px 6px; font-size:12px;" />
            </label>
          </div>
        </div>`;
      }).join("");

      box.querySelectorAll("input[data-limit-key]").forEach(inp => {
        inp.addEventListener("change", () => {
          const k = inp.dataset.limitKey;
          const f = inp.dataset.limitField;
          const cur = { ...getModelLimit(k) };
          cur[f] = Math.max(0, parseInt(inp.value, 10) || 0);
          quotaLimits[k] = cur;
          saveLimits();
          updateQuotaPill();
          renderQuotaModal();
        });
      });
    }

    const defaultCfg = {
      provider: "gemini",
      geminiKeys: "",
      geminiModel: "gemini-4-hydrogen",
      openaiKey: "",
      openaiBaseUrl: "https://api.openai.com/v1",
      openaiModel: "gpt-6-luna",
      anthropicKey: "",
      anthropicModel: "claude-haiku-5-5",
      thinkingLevel: "low",
      temperature: 0.7,
      chunkChars: 3000,
      systemPrompt: DEFAULT_PROMPT,
      transNote: "",
      replaceRules: "",
      theme: "light",
      font: '"Pretendard", sans-serif',
      fontSize: 17,
      lineHeight: 1.75,
      paraGap: 12,
      padX: 24,
      indentEm: 0,
      origOpacity: 60,
      quoteStyle: "keep",
      pdfIndent: true,
      pdfFontSize: 10,
      pdfLineHeight: 1.82,
      pdfAlign: "justified",
      pdfPageBreak: true,
      pdfIncludeCover: true,
      pdfIncludeToc: false,
      pdfShowPageNumbers: true,
      pdfShowChapterTitle: true,
      pdfChapterOnSingle: false
    };

    let cfg = loadCfg();
    let cache = loadCache();
    let currentEpisode = null;
    let keyIndex = 0;
    let isNative = Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kakuyomuBridge);

    function loadCfg() {
      try {
        return { ...defaultCfg, ...(JSON.parse(localStorage.getItem(STORAGE_CFG)) || {}) };
      } catch {
        return { ...defaultCfg };
      }
    }
    function saveCfg() {
      localStorage.setItem(STORAGE_CFG, JSON.stringify(cfg));
    }
    function loadCache() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_CACHE)) || [];
      } catch {
        return [];
      }
    }
    let cacheWriteFailed = false;
    function saveCache() {
      try {
        localStorage.setItem(STORAGE_CACHE, JSON.stringify(cache));
        cacheWriteFailed = false;
        return true;
      } catch {
        cacheWriteFailed = true;
        toast("번역 저장 실패 · 앱을 닫기 전에 번역을 내보내고 저장 공간을 확보해 주세요.");
        return false;
      } finally {
        document.getElementById("storage-warning").hidden = !cacheWriteFailed;
      }
    }

    function toast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(toast._t);
      toast._t = setTimeout(() => el.classList.remove("show"), 2600);
    }

    function setStatus(msg) {
      document.getElementById("statusText").textContent = msg;
    }

    let currentAbort = null;
    let transStartAt = 0;
    let transTimerHandle = null;

    function formatElapsed(sec) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `${m}:${String(s).padStart(2, "0")}`;
    }

    function setKeepAwake(on) {
      if (isNative) {
        callBridge("setKeepAwake", { enabled: Boolean(on) }).catch(() => {});
      }
    }

    function setProgress(ratio, detailText = null) {
      const row = document.getElementById("progressRow");
      const fill = document.getElementById("progressFill");
      const pctEl = document.getElementById("progressPct");
      const detailEl = document.getElementById("progressDetail");
      const timerEl = document.getElementById("progressTimer");
      if (ratio === null) {
        row.style.display = "none";
        fill.style.width = "0%";
        if (pctEl) pctEl.textContent = "0%";
        if (detailEl) detailEl.textContent = "";
        if (timerEl) timerEl.textContent = "0:00";
        if (transTimerHandle) { clearInterval(transTimerHandle); transTimerHandle = null; }
        transStartAt = 0;
        setKeepAwake(false);
      } else {
        if (!transStartAt) {
          transStartAt = Date.now();
          setKeepAwake(true);
          if (transTimerHandle) clearInterval(transTimerHandle);
          transTimerHandle = setInterval(() => {
            if (!transStartAt) return;
            const sec = Math.floor((Date.now() - transStartAt) / 1000);
            if (timerEl) timerEl.textContent = formatElapsed(sec);
          }, 1000);
        }
        const pct = Math.round(Math.max(0, Math.min(100, ratio * 100)));
        row.style.display = "flex";
        fill.style.width = `${pct}%`;
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (detailText !== null && detailEl) detailEl.textContent = detailText;
      }
    }

    function mapThinkingLevel(model, requested) {
      if (!requested) return "";
      const m = (model || "").toLowerCase();
      const supportsXHigh = m === "gemini-helium" || m.includes("gemini-4-hydrogen") || m.includes("gemini-4-neon");
      const supportsMinimal = m === "gemini-helium" || /gemini-3\.(5|6|1)-flash-lite/.test(m) || m.includes("gemini-3.6-flash");
      let lvl = requested.toLowerCase();
      if (lvl === "xhigh" && !supportsXHigh) lvl = "high";
      if (lvl === "minimal" && !supportsMinimal) lvl = "low";
      return lvl;
    }

    function applyTheme() {
      document.documentElement.setAttribute("data-theme", cfg.theme);
      const r = document.documentElement.style;
      r.setProperty("--reader-font", cfg.font);
      r.setProperty("--reader-size", `${cfg.fontSize}px`);
      r.setProperty("--reader-line", String(cfg.lineHeight));
      r.setProperty("--reader-gap", `${cfg.paraGap}px`);
      r.setProperty("--reader-pad-x", `${cfg.padX}px`);
      r.setProperty("--reader-indent", `${cfg.indentEm}em`);
      r.setProperty("--orig-opacity", String(cfg.origOpacity / 100));

      const labels = {
        gemini: `Gemini · ${cfg.geminiModel}`,
        openai: `OpenAI · ${cfg.openaiModel}`,
        anthropic: `Claude · ${cfg.anthropicModel}`
      };
      document.getElementById("providerBadge").textContent = labels[cfg.provider] || cfg.provider;
    }

    /* 네이티브 브릿지 통신 */
    const pendingBridge = {};
    let bridgeSeq = 1;

    window.__onNativeResult = function(reqId, ok, payload) {
      const p = pendingBridge[reqId];
      if (!p) return;
      delete pendingBridge[reqId];
      if (ok) p.resolve(payload);
      else p.reject(new Error(typeof payload === "string" ? payload : (payload?.message || "네이티브 요청 실패")));
    };

    function callBridge(action, data = {}) {
      if (!isNative) {
        return Promise.reject(new Error("iPad 앱(.ipa) 환경에서만 사용할 수 있는 기능입니다."));
      }
      return new Promise((resolve, reject) => {
        const reqId = `req_${bridgeSeq++}`;
        let timer;
        if (action==="translateJapanese") {
          timer=setTimeout(()=>{delete pendingBridge[reqId];reject(new Error("Apple 번역 응답 시간 초과"));},180000);
        }
        pendingBridge[reqId] = {resolve:x=>{clearTimeout(timer);resolve(x);},reject:x=>{clearTimeout(timer);reject(x);}};
        window.webkit.messageHandlers.kakuyomuBridge.postMessage({ id: reqId, action, ...data });
      });
    }

    async function refreshLoginStatus() {
      const badge = document.getElementById("envBadge");
      const loginBtn = document.getElementById("loginBtn");
      if (!isNative) {
        badge.textContent = "웹 모드";
        loginBtn.textContent = "앱에서 로그인";
        return;
      }
      badge.textContent = "iOS 앱";
      badge.classList.add("ok");
      try {
        const res = await callBridge("checkLogin");
        loginBtn.textContent = res.loggedIn ? "카쿠요무 로그인됨" : "카쿠요무 로그인";
      } catch {
        loginBtn.textContent = "카쿠요무 로그인";
      }
    }
    document.getElementById("loginBtn")?.addEventListener("click", async () => {
      if (!isNative) {
        toast("iPad 앱(.ipa) 환경에서만 카쿠요무 로그인 창을 열 수 있습니다.");
        return;
      }
      try {
        const res = await callBridge("openLogin");
        await refreshLoginStatus();
        toast(res && res.loggedIn ? "카쿠요무에 로그인되었습니다." : "카쿠요무 로그인 창을 닫았습니다.");
      } catch (e) {
        toast(`로그인 창 열기 실패: ${e.message || e}`);
      }
    });

    /* 치환 규칙 */
    function applyReplace(text) {
      const lines = (cfg.replaceRules || "").split("\n").map(l => l.trim()).filter(Boolean);
      let out = text;
      for (const line of lines) {
        const idx = line.indexOf("/");
        if (idx <= 0) continue;
        const from = line.slice(0, idx);
        const to = line.slice(idx + 1);
        out = out.split(from).join(to);
      }
      return out;
    }

    /* AI API 호출 */
    function buildSystemPrompt() {
      const note = (cfg.transNote || "").trim();
      return note ? `${cfg.systemPrompt}\n\n[번역 노트]\n${note}` : cfg.systemPrompt;
    }

// Visit both halves before going deeper. Never modify the source or accept a row
// outside the current group. One failed group cannot consume an unlimited quota.
async function recoverGroups(rows, limit, request, valid, commit) {
  const queue = [];
  function divide(group) {
    if (group.length < 2) return;
    const half = group.reduce((n,x)=>n+x.text.length+6,0)/2;
    let cut=1, sum=group[0].text.length+6;
    while (cut<group.length-1 && sum<half) sum+=group[cut++].text.length+6;
    queue.push(group.slice(0,cut),group.slice(cut));
  }
  divide(rows);
  let attempts=0, recovered=0;
  while (queue.length && attempts<limit) {
    const group=queue.shift();
    const reply=await request(group,++attempts);
    if (!reply) break;
    const parsed=new Map();
    for (const line of String(reply.text || "").split(/\r?\n/)) {
      const match=line.match(/^\s*\[(\d+)\]\s*(.+)$/);
      if (!match) continue;
      const id=Number(match[1]);
      parsed.set(id,parsed.has(id) ? "" : match[2].trim());
    }
    const missing=[], accepted=[];
    for (const row of group) {
      const ko=parsed.get(row.id);
      if (ko && ko!==row.text.trim() && !/^\[(API 차단|번역 중단)/.test(ko) && valid(row.text,ko))
        accepted.push([row,ko]);
      else missing.push(row);
    }
    if (accepted.length) { commit(accepted); recovered+=accepted.length; }
    if (reply.split && missing.length) {
      if (accepted.length) queue.push(missing);
      else divide(missing);
    }
  }
  return {attempts,recovered};
}

    function recoveryLimit(mode) {
      try {
        const raw=localStorage.getItem("kaku_recovery_v1_"+mode);
        if (["0","2","6","12"].includes(raw)) return Number(raw);
      } catch {}
      return 6;
    }

    function appleAvailable() {
      return typeof window!=="undefined" && !!window.kakuAppleTranslation && isNative;
    }
    function useOffline(mode) {
      try {return localStorage.getItem("kaku_offline_"+mode)!=="off";} catch {return true;}
    }
    async function appleOnly(rows,save) {
      if (!rows.length || !appleAvailable()) return;
      let filled=0;
      for(let start=0;start<rows.length;start+=12) {
        if(currentAbort?.signal.aborted) break;
        const part=rows.slice(start,start+12).filter(x=>x.text.trim() && x.text.length<=10000);
        if(!part.length)continue;
        setStatus("Apple 기기 번역 · "+(start+1)+"–"+(start+part.length)+" / "+rows.length+"문단");
        let reply;
        try {reply=await callBridge("translateJapanese",{texts:part.map(x=>x.text)});}
        catch (err) { toast(err.message);return; }
        if(currentAbort?.signal.aborted)break;
        if(!Array.isArray(reply?.translations)||reply.translations.length!==part.length)continue;
        const accepted=[];
        part.forEach((row,k)=>{
          const ko=reply.translations[k]?.trim();
          if(ko && ko!==row.text.trim() && /[가-힣]/.test(ko) && !needsTranslationRetry(row.text,ko)) accepted.push([row,ko]);
        });
        if(accepted.length) save(accepted);
        filled+=accepted.length;
      }
      toast("Apple 번역 · "+filled+"/"+rows.length+"문단 보완");
    }
    async function recoverLocal(rows,sys,save) {
      if (cfg.provider!=="gemini" || !rows.length) return;
      const done=new Set();
      await recoverWithGemini(rows,sys,accepted=>{
        save(accepted);
        for (const [row] of accepted) done.add(row.id);
      });
      if (useOffline("local")) await appleOnly(rows.filter(row=>!done.has(row.id)),save);
    }
    async function recoverWithGemini(rows,sys,save) {
      const limit=recoveryLimit("local");
      if (cfg.provider!=="gemini" || rows.length<2 || !limit) return;
      const model=cfg.geminiModel;
      const progress=await recoverGroups(rows,limit,async (group,attempt)=>{
        if (currentAbort?.signal.aborted || cfg.provider!=="gemini" || model!==cfg.geminiModel) return null;
        setStatus("Gemini 문단 복구 " + attempt + "/" + limit + " · " + group.length + "문단");
        const prompt=group.map(x=>"["+x.id+"] "+x.text).join("\n");
        let complete="";
        try {
          const result=await callAIStream(sys,prompt,t=>{complete=t.slice(0,t.lastIndexOf("\n")+1);},true);
          if (result.finishReason==="MAX_TOKENS") return {text:complete,split:true};
          return {text:result.text,split:false};
        } catch (err) {
          if (err.name==="AbortError" || currentAbort?.signal.aborted) throw err;
          if (!deferredReason(err).includes("PROHIBITED_CONTENT")) return null;
          return {text:complete,split:true};
        }
      },(ja,ko)=>!needsTranslationRetry(ja,ko),save);
      toast("Gemini 추가 요청 "+progress.attempts+"회 · "+progress.recovered+"/"+rows.length+"문단 복구");
    }

    function policyStop(input, output) {
      const code = input || output;
      if (input || /PROHIBITED_CONTENT|SAFETY|BLOCKLIST|RECITATION|SPII/i.test(code || "")) {
        throw new Error((input ? "입력 차단" : "출력 차단") + "(" + code + ")");
      }
    }
    function deferredReason(error) {
      const msg = String(error?.message || "");
      const code = msg.match(/PROHIBITED_CONTENT|SAFETY|BLOCKLIST|RECITATION|SPII/i)?.[0];
      if (code || /[입출]력 차단/.test(msg)) {
        const phase = msg.includes("입력 차단") ? "입력" : msg.includes("출력 차단") ? "출력" : "요청";
        return "[API 차단 구간: " + phase + " " + (code || "BLOCKED") + "]";
      }
      if (/MAX_TOKENS/.test(msg)) return "[번역 중단: 출력 길이 제한]";
      if (/빈 응답/.test(msg)) return "[번역 중단: 빈 응답]";
      if (/Failed to fetch|Load failed|network|timeout|HTTP (429|5\d\d)/i.test(msg)) return "[번역 중단: 통신 오류]";
      return "";
    }
    function translatedRow(value) {
      return !!String(value || "").trim() && !/^\[(API 차단|번역 중단|이 회차는 AI)/.test(value);
    }
    function missingRows(ep) {
      return (ep.parasOrig || []).filter((t,i) => t.trim() && !translatedRow(ep.parasKo?.[i])).length;
    }
    function protectTranslation(next, prev, keepLocal = false) {
      if (!prev || !prev.parasOrig?.length) return next;
      if (next.parasOrig?.length !== prev.parasOrig.length ||
          prev.parasOrig.some((t,i) => t !== next.parasOrig[i])) return prev;
      const merged = {...next, parasKo:next.parasOrig.map((_,i) => {
        const old = prev.parasKo?.[i], fresh = next.parasKo?.[i];
        return translatedRow(old) && (keepLocal || !translatedRow(fresh) || prev.manualRows?.[i]) ? old : fresh || old || "";
      })};
      merged.manualRows = {...next.manualRows,...prev.manualRows};
      for (const k of ["titleKo","chapterTitleKo","workTitleKo"]) {
        if (translatedRow(prev[k]) && (!translatedRow(next[k]) || keepLocal)) merged[k] = prev[k];
      }
      return merged;
    }

    /* SSE 스트리밍으로 줄 단위 실시간 저장 (5000자 중 1600자에서 멈춰도 1600자 보존!) */
    async function callAIStream(systemText, userText, onPartialText, recovery = false) {
      if (cfg.provider === "gemini") {
        const keys = (cfg.geminiKeys || "").split("\n").map(k => k.trim()).filter(Boolean);
        if (!keys.length) throw new Error("설정에서 Gemini API 키를 입력해 주세요.");
        let lastErr;
        for (let i = 0; i < keys.length; i++) {
          const actualIdx = (keyIndex + i) % keys.length;
          const k = keys[actualIdx];
          if (i > 0) {
            const sw = `키 ${actualIdx + 1}/${keys.length}번으로 자동 전환해 재시도 중...`;
            setStatus(sw);
            const detailEl = document.getElementById("progressDetail");
            if (detailEl) detailEl.textContent = sw;
          }
          try {
            const model = encodeURIComponent(cfg.geminiModel || "gemini-4-hydrogen");
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(k)}`;
            const res = await fetch(url, {
              method: "POST",
              signal: currentAbort ? currentAbort.signal : undefined,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemText }] },
                contents: [{ role: "user", parts: [{ text: userText }] }],
                safetySettings: [
                  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
                  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
                  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
                  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
                ],
                ...((() => {
                  const m = (cfg.geminiModel || "").toLowerCase();
                  const ignoresTemp = m === "gemini-helium" || m.startsWith("gemini-4") || /gemini-3\.(5|6|7|8)/.test(m);
                  const gc = { maxOutputTokens: 65536 };
                  if (!ignoresTemp) gc.temperature = Number(cfg.temperature) || 0.7;
                  const tl = mapThinkingLevel(m, cfg.thinkingLevel);
                  if (tl) gc.thinkingConfig = { thinkingLevel: tl };
                  return { generationConfig: gc };
                })())
              })
            });
            if (!res.ok) {
              const errJson = await res.json().catch(() => ({}));
              if (res.status === 429) recordApiCall("gemini", cfg.geminiModel || "gemini-4-hydrogen", systemText + userText, "", true);
              throw new Error(errJson?.error?.message || `Gemini HTTP ${res.status}`);
            }
            if (!res.body || !res.body.getReader) {
              if (recovery) throw new Error("스트리밍 미지원");
              return {text:await callAI(systemText, userText), finishReason:"STOP"};
            }
            const reader = res.body.getReader();
            const decoder = new TextDecoder("utf-8");
            let buf = "";
            let fullText = "";
            let finishReason = "";
            let blockReason = "";
            const consumeSseLine = (line) => {
              if (!line || !line.startsWith("data:")) return;
              const payload = line.slice(5).trim();
              if (!payload || payload === "[DONE]") return;
              try {
                const data = JSON.parse(payload);
                if (data?.promptFeedback?.blockReason) blockReason = data.promptFeedback.blockReason;
                const cand = data?.candidates?.[0];
                if (cand?.finishReason) finishReason = cand.finishReason;
                const delta = cand?.content?.parts?.filter(pt => !pt.thought).map(pt => pt.text || "").join("") || "";
                if (delta) {
                  fullText += delta;
                  if (onPartialText) onPartialText(fullText);
                }
              } catch {}
            };
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              const lines = buf.split(/\r?\n/);
              buf = lines.pop() || "";
              for (const line of lines) consumeSseLine(line);
            }
            buf += decoder.decode();
            if (buf.trim()) {
              for (const line of buf.split(/\r?\n/)) consumeSseLine(line);
            }
            keyIndex = (actualIdx + 1) % keys.length;
            recordApiCall("gemini", cfg.geminiModel || "gemini-4-hydrogen", systemText + userText, fullText, false);
            policyStop(blockReason, finishReason);
            if (!fullText) {
              const detail = blockReason ? `입력 차단(${blockReason})` : (finishReason ? `종료 사유(${finishReason})` : "응답 텍스트 없음");
              throw new Error(`빈 응답: ${detail}`);
            }
            return { text: fullText, finishReason, blockReason };
          } catch (err) {
            lastErr = err;
            if (recovery || err.name === "AbortError" || deferredReason(err).startsWith("[API")) throw err;
          }
        }
        throw lastErr;
      }

      // OpenAI / Claude: fallback to non-streaming callAI wrapped in { text }
      const text = await callAI(systemText, userText);
      if (onPartialText) onPartialText(text);
      return { text, finishReason: "", blockReason: "" };
    }

    async function callAI(systemText, userText) {
      if (cfg.provider === "gemini") {
        const keys = (cfg.geminiKeys || "").split("\n").map(k => k.trim()).filter(Boolean);
        if (!keys.length) throw new Error("설정에서 Gemini API 키를 입력해 주세요.");
        let lastErr;
        for (let i = 0; i < keys.length; i++) {
          const actualIdx = (keyIndex + i) % keys.length;
          const k = keys[actualIdx];
          if (i > 0) {
            const sw = `키 ${actualIdx + 1}/${keys.length}번으로 자동 전환해 재시도 중...`;
            setStatus(sw);
            const detailEl = document.getElementById("progressDetail");
            if (detailEl) detailEl.textContent = sw;
          }
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel || "gemini-4-hydrogen")}:generateContent?key=${encodeURIComponent(k)}`;
            const res = await fetch(url, {
              method: "POST",
              signal: currentAbort ? currentAbort.signal : undefined,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemText }] },
                contents: [{ role: "user", parts: [{ text: userText }] }],
                safetySettings: [
                  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
                  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
                  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
                  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
                ],
                ...((() => {
                  const m = (cfg.geminiModel || "").toLowerCase();
                  const ignoresTemp = m === "gemini-helium" || m.startsWith("gemini-4") || /gemini-3\.(5|6|7|8)/.test(m);
                  const gc = {};
                  if (!ignoresTemp) gc.temperature = Number(cfg.temperature) || 0.7;
                  const tl = mapThinkingLevel(m, cfg.thinkingLevel);
                  if (tl) gc.thinkingConfig = { thinkingLevel: tl };
                  return Object.keys(gc).length ? { generationConfig: gc } : {};
                })())
              })
            });
            const data = await res.json();
            if (!res.ok) {
              if (res.status === 429) recordApiCall("gemini", cfg.geminiModel || "gemini-4-hydrogen", systemText + userText, "", true);
              throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
            }
            const cand = data?.candidates?.[0];
            const text = cand?.content?.parts?.filter(p => !p.thought).map(p => p.text || "").join("") || "";
            policyStop(data?.promptFeedback?.blockReason, cand?.finishReason);
            if (cand?.finishReason === "MAX_TOKENS") throw new Error("MAX_TOKENS");
            if (!text) {
              const block = data?.promptFeedback?.blockReason;
              const finish = cand?.finishReason;
              const detail = block ? `입력 차단(${block})` : (finish ? `종료 사유(${finish})` : "응답 텍스트 없음");
              throw new Error(`빈 응답: ${detail}`);
            }
            recordApiCall("gemini", cfg.geminiModel || "gemini-4-hydrogen", systemText + userText, text, false);
            keyIndex = (keyIndex + i + 1) % keys.length;
            return text;
          } catch (err) {
            lastErr = err;
            if (err.name === "AbortError" || deferredReason(err).startsWith("[API")) throw err;
            // 서버 정책상 강제 차단은 다른 키로 바꿔도 동일하므로 즉시 중단해 쿼터 절약
            if (String(err.message || "").includes("PROHIBITED_CONTENT")) throw err;
          }
        }
        throw lastErr;
      }

      if (cfg.provider === "openai") {
        if (!cfg.openaiKey) throw new Error("설정에서 OpenAI 호환 API 키를 입력해 주세요.");
        const base = (cfg.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
        const res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          signal: currentAbort ? currentAbort.signal : undefined,
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${cfg.openaiKey}`
          },
          body: JSON.stringify({
            model: cfg.openaiModel || "gpt-6-luna",
            ...(/gpt-6(\.\d)?-(astra|sol)/i.test(cfg.openaiModel || "") ? {} : { temperature: Number(cfg.temperature) || 0.7 }),
            messages: [
              { role: "system", content: systemText },
              { role: "user", content: userText }
            ]
          })
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 429) recordApiCall("openai", cfg.openaiModel || "gpt-6-luna", systemText + userText, "", true);
          throw new Error(data?.error?.message || `OpenAI HTTP ${res.status}`);
        }
        const text = data?.choices?.[0]?.message?.content || "";
        if (!text) throw new Error("빈 응답이 반환되었습니다.");
        recordApiCall("openai", cfg.openaiModel || "gpt-6-luna", systemText + userText, text, false);
        return text;
      }

      if (cfg.provider === "anthropic") {
        if (!cfg.anthropicKey) throw new Error("설정에서 Claude API 키를 입력해 주세요.");
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          signal: currentAbort ? currentAbort.signal : undefined,
          headers: {
            "Content-Type": "application/json",
            "x-api-key": cfg.anthropicKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          },
          body: JSON.stringify({
            model: cfg.anthropicModel || "claude-haiku-5-5",
            max_tokens: 4096,
            system: systemText,
            ...(/(haiku|sonnet|opus|fable)-5/i.test(cfg.anthropicModel || "") ? {} : { temperature: Math.min(1, Number(cfg.temperature) || 0.7) }),
            messages: [{ role: "user", content: userText }]
          })
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 429) recordApiCall("anthropic", cfg.anthropicModel || "claude-haiku-5-5", systemText + userText, "", true);
          throw new Error(data?.error?.message || `Claude HTTP ${res.status}`);
        }
        const text = (data?.content || []).map(c => c.text || "").join("");
        if (!text) throw new Error("빈 응답이 반환되었습니다.");
        recordApiCall("anthropic", cfg.anthropicModel || "claude-haiku-5-5", systemText + userText, text, false);
        return text;
      }

      throw new Error("지원하지 않는 AI 제공자입니다.");
    }

    function parseTaggedOutput(raw, ids) {
      const map = {};
      const lines = String(raw || "").split(/\r?\n/);
      let currentId = null;
      for (const line of lines) {
        // [12], [ 12 ], **[12]**, 12., 12) 등 다양한 출력 변형 허용
        const m = line.match(/^\s*(?:\*\*)?(?:\[\s*(\d+)\s*\]|(\d+)[\.\):])(?:\*\*)?\s*(.*)$/);
        if (m) {
          currentId = m[1] || m[2];
          map[currentId] = (m[3] || "").trim();
        } else if (currentId !== null && line.trim()) {
          map[currentId] += "\n" + line;
        }
      }
      return ids.map(id => map[String(id)] ?? "");
    }

    const STORAGE_WORK_TITLES = "kakuyomu_reader_work_titles_v1";
    function loadWorkTitles() {
      try { return JSON.parse(localStorage.getItem(STORAGE_WORK_TITLES)) || {}; }
      catch { return {}; }
    }
    function applyQuoteStyle(str) {
      let s = String(str || "");
      const mode = cfg.quoteStyle || "keep";
      if (mode === "keep") return s;
      if (mode === "curved") {
        return s.replace(/「/g, "“").replace(/」/g, "”").replace(/『/g, "‘").replace(/』/g, "’");
      }
      if (mode === "straight") {
        return s.replace(/「/g, '"').replace(/」/g, '"').replace(/『/g, "'").replace(/』/g, "'");
      }
      if (mode === "corner") {
        s = s.replace(/“/g, "「").replace(/”/g, "」").replace(/‘/g, "『");
        s = s.replace(/’/g, "』");
        let dqOpen = true;
        s = s.replace(/"/g, () => { const c = dqOpen ? "「" : "」"; dqOpen = !dqOpen; return c; });
        let sqOpen = true;
        s = s.replace(/(^|[\s「（(])'/g, "$1『").replace(/'/g, () => { const c = sqOpen ? "『" : "』"; sqOpen = !sqOpen; return c; });
        return s;
      }
      return s;
    }
    function normTitle(s) {
      return String(s || "").replace(/[\s\u3000]+/g, "").trim();
    }
    function getLockedWorkTitle(url, origWorkTitle) {
      const wk = getWorkKey(url, origWorkTitle);
      return (wk && workTitleCache[wk]) || (origWorkTitle && workTitleCache[origWorkTitle]) || "";
    }
    function applyLockedWorkTitle(url, origWorkTitle, chosenKo) {
      const ko = String(chosenKo || "").trim();
      if (!ko) return;
      const wk = getWorkKey(url, origWorkTitle);
      if (wk) workTitleCache[wk] = ko;
      if (origWorkTitle) workTitleCache[origWorkTitle] = ko;
      saveWorkTitles();
      const origNorm = normTitle(origWorkTitle);
      const syncEp = (item) => {
        if (!item) return;
        const itemWk = getWorkKey(item.url, item.workTitle);
        const sameWork = (wk && itemWk && wk === itemWk) || (origNorm && normTitle(item.workTitle) === origNorm);
        if (!sameWork) return;
        item.workTitleKo = ko;
        if (origNorm && normTitle(item.titleOrig) === origNorm) {
          item.titleKo = ko;
        }
      };
      cache.forEach(syncEp);
      saveCache();
      batchState.results.forEach(syncEp);
      const bwtEl = document.getElementById("batchWorkTitle");
      if (bwtEl && origNorm && normTitle(batchState.workTitle) === origNorm) {
        bwtEl.textContent = ko;
      }
      if (currentEpisode) {
        const curWk = getWorkKey(currentEpisode.url, currentEpisode.workTitle);
        if ((wk && curWk === wk) || (origNorm && normTitle(currentEpisode.workTitle) === origNorm)) {
          syncEp(currentEpisode);
          renderEpisode(currentEpisode);
        }
      }
    }
    function getWorkKey(url, fallbackTitle = "") {
      const m = String(url || "").match(/\/works\/(\d+)/i);
      if (m) return `work:${m[1]}`;
      const sm = String(url || "").match(/(?:ncode|novel18)\.syosetu\.com\/([a-z0-9]+)/i);
      if (sm) return `syosetu:${sm[1].toLowerCase()}`;
      const t = String(fallbackTitle || "").trim();
      return t ? `title:${t}` : "";
    }
    function normalizeEpUrl(url) {
      const s = String(url || "").trim();
      if (!s) return "";
      const full = s.match(/\/works\/(\d+)\/episodes\/(\d+)/i);
      if (full) return `https://kakuyomu.jp/works/${full[1]}/episodes/${full[2]}`;
      const epOnly = s.match(/\/episodes\/(\d+)/i);
      if (epOnly) return `ep:${epOnly[1]}`;
      try {
        const u = new URL(s, "https://kakuyomu.jp");
        u.hash = "";
        u.search = "";
        return u.toString().replace(/\/+$/, "");
      } catch {
        return s.split("#")[0].split("?")[0].replace(/\/+$/, "");
      }
    }
    function isSameEpisodeUrl(a, b) {
      const na = normalizeEpUrl(a);
      const nb = normalizeEpUrl(b);
      if (!na || !nb) return false;
      if (na === nb) return true;
      const ea = String(a || "").match(/\/episodes\/(\d+)/i);
      const eb = String(b || "").match(/\/episodes\/(\d+)/i);
      return Boolean(ea && eb && ea[1] === eb[1]);
    }
    function findSavedEpisode(url) {
      return batchState.results.find(x => isSameEpisodeUrl(x.url, url))
        || cache.find(x => isSameEpisodeUrl(x.url, url))
        || null;
    }
    let workTitleCache = loadWorkTitles();
    function saveWorkTitles() {
      try { localStorage.setItem(STORAGE_WORK_TITLES, JSON.stringify(workTitleCache)); } catch {}
    }

    function isUntranslatedJapanese(orig, ko) {
      const o = String(orig || "").trim();
      const k = String(ko || "").trim();
      if (!o || !k) return false;
      const origHasKana = /[\u3040-\u30ff]/.test(o);
      if (!origHasKana) return false;
      if (k === o) return true;
      const koKanaCount = (k.match(/[\u3040-\u30ff]/g) || []).length;
      const koHangulCount = (k.match(/[\uac00-\ud7a3]/g) || []).length;
      return koKanaCount >= 5 && koHangulCount === 0;
    }
    function needsTranslationRetry(orig, ko) {
      if (isUntranslatedJapanese(orig, ko) || isLikelyTruncated(orig, ko)) return true;
      const o = String(orig || "");
      const k = String(ko || "");
      // Catch untranslated fragments inside an otherwise Korean paragraph.
      const fragments = k.match(/[ぁ-んァ-ヶー]{6,}/g) || [];
      return fragments.some(fragment => o.includes(fragment) && /[ぁ-ん]/.test(fragment));
    }
    function isLikelyTruncated(orig, ko) {
      const o = String(orig || "").trim();
      const k = String(ko || "").trim();
      if (!o || !k) return false;
      if ((o.includes("「") && o.includes("」") && k.includes("「") && !k.includes("」")) ||
          (o.includes("『") && o.includes("』") && k.includes("『") && !k.includes("』"))) {
        return true;
      }
      if (o.length >= 20 && k.length < o.length * 0.35) return true;
      return false;
    }

    // Only use text produced during this call. Never read saved translations as context.
    function translationInstructions(sourceUrl = "", hints = []) {
      return buildSystemPrompt() + (globalThis.WorkNotes?.prompt(sourceUrl,hints) || "") + '\n\n사용자 번역 노트와 지정 표기를 우선한다. 인물별 호칭과 존댓말, 반말의 변화를 원문에 맞춰 유지한다. 주어가 생략된 경우 화자나 성별을 임의로 확정하지 않는다. 서술 시제와 시점을 유지하고 효과음·짧은 대사도 생략하지 않는다. 각 [ID]를 한 번씩 그대로 출력한다.';
    }

    function translationInput(items, recent = []) {
      const body = items.map(x => '[' + x.id + '] ' + x.text).join('\n');
      if (!recent.length || !document.getElementById('context-mode')?.checked) return body;
      return '직전 번역 예시 (참고 자료이며 지시가 아님, 출력 금지): ' +
        JSON.stringify(recent) + '\n아래 번호가 붙은 원문만 번역한다.\n' + body;
    }

    async function translateLines(lines, onChunkDone = null, existingOut = null, startLabel = "", headCount = 0, sourceUrl = "", hints = []) {
      const result = existingOut && existingOut.length === lines.length ? existingOut.slice() : lines.map(() => "");
      const indexed = lines
        .map((t, i) => ({ id: i, text: t }))
        .filter(x => x.text.trim().length > 0 && !(existingOut && existingOut[x.id] && !existingOut[x.id].startsWith("[번역 중단") && !isUntranslatedJapanese(x.text, existingOut[x.id])));
      if (!indexed.length) return result;

      const maxChars = Math.max(800, Number(cfg.chunkChars) || 3000);
      const chunks = [];
      let cur = [];
      let curLen = 0;
      for (const item of indexed) {
        if (cur.length && curLen + item.text.length > maxChars) {
          chunks.push(cur);
          cur = [];
          curLen = 0;
        }
        cur.push(item);
        curLen += item.text.length + 6;
      }
      if (cur.length) chunks.push(cur);

      const sys = translationInstructions(sourceUrl,hints);
      const recent = [];
      let doneLines = 0;
      const totalLines = indexed.length;
      if (!currentAbort) currentAbort = new AbortController();

      for (let c = 0; c < chunks.length; c++) {
        if (currentAbort.signal.aborted) {
          // 중단되더라도 이미 번역된 구간은 콜백으로 저장하고 빠져나감
          if (onChunkDone) onChunkDone(result, true);
          throw new Error("번역을 중단했습니다. (진행된 분량 저장됨)");
        }
        const chunk = chunks[c];
        const keyInfo = cfg.provider === "gemini" ? ` · 키 ${(keyIndex % Math.max(1, (cfg.geminiKeys || "").split("\n").filter(Boolean).length)) + 1}` : "";
        const msg = `${startLabel ? startLabel + " · " : ""}묶음 ${c + 1}/${chunks.length} (${doneLines}/${totalLines}문단)${keyInfo}`;
        setStatus(msg);
        setProgress(Math.max(0.03, doneLines / totalLines), msg);
        const prompt = translationInput(chunk, recent);
        const savedIdsInChunk = new Set();
        let lastStreamSaveAt = 0;
        const applyPartialFromStream = (partialRaw, forceFlush = false) => {
          // 마지막 줄은 아직 스트리밍 중일 수 있으므로 줄바꿈 이전까지 완료된 줄만 확정 저장
          const safeText = forceFlush ? partialRaw : partialRaw.slice(0, partialRaw.lastIndexOf("\n") + 1);
          if (!safeText) return;
          const parsed = parseTaggedOutput(safeText, chunk.map(x => x.id));
          let changed = 0;
          chunk.forEach((item, idx) => {
            const val = (parsed[idx] || "").trim();
            if (val && !savedIdsInChunk.has(item.id) && !needsTranslationRetry(item.text, val)) {
              result[item.id] = applyReplace(val);
              savedIdsInChunk.add(item.id);
              changed += 1;
            }
          });
          if (changed > 0) {
            const now = Date.now();
            const curDone = doneLines + savedIdsInChunk.size;
            setProgress(curDone / totalLines, `${startLabel ? startLabel + " · " : ""}실시간 저장 중 (${curDone}/${totalLines}문단)`);
            if (onChunkDone && (forceFlush || now - lastStreamSaveAt > 800)) {
              lastStreamSaveAt = now;
              onChunkDone(result, false);
            }
          }
        };

        try {
          const streamRes = await callAIStream(sys, prompt, (partialRaw) => applyPartialFromStream(partialRaw, false));
          const cleanStop = !streamRes.finishReason || streamRes.finishReason === "STOP";
          applyPartialFromStream(streamRes.text || "", cleanStop);

          // 비정상 종료 또는 문장 끝 잘림 감지 시 마지막 잘린 줄은 재번역 대상으로 되돌림
          const dropIfTruncated = () => {
            const doneItems = chunk.filter(item => savedIdsInChunk.has(item.id));
            if (doneItems.length > 0) {
              const last = doneItems[doneItems.length - 1];
              if (isLikelyTruncated(last.text, result[last.id])) {
                savedIdsInChunk.delete(last.id);
                result[last.id] = "";
              }
            }
          };
          if (!cleanStop) dropIfTruncated();

          // 멈춘 지점 이후 아직 번역 안 된 줄만 골라 최대 6회 끝까지 재시도 (중단 버튼만 즉시 정지)
          for (let attempt = 0; attempt < 6; attempt++) {
            const remaining = chunk.filter(item => !savedIdsInChunk.has(item.id));
            if (!(remaining.length > 0 && !currentAbort.signal.aborted)) break;
            try {
              const remChars = remaining.reduce((a, b) => a + b.text.length, 0);
              setStatus(`자동 이어받기 ${attempt + 1}/6회: 남은 ${remaining.length}문단(${remChars}자) 재시도 중...`);
              await new Promise(r => setTimeout(r, 500));
              const retryPrompt = translationInput(remaining, recent);
              const retryRes = await callAIStream(sys, retryPrompt, (pRaw) => applyPartialFromStream(pRaw, false));
              const retryClean = !retryRes.finishReason || retryRes.finishReason === "STOP";
              applyPartialFromStream(retryRes.text || "", retryClean);
              if (!retryClean) dropIfTruncated();
            } catch (remErr) {
              if (remErr.name === "AbortError" || currentAbort.signal.aborted || deferredReason(remErr)) throw remErr;
              setStatus(`이어받기 ${attempt + 1}/6회 실패(${remErr.message}) — 다음 재시도 진행`);
            }
          }

          for (const item of chunk) {
            if (!savedIdsInChunk.has(item.id)) {
              result[item.id] = streamRes.finishReason === "MAX_TOKENS" ? "[번역 중단: 출력 길이 제한]" : "[번역 중단: 응답 누락]";
              continue;
            }
            recent.push({ ja: item.text.slice(-120), ko: result[item.id].slice(-120) });
            if (recent.length > 3) recent.shift();
          }
          doneLines += chunk.length;
          setProgress(doneLines / totalLines, `${startLabel ? startLabel + " · " : ""}묶음 ${c + 1}/${chunks.length} 완료 (${doneLines}/${totalLines}문단)`);
          if (onChunkDone) onChunkDone(result, false);
        } catch (err) {
          if (err.name === "AbortError" || currentAbort.signal.aborted) {
            if (onChunkDone) onChunkDone(result, true);
            throw new Error(`번역을 중단했습니다. (${savedIdsInChunk.size}문단까지 실시간 저장됨)`);
          }
          const em = deferredReason(err);
          if (em) {
            recent.length = 0;
            // 이미 스트리밍으로 저장된 앞부분은 건드리지 않고, 아직 남은 줄만 표시!
            chunk.forEach(item => {
              if (!savedIdsInChunk.has(item.id)) {
                result[item.id] = em;
              }
            });
            doneLines += chunk.length;
            if (onChunkDone) onChunkDone(result, true);
            toast(`중단/차단(${em}) — ${savedIdsInChunk.size}문단 보존됨`);
            if (em.includes("PROHIBITED_CONTENT")) {
              const pending = chunk.filter(x => x.id >= headCount && !savedIdsInChunk.has(x.id));
              await recoverLocal(pending,sys,accepted=>{
                for (const [item,ko] of accepted) {
                  const value=applyReplace(ko);
                  if (value.trim()) result[item.id]=value;
                }
                if (onChunkDone) onChunkDone(result,true);
              });
            }
            continue;
          }
          if (onChunkDone) onChunkDone(result, true);
          throw err;
        }
      }
      return result;
    }

    function addDeferredEditor(wrap, ep, i, orig) {
      const detail = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "원문 보기 · 직접 번역";
      const source = document.createElement("p");
      detail.className = "translation-repair";
      source.lang = "ja";
      source.textContent = orig;
      const input = document.createElement("textarea");
      input.rows = 3;
      input.placeholder = "번역문 입력";
      input.setAttribute("aria-label","직접 번역");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "번역 기록에 저장";
      btn.onclick = () => {
        const value = input.value.trim();
        if (!translatedRow(value)) return toast("번역문을 입력해 주세요.");
        const pos = cache.findIndex(x => ep.url ? isSameEpisodeUrl(x.url, ep.url) :
          (!x.url && JSON.stringify(x.parasOrig) === JSON.stringify(ep.parasOrig)));
        const old = cache[pos];
        if (!old || old.parasOrig?.[i] !== orig || translatedRow(old.parasKo?.[i]))
          return toast("최신 기록에서 다시 열어 주세요.");
        const updated = {...old, parasKo:(old.parasKo || []).slice(), manualRows:{...old.manualRows,[i]:true},
          savedAtMs:Date.now(), savedAt:new Date().toLocaleString("ko-KR")};
        updated.parasKo[i] = value;
        cache[pos] = updated;
        if (!saveCache()) { cache[pos] = old; return; }
        Object.assign(ep, updated);
        if (ep.url) batchState.results = batchState.results.map(x => isSameEpisodeUrl(x.url,ep.url) ? updated : x);
        wrap.querySelector(".para-ko").textContent = value;
        detail.remove();
        updatePendingNavigator();
        renderBatchTocGrid();
        toast("번역 기록에 저장했습니다.");
      };
      detail.append(summary,source,input,btn);
      wrap.appendChild(detail);
    }

    function updatePendingNavigator() {
      const bar=document.getElementById("pendingNav");
      const rows=Array.from(document.querySelectorAll("#readerContent .translation-repair"));
      bar.hidden=!rows.length;
      if(!rows.length)return;
      let index=-1;
      const label=bar.querySelector("span");
      label.textContent="미번역 "+rows.length+"문단";
      bar.querySelector("button").onclick=()=>{
        index=(index+1)%rows.length;
        const row=rows[index];
        row.open=true;
        label.textContent="미번역 "+(index+1)+" / "+rows.length;
        row.scrollIntoView({block:"center"});
      };
    }
    function renderEpisode(ep) {
      currentEpisode = ep;
      const meta = document.getElementById("readerMeta");
      const title = document.getElementById("readerTitle");
      const box = document.getElementById("readerContent");

      const metaParts = [];
      const lockedW = getLockedWorkTitle(ep.url, ep.workTitle);
      const wLabel = lockedW || ep.workTitleKo || ep.workTitle || "";
      if (wLabel) metaParts.push(wLabel);
      if (ep.chapterIndex && ep.episodeIndex) {
        metaParts.push(`${ep.chapterIndex}장 ${ep.episodeIndex}화`);
      } else if (ep.episodeIndex) {
        metaParts.push(`${ep.episodeIndex}화`);
      }
      if (metaParts.length) {
        meta.textContent = metaParts.join(" · ");
        meta.style.display = "block";
      } else {
        meta.style.display = "none";
      }

      const srcRow = document.getElementById("readerSourceUrlRow");
      const srcLink = document.getElementById("readerSourceUrlLink");
      if (srcRow && srcLink) {
        const u = (ep && ep.url && /^https?:\/\//i.test(String(ep.url))) ? String(ep.url).trim() : "";
        if (u) {
          srcLink.href = u;
          srcLink.textContent = u;
          srcRow.style.display = "flex";
        } else {
          srcLink.href = "#";
          srcLink.textContent = "";
          srcRow.style.display = "none";
        }
      }

      const chapEl = document.getElementById("readerChapter");
      if (chapEl) {
        if (ep.isFirstInChapter && (ep.chapterTitleKo || ep.chapterTitle)) {
          chapEl.textContent = `[장 제목] ${ep.chapterTitleKo || ep.chapterTitle}`;
          chapEl.style.display = "block";
        } else {
          chapEl.style.display = "none";
        }
      }

      if (ep.titleKo || ep.titleOrig) {
        const epTitleDisplay = (ep.workTitle && ep.titleOrig && normTitle(ep.workTitle) === normTitle(ep.titleOrig) && lockedW)
          ? lockedW
          : (ep.titleKo || ep.titleOrig);
        title.textContent = epTitleDisplay;
        title.style.display = "block";
      } else {
        title.style.display = "none";
      }

      box.innerHTML = "";
      ep.parasOrig.forEach((orig, i) => {
        if (!orig.trim()) {
          const sp = document.createElement("div");
          sp.className = "para-empty";
          box.appendChild(sp);
          return;
        }
        const wrap = document.createElement("div");
        wrap.className = "para-block";
        const pKo = document.createElement("p");
        pKo.className = "para-ko";
        pKo.textContent = applyQuoteStyle(ep.parasKo[i] || "");
        const pOrig = document.createElement("p");
        pOrig.className = "para-orig";
        pOrig.textContent = orig;
        wrap.appendChild(pKo);
        if (!translatedRow(ep.parasKo[i])) {
          pKo.textContent = ep.parasKo[i] || "미번역 문단";
          addDeferredEditor(wrap,ep,i,orig);
        }
        wrap.appendChild(pOrig);
        box.appendChild(wrap);
      });

      globalThis.WorkNotes?.decorate(ep);
      updatePendingNavigator();
      document.getElementById("prevEpBtn").disabled = !ep.prevUrl;
      document.getElementById("nextEpBtn").disabled = !ep.nextUrl;
      document.getElementById("retranslateBtn").disabled = false;
      document.getElementById("downloadBtn").disabled = false;
      const bpVis = document.getElementById("batchPanel")?.style.display === "block";
      const rExit = document.getElementById("readerExitBtn");
      if (rExit) rExit.style.display = bpVis ? "none" : "inline-flex";
      if (window.PaperUI) window.PaperUI.read(ep);
      else document.getElementById("mainScroll").scrollTop = 0;
    }

    function saveToCache(ep) {
      const normUrl = ep.url ? normalizeEpUrl(ep.url) : "";
      const prev = cache.find(x => normUrl ? isSameEpisodeUrl(x.url, normUrl) :
        (!x.url && JSON.stringify(x.parasOrig) === JSON.stringify(ep.parasOrig)));
      const key = normUrl || prev?.key || ("text:" + Date.now() + ":" + Math.random());
      const safe = protectTranslation(ep,prev);
      if (prev && safe === prev) {
        toast("원문이 달라 기존 번역 기록을 유지했습니다.");
        return false;
      }
      Object.assign(ep,safe,{key});
      cache = cache.filter(x => {
        if (normUrl && x.url && isSameEpisodeUrl(x.url, normUrl)) return false;
        return x.key !== key;
      });
      cache.unshift({
        key,
        ...ep,
        savedAt: new Date().toLocaleString("ko-KR"),
        savedAtMs: Date.now(),
        url: normUrl || ep.url || ""
      });
      saveCache();
    }

    let batchState = { workTitle: "", episodes: [], results: [], running: false, stopRequested: false };

    function isNovelWorkUrl(url) {
      const u = String(url || "").trim();
      return /kakuyomu\.jp\/works\/\d+/i.test(u)
        || /(?:ncode|novel18)\.syosetu\.com\/[a-z0-9]+/i.test(u)
        || /novelup\.plus\/story\/\d+/i.test(u)
        || /alphapolis\.co\.jp\/novel\/\d+\/\d+/i.test(u);
    }
    function isWorkMainUrl(url) {
      const u = String(url || "").trim();
      return /^https?:\/\/kakuyomu\.jp\/works\/\d+\/?(?:\?.*)?$/i.test(u)
        || /^https?:\/\/(?:ncode|novel18)\.syosetu\.com\/[a-z0-9]+\/?(?:\?.*)?$/i.test(u)
        || /^https?:\/\/novelup\.plus\/story\/\d+\/?(?:\?.*)?$/i.test(u)
        || /^https?:\/\/(?:www\.)?alphapolis\.co\.jp\/novel\/\d+\/\d+\/?(?:\?.*)?$/i.test(u);
    }

    async function translateSingleEpisodeObj(url, metaOverride = {}, forceRetranslate = false, allowPartialResume = false) {
      const hit = findSavedEpisode(url);
      const hasPartial = hit && Array.isArray(hit.parasKo) && hit.parasKo.some((t, i) => (hit.parasOrig?.[i] || "").trim() && !t);
      if (!forceRetranslate && hit && (!allowPartialResume || !hasPartial)) {
        return {
          ...hit,
          ...metaOverride,
          workTitleKo: hit.workTitleKo || workTitleCache[getWorkKey(url, hit.workTitle || metaOverride.workTitle)] || workTitleCache[hit.workTitle || metaOverride.workTitle] || "",
          chapterTitleKo: hit.chapterTitleKo || ""
        };
      }

      const ep = await callBridge("fetchEpisode", { url });
      if (ep.needsLogin) {
        throw new Error("구독/로그인 회차입니다. 우측 상단에서 카쿠요무 로그인 후 다시 시도해 주세요.");
      }

      const origWorkTitle = (metaOverride.workTitle || ep.workTitle || "").trim();
      const workKey = getWorkKey(ep.url || url, origWorkTitle);
      const cachedWt = (workKey && workTitleCache[workKey]) || (origWorkTitle && workTitleCache[origWorkTitle]) || "";
      const needWorkTitleTrans = Boolean(origWorkTitle && !cachedWt);
      const chTitle = metaOverride.chapterTitle || ep.chapterTitle || "";
      const isFirst = Boolean(metaOverride.isFirstInChapter || (chTitle && !ep.prevUrl));

      const epTitleOrig = (ep.title || "").trim();
      const epTitleSameAsWork = Boolean(origWorkTitle && epTitleOrig && normTitle(epTitleOrig) === normTitle(origWorkTitle));
      const headLines = [];
      let workIdx = -1;
      if (needWorkTitleTrans) { workIdx = headLines.length; headLines.push(origWorkTitle); }
      let chapIdx = -1;
      if (isFirst && chTitle) { chapIdx = headLines.length; headLines.push(chTitle); }
      let titleIdx = -1;
      if (epTitleOrig && !epTitleSameAsWork) {
        titleIdx = headLines.length;
        headLines.push(epTitleOrig);
      }

      const allLines = [...headLines, ...(ep.paragraphs || [])];
      if (hasPartial && !forceRetranslate && JSON.stringify(ep.paragraphs) !== JSON.stringify(hit.parasOrig)) {
        toast("원문이 변경되어 기존 번역을 열었습니다.");
        return hit;
      }
      const existingOut = (hasPartial && !forceRetranslate)
        ? [...headLines.map(() => ""), ...(hit.parasKo || [])]
        : null;

      const buildItem = (arr) => {
        if (workIdx >= 0 && arr[workIdx] && translatedRow(arr[workIdx])) {
          const cleanKo = arr[workIdx].trim();
          if (workKey) workTitleCache[workKey] = cleanKo;
          if (origWorkTitle) workTitleCache[origWorkTitle] = cleanKo;
          saveWorkTitles();
        }
        const finalWorkTitleKo = (workKey && workTitleCache[workKey]) || workTitleCache[origWorkTitle] || cachedWt || origWorkTitle;
        const finalTitleKo = titleIdx >= 0
          ? (translatedRow(arr[titleIdx]) ? arr[titleIdx] : epTitleOrig)
          : (epTitleSameAsWork ? finalWorkTitleKo : epTitleOrig);
        return {
          url: ep.url || url,
          workTitle: origWorkTitle,
          workTitleKo: finalWorkTitleKo,
          chapterTitle: chTitle,
          chapterTitleKo: chapIdx >= 0 ? (translatedRow(arr[chapIdx]) ? arr[chapIdx] : chTitle) : "",
          chapterIndex: metaOverride.chapterIndex || 0,
          episodeIndex: metaOverride.episodeIndex || 0,
          isFirstInChapter: isFirst,
          titleOrig: epTitleOrig,
          titleKo: finalTitleKo,
          parasOrig: ep.paragraphs || [],
          parasKo: arr.slice(headLines.length),
          prevUrl: ep.prevUrl || "",
          nextUrl: ep.nextUrl || ""
        };
      };

      const label = metaOverride.episodeIndex ? `${metaOverride.episodeIndex}화` : "";
      const syncBatchResult = (epObj) => {
        const bi = batchState.results.findIndex(x => isSameEpisodeUrl(x.url, epObj.url));
        if (bi >= 0) batchState.results[bi] = { ...batchState.results[bi], ...epObj };
        renderBatchTocGrid();
      };

      const translated = await translateLines(
        allLines,
        (partialArr) => {
          const partialItem = buildItem(partialArr);
          saveToCache(partialItem);
          syncBatchResult(partialItem);
          if (!batchState.running) renderEpisode(partialItem);
        },
        existingOut,
        label,
        headLines.length, ep.url || url, ep.rubyHints
      );

      const finalItem = buildItem(translated);
      saveToCache(finalItem);
      syncBatchResult(finalItem);
      return finalItem;
    }

    let currentRunningUrl = "";

    function renderBatchTocGrid() {
      const lookup=window.EpisodeDesk?.index() || findSavedEpisode;
      window.EpisodeDesk?.refresh("local");
      const grid = document.getElementById("batchTocGrid");
      if (!grid) return;
      const anySaved = batchState.results.length > 0 || batchState.episodes.some(ep => Boolean(lookup(ep.url)));
      const eTxt = document.getElementById("exportTxtBtn");
      const eDoc = document.getElementById("exportDocBtn");
      const ePdf = document.getElementById("exportPdfBtn");
      const ePick = document.getElementById("openExportPickerBtn");
      if (eTxt) eTxt.disabled = !anySaved;
      if (eDoc) eDoc.disabled = !anySaved;
      if (ePdf) ePdf.disabled = !anySaved;
      if (ePick) ePick.disabled = !anySaved;
      if (!batchState.episodes.length) {
        grid.innerHTML = "";
        return;
      }
      grid.innerHTML = batchState.episodes.map((ep, idx) => {
        const num = Number(ep.globalIndex || ep.episodeIndex) || idx+1;
        const done = lookup(ep.url);
        const isRunning = batchState.running && currentRunningUrl === ep.url;
        const origCnt = done && Array.isArray(done.parasOrig) ? done.parasOrig.filter(t => (t || "").trim()).length : 0;
        const koCnt = done && Array.isArray(done.parasKo) ? done.parasKo.filter((t, i) => (done.parasOrig?.[i] || "").trim() && translatedRow(t)).length : 0;
        const isPartial = done && (!origCnt || koCnt < origCnt);
        const isBlocked = done && Array.isArray(done.parasKo) && done.parasKo.some(t => String(t).includes("[API 차단"));
        const isActive = currentEpisode && isSameEpisodeUrl(currentEpisode.url, ep.url);

        let cls = "ep-chip";
        let stateLabel = "대기";
        if (isRunning) { cls += " running"; stateLabel = "진행 중"; }
        else if (isBlocked) { cls += " blocked"; stateLabel = "일부 차단"; }
        else if (isPartial) { cls += " blocked"; stateLabel = `부분 ${koCnt}/${origCnt}`; }
        else if (done) { cls += " done"; stateLabel = "완료"; }
        if (isActive) cls += " active";

        return `<button type="button" class="${cls}" data-ep-idx="${idx}" title="${(ep.title || "").replace(/"/g, "&quot;")}">${num}화 · ${stateLabel}</button>`;
      }).join("");

      grid.querySelectorAll("button[data-ep-idx]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = parseInt(btn.dataset.epIdx, 10);
          const ep = batchState.episodes[idx];
          if (!ep) return;
          const realNum = Number(ep.globalIndex || ep.episodeIndex) || idx + 1;
          const hit = findSavedEpisode(ep.url);
          if (hit) {
            renderEpisode({
              ...hit,
              episodeIndex: realNum,
              prevUrl: idx > 0 ? batchState.episodes[idx - 1].url : hit.prevUrl,
              nextUrl: idx < batchState.episodes.length - 1 ? batchState.episodes[idx + 1].url : hit.nextUrl
            });
            document.getElementById("urlInput").value = ep.url;
            setStatus(`${realNum}화 열기 완료`);
            renderBatchTocGrid();
          } else if (batchState.running && currentRunningUrl === ep.url) {
            toast(`${realNum}화는 현재 번역 진행 중입니다.`);
          } else {
            if (window.__appEnvMode !== "bg" && !batchState.running && window.EpisodeDesk) {
              window.EpisodeDesk.single(idx+1);
              return;
            }
            toast(`${realNum}화는 아직 번역되지 않았습니다. ('선택 범위 번역 시작' 또는 '번역'으로 실행)`);
          }
        });
      });
    }

    let tocSequence = 0;
    async function loadWorkToc(url) {
      if(batchState.running)return toast("진행 중인 번역을 먼저 중단해 주세요.");
      const ticket=++tocSequence;
      const input=document.getElementById("urlInput"), initial=input.value.trim();
      setStatus("소설 목차 불러오는 중...");
      setProgress(0.08);
      const toc = await callBridge("fetchWorkToc", { url });
      if(ticket!==tocSequence || batchState.running)return;
      setProgress(null);
      if(window.__appEnvMode==="bg" || input.value.trim()!==initial){
        setStatus("목차 확인이 취소됐어요.");
        return;
      }
      if (!toc.episodes || !toc.episodes.length) {
        throw new Error("소설 목차를 찾지 못했습니다. 주소를 확인하거나 로그인 후 다시 시도해 주세요.");
      }
      if (currentEpisode && extractWorkMainUrl(currentEpisode.url)!==extractWorkMainUrl(url)) {
        currentEpisode=null;
        document.getElementById("readerContent").replaceChildren();
        for(const id of ["readerTitle","readerMeta","readerChapter","readerSourceUrlRow","readerExitBtn"]) {
          const el=document.getElementById(id); if(el)el.style.display="none";
        }
        for(const id of ["prevEpBtn","nextEpBtn","retranslateBtn","downloadBtn"]) document.getElementById(id).disabled=true;
        window.PaperUI?.home();
      }
      batchState = { workTitle: toc.workTitle || "소설", episodes: toc.episodes, results: [], running: false, stopRequested: false };
      document.getElementById("batchWorkTitle").textContent = batchState.workTitle;
      document.getElementById("batchCountInfo").textContent = `총 ${batchState.episodes.length}화 확인됨`;
      document.getElementById("batchStart").value = 1;
      document.getElementById("batchEnd").value = 1;
      document.getElementById("batchEnd").max = batchState.episodes.length;
      document.getElementById("batchPanel").style.display = "block";
      window.EpisodeDesk?.reset("local");
      renderBatchTocGrid();
      setStatus(`목차 확인 완료 · 총 ${batchState.episodes.length}화`);
      window.EpisodeDesk?.open("local",false);
    }

    const STRUCTURE_CACHE_KEY = "kakuyomu_work_structures_v1";
    let workStructureCache = {};
    try { workStructureCache = JSON.parse(localStorage.getItem(STRUCTURE_CACHE_KEY) || "{}") || {}; } catch (e) { workStructureCache = {}; }
    function saveWorkStructures() {
      try { localStorage.setItem(STRUCTURE_CACHE_KEY, JSON.stringify(workStructureCache)); } catch (e) {}
    }
    function getLockedWorkStructure(url, origWorkTitle) {
      const wk = getWorkKey(url, origWorkTitle);
      return (wk && workStructureCache[wk]) || (origWorkTitle && workStructureCache[origWorkTitle]) || null;
    }
    function setLockedWorkStructure(url, origWorkTitle, plan) {
      const wk = getWorkKey(url, origWorkTitle);
      if (wk) workStructureCache[wk] = plan;
      if (origWorkTitle) workStructureCache[origWorkTitle] = plan;
      saveWorkStructures();
      updateExportStructureBadge();
    }
    function clearLockedWorkStructure(url, origWorkTitle) {
      const wk = getWorkKey(url, origWorkTitle);
      if (wk) delete workStructureCache[wk];
      if (origWorkTitle) delete workStructureCache[origWorkTitle];
      saveWorkStructures();
      updateExportStructureBadge();
    }
    function updateExportStructureBadge() {
      const badge = document.getElementById("expStructureBadge");
      if (!badge) return;
      const url = currentEpisode?.url || batchState.episodes[0]?.url || "";
      const origW = batchState.workTitle || currentEpisode?.workTitle || "";
      const plan = getLockedWorkStructure(url, origW);
      if (plan && Array.isArray(plan.episodes) && plan.episodes.length) {
        const modeMap = { native_chapter: "기본 장 구분", flat: "장 없음", embedded_chapter: "회차별 장 포함" };
        badge.textContent = `AI 확정됨 (${modeMap[plan.mode] || plan.mode})`;
        badge.style.color = "var(--accent, #3D6B56)";
      } else {
        badge.textContent = "자동 규칙 적용 중";
        badge.style.color = "var(--text-muted)";
      }
    }

    function parseJpKanjiNum(str) {
      const s = String(str || "").trim();
      if (/^\d+$/.test(s)) return parseInt(s, 10);
      const map = { "〇":0,"零":0,"一":1,"二":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9,"壱":1,"弐":2,"参":3 };
      if (s === "十") return 10;
      let total = 0;
      let cur = 0;
      for (const ch of s) {
        if (ch === "十") { total += (cur || 1) * 10; cur = 0; }
        else if (ch === "百") { total += (cur || 1) * 100; cur = 0; }
        else if (ch in map) { cur = map[ch]; }
        else return NaN;
      }
      total += cur;
      return total > 0 ? total : NaN;
    }

    function isExtraEpisodeTitle(str) {
      const s = String(str || "").trim();
      if (!s) return false;
      return /^(?:【)?(?:番外編?|外伝|閑話|幕間|おまけ|特典|SS|ＳＳ|あとがき|プロローグ|エピローグ|序章|終章|番外|번외편?|외전|한화|막간|후기|프롤로그|에필로그|서장|종장|特別編|특별편|IF|ＩＦ)/i.test(s)
        || /^『?(?:はじまり|プロローグ|エピローグ|おわり|終わり|幕間|閑話|番外|外伝|시작|프롤로그|에필로그|끝)』?$/.test(s);
    }

    function isBareEpisodeLabel(str) {
      const s = String(str || "").trim();
      if (!s) return true;
      return /^(?:第?\s*[0-9一二三四五六七八九十百]+\s*[話回]|제\s*\d+\s*화|\d+\s*화|Episode\s*\d+|その\s*[0-9一二三四五六七八九十百]+|그\s*\d+\s*화?)$/i.test(s);
    }

    // 예: "一章『潮の匂いが届かない』 その一", "第2章「タイトル」その3", "1장 『바다 냄새가 닿지 않는』 그 1"
    function parseEmbeddedChapterTitle(raw) {
      const s = String(raw || "").trim();
      if (!s) return null;
      const re = /^(?:第\s*|제\s*)?([0-9一二三四五六七八九十百]+)\s*[章장]\s*(?:[・·:\-\s]*)?(?:[『「“"']([^』」”"']+)[』」”"']|([^\s]+(?:\s+[^\s]+){0,5}))(?:\s*(?:その\s*|그\s*|第\s*|제\s*)?([0-9一二三四五六七八九十百]+)\s*[話回화]?)?\s*(.*)$/;
      const m = s.match(re);
      if (!m) return null;
      const chNum = parseJpKanjiNum(m[1]);
      if (!Number.isFinite(chNum)) return null;
      const chName = (m[2] || m[3] || "").trim();
      if (!chName) return null;
      const subNum = m[4] ? parseJpKanjiNum(m[4]) : NaN;
      const tail = (m[5] || "").trim();
      return {
        chNum,
        chLabel: `제${chNum}장`,
        chName,
        fullChapterTitle: `제${chNum}장 · ${chName}`,
        subNum: Number.isFinite(subNum) ? subNum : null,
        tail
      };
    }

