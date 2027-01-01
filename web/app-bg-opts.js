// Dynamically ensures retry & parallel translation options UI exists in the Background tab
(function ensureBgRetryOptsUi() {
  if (document.getElementById("bgParallelConcurrency")) return;
  const packInput = document.getElementById("bgPackShortEps");
  const anchor = packInput ? packInput.closest("label") : null;
  if (!anchor) return;
  const box = document.createElement("div");
  box.id = "bgRetryOptsPanel";
  box.style.cssText = "margin:6px 0 9px; padding:8px 10px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2, #F4F7F5); font-size:11.5px;";
  box.innerHTML = `
    <div style="font-weight:700; color:var(--text-main); margin-bottom:6px;">재시도 · 병렬 번역 옵션</div>
    <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:6px;">
      <label style="display:flex; align-items:center; gap:5px; color:var(--text-muted);">
        <span>동시 번역(키 기반)</span>
        <select id="bgParallelConcurrency" style="padding:2px 6px; font-size:12px; width:auto;">
          <option value="1">1개(순차)</option>
          <option value="2">2개 병렬</option>
          <option value="3" selected>3개 병렬(권장)</option>
          <option value="4">4개 병렬</option>
        </select>
      </label>
      <label style="display:flex; align-items:center; gap:5px; color:var(--text-muted);">
        <span>키 전체 회전</span>
        <select id="bgRetryKeyRounds" style="padding:2px 6px; font-size:12px; width:auto;">
          <option value="1" selected>1바퀴</option>
          <option value="2">2바퀴</option>
          <option value="3">3바퀴</option>
        </select>
      </label>
      <label style="display:flex; align-items:center; gap:5px; color:var(--text-muted);">
        <span>응답 제한(초)</span>
        <input type="number" id="bgIdleTimeoutSec" min="60" max="900" step="30" value="300" style="padding:2px 6px; font-size:12px; width:64px;" />
      </label>
    </div>
    <div style="display:flex; flex-direction:column; gap:4px; color:var(--text-muted);">
      <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
        <input type="checkbox" id="bgRetryDeepSplit" disabled hidden style="display:none" />
        <span>차단 시 완료 문단 보존 · 남은 요청 보류 후 계속</span>
      </label>
      <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
        <input type="checkbox" id="bgRetryLowerThinking" checked style="width:auto;" />
        <span>전체 키 실패 시 추론 레벨 자동 하향</span>
      </label>
      <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
        <input type="checkbox" id="bgRetrySwitchModel" checked style="width:auto;" />
        <span>그래도 실패 시 대체 Gemini 모델 자동 전환</span>
      </label>
    </div>`;
  anchor.insertAdjacentElement("afterend", box);
  try {
    const tEl = document.getElementById("bgIdleTimeoutSec");
    if (tEl) {
      const savedT = parseInt(localStorage.getItem("kakuyomu_bg_idle_timeout_sec") || "300", 10);
      if (Number.isFinite(savedT) && savedT >= 60 && savedT <= 900) tEl.value = String(savedT);
      tEl.addEventListener("change", () => {
        const v = Math.max(60, Math.min(900, parseInt(tEl.value || "300", 10) || 300));
        tEl.value = String(v);
        try { localStorage.setItem("kakuyomu_bg_idle_timeout_sec", String(v)); } catch (e) {}
      });
    }
  } catch (e) {}
  if (!document.getElementById("bgSecWarnModal")) {
    const modal = document.createElement("div");
    modal.id = "bgSecWarnModal";
    modal.className = "modal-backdrop";
    modal.style.cssText = "padding:16px; align-items:center; justify-content:center; z-index:9999;";
    modal.innerHTML = `<div style="background:var(--bg-surface, #ffffff); color:var(--text-main, #1c1d1b); width:min(92vw, 390px); border-radius:14px; border:1px solid var(--border, #d8ddd9); box-shadow:0 18px 48px rgba(0,0,0,0.28); overflow:hidden; display:flex; flex-direction:column;">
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
    document.body.appendChild(modal);
  }
})();
