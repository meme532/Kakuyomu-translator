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
    </div>
    <div style="display:flex; flex-direction:column; gap:4px; color:var(--text-muted);">
      <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
        <input type="checkbox" id="bgRetryDeepSplit" checked style="width:auto;" />
        <span>차단 시 문장 단위까지 재귀 분할 재시도</span>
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
})();
