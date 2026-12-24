import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const WORK_URL = (process.env.WORK_URL || "").trim();
const START_EP = Math.max(1, parseInt(process.env.START_EP || "1", 10) || 1);
const END_EP_RAW = parseInt(process.env.END_EP || "0", 10) || 0;
const MODEL = (process.env.MODEL_NAME || process.env.GEMINI_MODEL || "gemini-3.6-flash").trim();
const CHUNK_CHARS = Math.max(1200, Math.min(5500, parseInt(process.env.CHUNK_CHARS || "3200", 10) || 3200));
const QUOTE_STYLE = (process.env.QUOTE_STYLE || "keep").trim();
const TEMP_RAW = parseFloat(process.env.TEMPERATURE ?? "0.7");
const TEMPERATURE = Number.isFinite(TEMP_RAW) ? Math.max(0, Math.min(2, TEMP_RAW)) : 0.7;
const THINKING_LEVEL_RAW = (process.env.THINKING_LEVEL || "").trim();

let extraCfg = {};
if ((process.env.SETTINGS_JSON || "").trim()) {
  try {
    extraCfg = JSON.parse(process.env.SETTINGS_JSON);
  } catch (e) {
    console.warn("SETTINGS_JSON 파싱 실패 (기본 설정 사용):", e.message);
  }
}

const PROVIDER = ["gemini", "openai", "anthropic"].includes(extraCfg.provider) ? extraCfg.provider : "gemini";
const OPENAI_BASE_URL = String(extraCfg.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
const SECRET_COOKIE = String(process.env.SECRET_KAKUYOMU_COOKIE || "").trim();
const INPUT_COOKIE = String(extraCfg.kakuyomuCookie || "").trim();
delete extraCfg.kakuyomuCookie;
const KAKUYOMU_COOKIE = SECRET_COOKIE || INPUT_COOKIE;
const FORCE_RETRANSLATE = Boolean(extraCfg.forceRetranslate);
const PACK_SHORT_EPS = Boolean(extraCfg.packShortEps);
const LOCKED_WORK_TITLE_KO = String(extraCfg.lockedWorkTitleKo || "").trim();
const WORK_STRUCTURE = extraCfg.workStructure || null;
const PDF_OPTS = {
  pdfIndent: true,
  pdfFontSize: 10,
  pdfLineHeight: 1.82,
  pdfAlign: "justified",
  pdfPageBreak: true,
  pdfIncludeCover: true,
  pdfIncludeToc: false,
  pdfShowPageNumbers: true,
  pdfShowChapterTitle: true,
  pdfChapterOnSingle: false,
  ...(extraCfg.pdfOptions || {})
};

function splitKeys(raw) {
  return String(raw || "").split(/[\n,]+/).map(k => k.trim()).filter(Boolean);
}

const SECRET_KEYS = {
  gemini: splitKeys(process.env.SECRET_GEMINI_API_KEYS || process.env.GEMINI_API_KEYS),
  openai: splitKeys(process.env.SECRET_OPENAI_API_KEY),
  anthropic: splitKeys(process.env.SECRET_ANTHROPIC_API_KEY)
};
const INPUT_KEYS = splitKeys(process.env.INPUT_API_KEYS);
const API_KEYS = SECRET_KEYS[PROVIDER].length ? SECRET_KEYS[PROVIDER] : INPUT_KEYS;

if (!WORK_URL) throw new Error("WORK_URL이 비어 있습니다.");
if (!API_KEYS.length) {
  const secretName = PROVIDER === "openai" ? "OPENAI_API_KEY" : PROVIDER === "anthropic" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEYS";
  throw new Error(`${PROVIDER}용 API 키가 없습니다. GitHub Secret '${secretName}'를 등록하거나 앱 설정 > 백그라운드에서 직접 전송 옵션을 켜세요.`);
}
if (!SECRET_KEYS[PROVIDER].length && INPUT_KEYS.length) {
  console.log(`안내: GitHub Secret 대신 앱에서 전달된 ${PROVIDER} API 키를 사용합니다 (로그 마스킹 적용).`);
}
if (KAKUYOMU_COOKIE) {
  console.log(SECRET_COOKIE
    ? "안내: GitHub Secret 'KAKUYOMU_COOKIE'를 사용합니다 (유료/구독 회차 수집 가능)."
    : "안내: 앱에서 전달된 카쿠요무 쿠키를 사용합니다 (로그 마스킹 적용, 파일 저장 안 함).");
}

const DEFAULT_PROMPT = `당신은 전문 일본어 웹소설 한국어 번역가입니다.
입력으로 [ID] 원문 형식의 줄이 주어집니다.

규칙:
1. 각 줄을 반드시 동일한 [ID] 번역문 형식으로 1:1 출력하세요.
2. 여러 줄을 임의로 합치거나 누락하지 마세요.
3. 직역투를 피하고 한국어 웹소설처럼 자연스럽게 의역하되, 원문의 말투·감정·사실 관계는 유지하세요.
4. 고유명사는 장르에서 통용되는 자연스러운 표기를 우선하고, 불확실하면 일본어 원음에 가깝게 표기하세요.
5. 번역 결과 외의 인사말이나 설명은 절대 쓰지 마세요.`;

const BASE_SYSTEM_PROMPT = (typeof extraCfg.systemPrompt === "string" && extraCfg.systemPrompt.trim())
  ? extraCfg.systemPrompt.trim()
  : DEFAULT_PROMPT;
const TRANS_NOTE = (typeof extraCfg.transNote === "string" ? extraCfg.transNote : "").trim();
const REPLACE_RULES = (typeof extraCfg.replaceRules === "string" ? extraCfg.replaceRules : "").trim();
const SYSTEM_PROMPT = TRANS_NOTE
  ? `${BASE_SYSTEM_PROMPT}\n\n[번역 노트]\n${TRANS_NOTE}`
  : BASE_SYSTEM_PROMPT;

const SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
  { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "BLOCK_NONE" }
];

let keyIdx = 0;
let apiCallCount = 0;

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function mapThinkingLevel(model, requested) {
  if (!requested) return "";
  const m = (model || "").toLowerCase();
  const supportsXHigh = m.includes("gemini-4-hydrogen") || m.includes("gemini-4-neon");
  const supportsMinimal = /gemini-3\.(5|6|1)-flash-lite/.test(m) || m.includes("gemini-3.6-flash");
  let lvl = requested.toLowerCase();
  if (lvl === "xhigh" && !supportsXHigh) lvl = "high";
  if (lvl === "minimal" && !supportsMinimal) lvl = "low";
  return lvl;
}

function applyReplace(text) {
  if (!REPLACE_RULES) return String(text || "");
  const lines = REPLACE_RULES.split("\n").map(l => l.trim()).filter(Boolean);
  let out = String(text || "");
  for (const line of lines) {
    const idx = line.indexOf("/");
    if (idx <= 0) continue;
    const from = line.slice(0, idx);
    const to = line.slice(idx + 1);
    out = out.split(from).join(to);
  }
  return out;
}

function applyQuoteStyle(str) {
  let s = String(str || "");
  if (QUOTE_STYLE === "keep") return s;
  if (QUOTE_STYLE === "curved") {
    return s.replace(/「/g, "“").replace(/」/g, "”").replace(/『/g, "‘").replace(/』/g, "’");
  }
  if (QUOTE_STYLE === "straight") {
    return s.replace(/「/g, '"').replace(/」/g, '"').replace(/『/g, "'").replace(/』/g, "'");
  }
  if (QUOTE_STYLE === "corner") {
    s = s.replace(/“/g, "「").replace(/”/g, "」").replace(/‘/g, "『").replace(/’/g, "』");
    let dqOpen = true;
    s = s.replace(/"/g, () => { const c = dqOpen ? "「" : "」"; dqOpen = !dqOpen; return c; });
    let sqOpen = true;
    s = s.replace(/(^|[\s「（(])'/g, "$1『").replace(/'/g, () => { const c = sqOpen ? "『" : "』"; sqOpen = !sqOpen; return c; });
    return s;
  }
  return s;
}

function postProcessText(str) {
  return applyQuoteStyle(applyReplace(str));
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, "").replace(/<rp[^>]*>[\s\S]*?<\/rp>/gi, "").replace(/<[^>]+>/g, ""));
}

function cleanTocTitle(raw) {
  return String(raw || "")
    .replace(/\s*\d{4}年\d{1,2}月\d{1,2}日\s*公開\s*$/g, "")
    .replace(/\s*\d+\s*(?:秒|分|時間|日|週間|か月|ヶ月|年)前\s*$/g, "")
    .replace(/\s*公開\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractWorkId(url) {
  const m = String(url).match(/\/works\/(\d+)/);
  if (!m) throw new Error(`카쿠요무 작품 ID를 찾을 수 없습니다: ${url}`);
  return m[1];
}

function isExtraEpisodeTitle(title) {
  const t = String(title || "").trim();
  return /^(プロローグ|序章|エピローグ|終章|あとがき|幕間|番外編?|閑話|おまけ|프롤로그|서장|에필로그|종장|후기|막간|번외편?|한화|외전|특전)/i.test(t);
}

function isBareEpisodeLabel(title) {
  const t = String(title || "").replace(/[\s\u3000]+/g, "").trim();
  if (!t) return true;
  return /^(?:第?\d+(?:話|回)?|エピソード\d+|\d+화|제\d+화|Episode\d+|Ep\.?\d+|その[一二三四五六七八九十百\d]+|[①②③④⑤⑥⑦⑧⑨⑩])$/i.test(t);
}

function parseEmbeddedChapterTitle(rawTitle) {
  const t = String(rawTitle || "").trim();
  const m = t.match(/^(第?[一二三四五六七八九十百\d]+章\s*[『「][^』」]+[』」]?)\s*(.*)$/);
  if (m) return { chapter: m[1].trim(), rest: (m[2] || "").trim() };
  return null;
}

async function fetchHtml(url) {
  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "Accept-Language": "ja,ko;q=0.8,en;q=0.5"
  };
  if (KAKUYOMU_COOKIE) headers["Cookie"] = KAKUYOMU_COOKIE;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`페이지 요청 실패 (${res.status}): ${url}`);
  return await res.text();
}

async function fetchWorkToc(workId) {
  const workUrl = `https://kakuyomu.jp/works/${workId}`;
  const html = await fetchHtml(workUrl);
  let workTitle = workId;
  const episodes = [];

  const ndMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (ndMatch) {
    try {
      const json = JSON.parse(ndMatch[1]);
      const apollo = json?.props?.pageProps?.__APOLLO_STATE__ || {};
      const workObj = apollo[`Work:${workId}`];
      if (workObj?.title) workTitle = String(workObj.title).trim();
      const tocRefs = workObj?.tableOfContents || [];
      let globalEp = 0;
      for (const ref of tocRefs) {
        const toc = apollo[ref?.__ref] || ref;
        if (!toc) continue;
        let chTitle = "";
        if (toc.chapter?.__ref && apollo[toc.chapter.__ref]) {
          chTitle = String(apollo[toc.chapter.__ref].title || "").trim();
        }
        const epRefs = toc.episodeUnions || [];
        epRefs.forEach((epRef, idx) => {
          const ep = apollo[epRef?.__ref] || epRef;
          if (!ep?.id) return;
          globalEp += 1;
          episodes.push({
            episodeIndex: globalEp,
            url: `https://kakuyomu.jp/works/${workId}/episodes/${ep.id}`,
            titleOrig: cleanTocTitle(ep.title || `Episode ${globalEp}`),
            chapterTitle: chTitle,
            isFirstInChapter: idx === 0 && chTitle.length > 0
          });
        });
      }
    } catch (e) {
      console.warn("__NEXT_DATA__ 파싱 실패, DOM 폴백 사용:", e.message);
    }
  }

  if (!episodes.length) {
    const titleM = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (titleM) workTitle = stripTags(titleM[1]).trim() || workTitle;
    const seen = new Set();
    const linkRe = /<a[^>]+href="(\/works\/\d+\/episodes\/\d+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = linkRe.exec(html)) !== null) {
      const fullUrl = `https://kakuyomu.jp${m[1]}`;
      if (seen.has(fullUrl)) continue;
      const rawTxt = stripTags(m[2]).replace(/\s+/g, " ").trim();
      if (/\d+\s*(?:秒|分|時間|日|週間|か月|ヶ月|年)前/.test(rawTxt)) continue;
      seen.add(fullUrl);
      episodes.push({
        episodeIndex: episodes.length + 1,
        url: fullUrl,
        titleOrig: cleanTocTitle(rawTxt) || `Episode ${episodes.length + 1}`,
        chapterTitle: "",
        isFirstInChapter: false
      });
    }
  }

  return { workTitle, episodes };
}

async function fetchEpisodeBody(epUrl) {
  const html = await fetchHtml(epUrl);
  const titleM = html.match(/class="[^"]*widget-episodeTitle[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i);
  const title = titleM ? stripTags(titleM[1]).trim() : "";
  const bodyM = html.match(/class="[^"]*widget-episodeBody[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (!bodyM) {
    return { title, paras: [], needsLogin: html.includes("ネクスト") || html.includes("ログイン") };
  }
  const paras = [];
  const pRe = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let pm;
  while ((pm = pRe.exec(bodyM[1])) !== null) {
    paras.push(stripTags(pm[1]).trim());
  }
  return { title, paras, needsLogin: false };
}

function isUntranslatedJapanese(src, ko) {
  const s = String(src || "").trim();
  const k = String(ko || "").trim();
  if (!s || !k) return false;
  if (s === k && /[\u3040-\u30ff]/.test(s)) return true;
  const kanaCount = (k.match(/[\u3040-\u30ff]/g) || []).length;
  const hangulCount = (k.match(/[\uac00-\ud7af]/g) || []).length;
  return kanaCount >= 4 && hangulCount === 0;
}

async function callAI(systemText, userText) {
  let lastErr = null;
  for (let i = 0; i < API_KEYS.length; i++) {
    const idx = (keyIdx + i) % API_KEYS.length;
    const key = API_KEYS[idx];
    apiCallCount += 1;
    try {
      let res;
      if (PROVIDER === "openai") {
        res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
          body: JSON.stringify({
            model: MODEL,
            temperature: TEMPERATURE,
            messages: [
              { role: "system", content: systemText },
              { role: "user", content: userText }
            ]
          })
        });
        if (!res.ok) {
          const errText = await res.text();
          lastErr = new Error(`OpenAI HTTP ${res.status}: ${errText.slice(0, 220)}`);
          if (res.status === 429 || res.status >= 500) { await sleep(1500); continue; }
          throw lastErr;
        }
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content || "";
        if (!text.trim()) { lastErr = new Error("OpenAI 빈 응답"); continue; }
        keyIdx = (idx + 1) % API_KEYS.length;
        return text;
      }

      if (PROVIDER === "anthropic") {
        res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": key,
            "anthropic-version": "2023-06-01"
          },
          body: JSON.stringify({
            model: MODEL,
            max_tokens: 8192,
            temperature: TEMPERATURE,
            system: systemText,
            messages: [{ role: "user", content: userText }]
          })
        });
        if (!res.ok) {
          const errText = await res.text();
          lastErr = new Error(`Claude HTTP ${res.status}: ${errText.slice(0, 220)}`);
          if (res.status === 429 || res.status >= 500) { await sleep(1500); continue; }
          throw lastErr;
        }
        const data = await res.json();
        const text = (data?.content || []).map(p => p.text || "").join("");
        if (!text.trim()) { lastErr = new Error("Claude 빈 응답"); continue; }
        keyIdx = (idx + 1) % API_KEYS.length;
        return text;
      }

      // Gemini
      const mappedThinking = mapThinkingLevel(MODEL, THINKING_LEVEL_RAW);
      const gc = { temperature: TEMPERATURE, maxOutputTokens: 65536 };
      if (mappedThinking) gc.thinkingConfig = { thinkingLevel: mappedThinking };
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent?key=${encodeURIComponent(key)}`;
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents: [{ role: "user", parts: [{ text: userText }] }],
          safetySettings: SAFETY_SETTINGS,
          generationConfig: gc
        })
      });
      if (!res.ok) {
        const errText = await res.text();
        lastErr = new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`);
        if (res.status === 429 || res.status >= 500) { await sleep(1500); continue; }
        throw lastErr;
      }
      const data = await res.json();
      const cand = data?.candidates?.[0];
      const text = (cand?.content?.parts || []).map(p => p.text || "").join("");
      if (!text.trim()) {
        const reason = cand?.finishReason || data?.promptFeedback?.blockReason || "EMPTY";
        lastErr = new Error(`빈 응답 (${reason})`);
        continue;
      }
      keyIdx = (idx + 1) % API_KEYS.length;
      return text;
    } catch (e) {
      lastErr = e;
      await sleep(1000);
    }
  }
  throw lastErr || new Error(`모든 ${PROVIDER} API 키 호출에 실패했습니다.`);
}

async function translateSingleTitle(text, label = "제목") {
  const src = String(text || "").trim();
  if (!src) return "";
  try {
    const sys = TRANS_NOTE
      ? `당신은 일본어 웹소설 번역가입니다. 주어진 ${label}을 자연스러운 한국어 웹소설 제목으로 번역하고, 설명 없이 번역된 제목 1줄만 출력하세요.\n\n[번역 노트]\n${TRANS_NOTE}`
      : `당신은 일본어 웹소설 번역가입니다. 주어진 ${label}을 자연스러운 한국어 웹소설 제목으로 번역하고, 설명 없이 번역된 제목 1줄만 출력하세요.`;
    const out = (await callAI(sys, src)).split(/\r?\n/)[0].trim().replace(/^["'「『]+|["'」』]+$/g, "").trim();
    if (out && !isUntranslatedJapanese(src, out)) return applyReplace(out);
  } catch (e) {
    console.warn(`${label} 번역 실패 (${src}):`, e.message);
  }
  return src;
}

function parseTaggedLines(raw) {
  const map = new Map();
  for (const line of String(raw || "").split(/\r?\n/)) {
    const m = line.match(/^\s*\[(\d+)\]\s*(.*)$/);
    if (m) map.set(Number(m[1]), m[2].trim());
  }
  return map;
}

function makeChunks(items, maxChars) {
  const chunks = [];
  let cur = [];
  let len = 0;
  for (const it of items) {
    const l = it.text.length + 10;
    if (cur.length && len + l > maxChars) {
      chunks.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(it);
    len += l;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

async function translateLinesResumable(parasOrig, existingKo, onSaveProgress) {
  const parasKo = Array.isArray(existingKo) && existingKo.length === parasOrig.length && !FORCE_RETRANSLATE
    ? existingKo.slice()
    : parasOrig.map(() => "");

  const pending = [];
  parasOrig.forEach((p, idx) => {
    const t = String(p || "").trim();
    if (!t) return;
    if (FORCE_RETRANSLATE || !String(parasKo[idx] || "").trim() || isUntranslatedJapanese(t, parasKo[idx])) {
      pending.push({ id: idx, text: t });
    }
  });

  if (!pending.length) return parasKo;

  const chunks = makeChunks(pending, CHUNK_CHARS);
  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    let remaining = chunks[cIdx].slice();
    for (let pass = 1; pass <= 6 && remaining.length > 0; pass++) {
      const prompt = remaining.map(it => `[${it.id}] ${it.text}`).join("\n");
      const raw = await callAI(SYSTEM_PROMPT, prompt);
      const parsed = parseTaggedLines(raw);
      const nextRemaining = [];
      for (const it of remaining) {
        const ko = parsed.get(it.id);
        if (ko && ko.trim() && !isUntranslatedJapanese(it.text, ko)) {
          parasKo[it.id] = applyReplace(ko.trim());
        } else {
          nextRemaining.push(it);
        }
      }
      remaining = nextRemaining;
      onSaveProgress(parasKo);
      if (remaining.length > 0) await sleep(600);
    }
  }
  return parasKo;
}

function buildCombinedOutputs(outDir, workTitleKo, workTitleOrig, episodesData) {
  const bookTitle = postProcessText(workTitleKo || workTitleOrig);
  const txtLines = [bookTitle, ""];
  let tocHtml = "";
  let bodyHtml = "";

  const structMode = WORK_STRUCTURE?.mode || (episodesData.some(e => e.chapterTitle) ? "native" : "flat");
  let curEmbeddedCh = "";
  let localCounter = 0;

  for (let i = 0; i < episodesData.length; i++) {
    const ep = episodesData[i];
    let chLabel = postProcessText(ep.chapterTitleKo || ep.chapterTitle || "");
    let showBanner = Boolean(ep.isFirstInChapter && chLabel);
    let epLabel = `제 ${ep.episodeIndex} 화`;
    let epTitle = postProcessText(ep.titleKo || ep.titleOrig || "");

    if (structMode === "embedded") {
      const emb = parseEmbeddedChapterTitle(ep.titleOrig || "");
      if (emb && emb.chapter !== curEmbeddedCh) {
        curEmbeddedCh = emb.chapter;
        localCounter = 0;
        chLabel = postProcessText(emb.chapter);
        showBanner = true;
      }
      if (!isExtraEpisodeTitle(ep.titleOrig) && !isExtraEpisodeTitle(ep.titleKo)) {
        localCounter += 1;
        epLabel = curEmbeddedCh ? `${localCounter}화` : `제 ${ep.episodeIndex} 화`;
      } else {
        epLabel = "";
      }
    } else if (WORK_STRUCTURE?.episodes && Array.isArray(WORK_STRUCTURE.episodes)) {
      const hit = WORK_STRUCTURE.episodes.find(x => x.idx === ep.episodeIndex || x.url === ep.url);
      if (hit) {
        if (hit.displayLabel) epLabel = postProcessText(hit.displayLabel);
        if (hit.chapterBanner) { chLabel = postProcessText(hit.chapterBanner); showBanner = true; }
      }
    }

    if (isBareEpisodeLabel(epTitle)) epTitle = "";

    const anchorId = `ep-${ep.episodeIndex}`;
    if (PDF_OPTS.pdfIncludeToc) {
      tocHtml += `<li><a href="#${anchorId}">${escapeHtml([epLabel, epTitle].filter(Boolean).join(" · ") || `제 ${ep.episodeIndex} 화`)}</a></li>`;
    }

    if (PDF_OPTS.pdfShowChapterTitle && showBanner && chLabel) {
      txtLines.push("", "==============================", chLabel, "==============================", "");
    }
    txtLines.push([epLabel, epTitle].filter(Boolean).join(" · ") || `제 ${ep.episodeIndex} 화`, "");
    const koList = (ep.parasKo || []).map(p => postProcessText(p));
    txtLines.push(...koList, "", "");

    bodyHtml += `<article id="${anchorId}" class="episode${PDF_OPTS.pdfPageBreak ? " pb" : ""}">`;
    if (PDF_OPTS.pdfShowChapterTitle && showBanner && chLabel) {
      bodyHtml += `<div class="chapter">${escapeHtml(chLabel)}</div>`;
    }
    if (epLabel) bodyHtml += `<div class="ep-num">${escapeHtml(epLabel)}</div>`;
    if (epTitle) bodyHtml += `<h2 class="ep-title">${escapeHtml(epTitle)}</h2>`;
    for (const p of koList) {
      const t = String(p || "").trim();
      bodyHtml += t ? `<p>${escapeHtml(t)}</p>` : `<div class="gap">&nbsp;</div>`;
    }
    bodyHtml += `</article>`;
  }

  let htmlBody = "";
  if (PDF_OPTS.pdfIncludeCover) {
    htmlBody += `<section class="cover"><h1>${escapeHtml(bookTitle)}</h1><p>${episodesData.length}화 수록</p></section>`;
  }
  if (PDF_OPTS.pdfIncludeToc && tocHtml) {
    htmlBody += `<section class="toc"><h2>목차</h2><ol>${tocHtml}</ol></section>`;
  }
  htmlBody += bodyHtml;

  const fontSize = Number(PDF_OPTS.pdfFontSize) || 10;
  const lineHeight = Number(PDF_OPTS.pdfLineHeight) || 1.82;
  const textAlign = PDF_OPTS.pdfAlign === "left" ? "left" : "justify";
  const indentCss = PDF_OPTS.pdfIndent ? "text-indent: 1em;" : "";

  fs.writeFileSync(path.join(outDir, "book.txt"), txtLines.join("\n"), "utf8");
  const fullHtml = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${escapeHtml(bookTitle)}</title>
<style>
  body { font-family: "Pretendard", -apple-system, sans-serif; max-width: 720px; margin: 0 auto; padding: 32px 20px; font-size: ${Math.max(12, Math.round(fontSize * 1.45))}px; line-height: ${lineHeight}; color: #1c1d1b; }
  .cover { text-align: center; padding: 120px 0; page-break-after: always; }
  .toc { page-break-after: always; padding: 24px 0; }
  .toc ol { line-height: 1.9; }
  .toc a { color: #3D6B56; text-decoration: none; }
  .episode { padding-top: 24px; }
  .episode.pb { page-break-before: always; }
  .chapter { text-align: center; font-weight: 700; font-size: 1.25em; color: #3D6B56; border-top: 1.5px solid #3D6B56; border-bottom: 1.5px solid #3D6B56; padding: 10px; margin-bottom: 24px; background: #F4F7F5; }
  .ep-num { font-weight: 700; color: #3D6B56; margin-bottom: 6px; font-size: 0.95em; }
  .ep-title { margin: 0 0 18px; font-size: 1.3em; }
  p { margin: 0 0 8px; text-align: ${textAlign}; ${indentCss} }
  .gap { height: 10px; }
</style></head><body>${htmlBody}</body></html>`;
  fs.writeFileSync(path.join(outDir, "book.html"), fullHtml, "utf8");
}

function escapeHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function gitCheckpoint(message) {
  try {
    execSync("git add translations/", { stdio: "inherit" });
    const status = execSync("git status --porcelain translations/").toString().trim();
    if (!status) return;
    execSync(`git commit -m "${message.replace(/"/g, "'")}"`, { stdio: "inherit" });
    execSync("git push", { stdio: "inherit" });
  } catch (e) {
    console.warn("git checkpoint 실패 (다음 화에서 재시도):", e.message);
  }
}

async function translatePackedEpisodes(batchItems) {
  // batchItems: [{ ep, filePath, saved, parasOrig, parasKo, titleOrig, titleKo, chapterTitleOrig, chapterTitleKo, pendingLines, needsTitle }]
  const tagged = [];
  let seq = 0;
  for (const b of batchItems) {
    if (b.needsTitle && b.titleOrig) {
      tagged.push({ id: seq++, text: b.titleOrig, target: b, isTitle: true });
    }
    for (const line of b.pendingLines) {
      tagged.push({ id: seq++, text: line.text, target: b, isTitle: false, lineIdx: line.id });
    }
  }
  if (!tagged.length) return;

  let remaining = tagged.slice();
  for (let pass = 1; pass <= 6 && remaining.length > 0; pass++) {
    const prompt = remaining.map(it => `[${it.id}] ${it.text}`).join("\n");
    const raw = await callAI(SYSTEM_PROMPT, prompt);
    const parsed = parseTaggedLines(raw);
    const nextRemaining = [];
    for (const it of remaining) {
      const ko = parsed.get(it.id);
      if (ko && ko.trim() && !isUntranslatedJapanese(it.text, ko)) {
        const clean = applyReplace(ko.trim());
        if (it.isTitle) it.target.titleKo = clean.replace(/^["'「『]+|["'」』]+$/g, "").trim();
        else it.target.parasKo[it.lineIdx] = clean;
      } else {
        nextRemaining.push(it);
      }
    }
    remaining = nextRemaining;
    for (const b of batchItems) b.writeEp(b.parasKo, b.titleKo);
    if (remaining.length > 0) await sleep(600);
  }
}

async function main() {
  const workId = extractWorkId(WORK_URL);
  console.log(`작품 ID: ${workId} | 제공자: ${PROVIDER} | 모델: ${MODEL} | 키: ${API_KEYS.length}개 | temp: ${TEMPERATURE} | quote: ${QUOTE_STYLE} | 강제재번역: ${FORCE_RETRANSLATE} | 짧은화묶기: ${PACK_SHORT_EPS}`);
  const toc = await fetchWorkToc(workId);
  console.log(`제목: ${toc.workTitle} / 총 ${toc.episodes.length}화`);

  const outDir = path.join("translations", workId);
  fs.mkdirSync(outDir, { recursive: true });

  const metaPath = path.join(outDir, "meta.json");
  let meta = { workId, workTitle: toc.workTitle, workTitleKo: "", chapterTitlesKo: {}, workStructure: null };
  if (fs.existsSync(metaPath)) {
    try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch {}
  }
  if (!meta.chapterTitlesKo || typeof meta.chapterTitlesKo !== "object") meta.chapterTitlesKo = {};
  if (WORK_STRUCTURE) meta.workStructure = WORK_STRUCTURE;

  let metaDirty = false;
  if (LOCKED_WORK_TITLE_KO && meta.workTitleKo !== LOCKED_WORK_TITLE_KO) {
    meta.workTitleKo = LOCKED_WORK_TITLE_KO;
    meta.workTitle = toc.workTitle;
    metaDirty = true;
    console.log(`고정 작품 제목 사용: ${meta.workTitleKo}`);
  } else if (!meta.workTitleKo || isUntranslatedJapanese(toc.workTitle, meta.workTitleKo)) {
    meta.workTitleKo = await translateSingleTitle(toc.workTitle, "작품 제목");
    meta.workTitle = toc.workTitle;
    metaDirty = true;
    console.log(`작품 제목 번역: ${toc.workTitle} -> ${meta.workTitleKo}`);
  }

  const uniqueChapters = [...new Set(toc.episodes.map(e => (e.chapterTitle || "").trim()).filter(Boolean))];
  for (const ch of uniqueChapters) {
    if (!meta.chapterTitlesKo[ch] || isUntranslatedJapanese(ch, meta.chapterTitlesKo[ch])) {
      meta.chapterTitlesKo[ch] = await translateSingleTitle(ch, "장 제목");
      metaDirty = true;
    }
  }
  if (metaDirty) fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");

  const endEp = END_EP_RAW > 0 ? Math.min(END_EP_RAW, toc.episodes.length) : toc.episodes.length;
  const targets = toc.episodes.filter(ep => ep.episodeIndex >= START_EP && ep.episodeIndex <= endEp);
  console.log(`대상 범위: ${START_EP}화 ~ ${endEp}화 (${targets.length}화)`);

  const prepareEpTask = async (ep) => {
    const filePath = path.join(outDir, `ep_${String(ep.episodeIndex).padStart(4, "0")}.json`);
    let saved = null;
    if (fs.existsSync(filePath)) {
      try { saved = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch {}
    }

    const chapterTitleOrig = (ep.chapterTitle || saved?.chapterTitleOrig || saved?.chapterTitle || "").trim();
    const chapterTitleKo = chapterTitleOrig ? (meta.chapterTitlesKo[chapterTitleOrig] || "") : "";
    const totalNonEmpty = saved?.parasOrig ? saved.parasOrig.filter(t => String(t || "").trim()).length : 0;
    const doneNonEmpty = (saved?.parasOrig && saved?.parasKo)
      ? saved.parasKo.filter((t, i) => String(saved.parasOrig[i] || "").trim() && String(t || "").trim() && !isUntranslatedJapanese(saved.parasOrig[i], t)).length
      : 0;
    const bodyDone = !FORCE_RETRANSLATE && saved && totalNonEmpty > 0 && doneNonEmpty === totalNonEmpty;
    const titleNeedsTrans = FORCE_RETRANSLATE || (saved && saved.titleOrig && (!saved.titleKo || isUntranslatedJapanese(saved.titleOrig, saved.titleKo)));
    const metaNeedsUpdate = saved && (saved.workTitleKo !== meta.workTitleKo || saved.chapterTitleKo !== chapterTitleKo);

    if (bodyDone && !titleNeedsTrans && !metaNeedsUpdate) {
      console.log(`[SKIP] ${ep.episodeIndex}화 이미 완료 (${doneNonEmpty}/${totalNonEmpty})`);
      return null;
    }

    let parasOrig = saved?.parasOrig;
    let titleOrig = saved?.titleOrig || ep.titleOrig;
    if (!Array.isArray(parasOrig) || !parasOrig.length) {
      const fetched = await fetchEpisodeBody(ep.url);
      if (fetched.needsLogin || !fetched.paras.length) {
        console.warn(`[SKIP] ${ep.episodeIndex}화 본문 없음/로그인 필요(카쿠요무 넥스트 등)`);
        return null;
      }
      parasOrig = fetched.paras;
      if (fetched.title) titleOrig = fetched.title;
    }

    const parasKo = Array.isArray(saved?.parasKo) && saved.parasKo.length === parasOrig.length && !FORCE_RETRANSLATE
      ? saved.parasKo.slice()
      : parasOrig.map(() => "");
    let titleKo = (!FORCE_RETRANSLATE && saved?.titleKo) ? saved.titleKo : "";
    const needsTitle = !titleKo || isUntranslatedJapanese(titleOrig, titleKo);
    const pendingLines = [];
    parasOrig.forEach((p, idx) => {
      const t = String(p || "").trim();
      if (!t) return;
      if (FORCE_RETRANSLATE || !String(parasKo[idx] || "").trim() || isUntranslatedJapanese(t, parasKo[idx])) {
        pendingLines.push({ id: idx, text: t });
      }
    });
    const pendingChars = (needsTitle ? titleOrig.length + 10 : 0) + pendingLines.reduce((acc, it) => acc + it.text.length + 10, 0);

    const writeEp = (koArr, tKo = titleKo) => {
      const tCount = parasOrig.filter(t => String(t || "").trim()).length;
      const dCount = koArr.filter((t, i) => String(parasOrig[i] || "").trim() && String(t || "").trim()).length;
      const payload = {
        workId,
        episodeIndex: ep.episodeIndex,
        url: ep.url,
        workTitle: toc.workTitle,
        workTitleKo: meta.workTitleKo || "",
        chapterTitle: chapterTitleOrig,
        chapterTitleOrig,
        chapterTitleKo,
        isFirstInChapter: Boolean(ep.isFirstInChapter),
        titleOrig,
        titleKo: tKo,
        parasOrig,
        parasKo: koArr,
        doneLines: dCount,
        totalLines: tCount,
        provider: PROVIDER,
        model: MODEL,
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
    };

    return { ep, filePath, saved, parasOrig, parasKo, titleOrig, titleKo, needsTitle, bodyDone, doneNonEmpty, pendingLines, pendingChars, writeEp };
  };

  if (PACK_SHORT_EPS) {
    let pack = [];
    let packChars = 0;
    const flushPack = async () => {
      if (!pack.length) return;
      const epNums = pack.map(b => `${b.ep.episodeIndex}화`).join("+");
      console.log(`[PACK] ${epNums} (${packChars}자) 묶음 번역 시작...`);
      await translatePackedEpisodes(pack);
      for (const b of pack) {
        b.writeEp(b.parasKo, b.titleKo);
        console.log(`[DONE] ${b.ep.episodeIndex}화 완료 (묶음)`);
      }
      gitCheckpoint(`Translate work ${workId} packed ${epNums}`);
      pack = [];
      packChars = 0;
    };

    for (const ep of targets) {
      const task = await prepareEpTask(ep);
      if (!task) continue;
      if (task.bodyDone && !task.needsTitle) {
        task.writeEp(task.parasKo, task.titleKo);
        console.log(`[META] ${ep.episodeIndex}화 메타 업데이트 완료`);
        gitCheckpoint(`Update meta for work ${workId} ep ${ep.episodeIndex}`);
        continue;
      }
      // 단일 화가 청크보다 크면 먼저 기존 묶음을 플러시하고 단독 실행
      if (task.pendingChars > CHUNK_CHARS) {
        await flushPack();
        if (task.needsTitle) task.titleKo = await translateSingleTitle(task.titleOrig, "화 제목");
        if (!task.bodyDone) {
          console.log(`[RUN] ${ep.episodeIndex}화 단독 번역 중... (${task.pendingChars}자)`);
          task.parasKo = await translateLinesResumable(task.parasOrig, task.saved?.parasKo || null, (arr) => task.writeEp(arr, task.titleKo));
        }
        task.writeEp(task.parasKo, task.titleKo);
        console.log(`[DONE] ${ep.episodeIndex}화 완료`);
        gitCheckpoint(`Translate work ${workId} ep ${ep.episodeIndex}`);
        continue;
      }
      if (pack.length && packChars + task.pendingChars > CHUNK_CHARS) {
        await flushPack();
      }
      pack.push(task);
      packChars += task.pendingChars;
    }
    await flushPack();
  } else {
    for (const ep of targets) {
      const task = await prepareEpTask(ep);
      if (!task) continue;
      if (task.needsTitle) {
        task.titleKo = await translateSingleTitle(task.titleOrig, "화 제목");
        console.log(`[TITLE] ${ep.episodeIndex}화 제목: ${task.titleOrig} -> ${task.titleKo}`);
      }
      if (task.bodyDone) {
        task.writeEp(task.parasKo, task.titleKo);
        console.log(`[META] ${ep.episodeIndex}화 제목/메타 업데이트 완료`);
        gitCheckpoint(`Update titles for work ${workId} ep ${ep.episodeIndex}`);
        continue;
      }
      console.log(`[RUN] ${ep.episodeIndex}화 번역 중... (${FORCE_RETRANSLATE ? 0 : task.doneNonEmpty}/${task.parasOrig.filter(Boolean).length})`);
      task.parasKo = await translateLinesResumable(task.parasOrig, task.saved?.parasKo || null, (arr) => task.writeEp(arr, task.titleKo));
      task.writeEp(task.parasKo, task.titleKo);
      console.log(`[DONE] ${ep.episodeIndex}화 완료`);
      gitCheckpoint(`Translate work ${workId} ep ${ep.episodeIndex}`);
    }
  }

  const allFiles = fs.readdirSync(outDir).filter(f => /^ep_\d+\.json$/.test(f)).sort();
  const episodesData = allFiles.map(f => JSON.parse(fs.readFileSync(path.join(outDir, f), "utf8")));
  meta.lastRunStats = {
    provider: PROVIDER,
    model: MODEL,
    apiCalls: apiCallCount,
    completedEps: episodesData.length,
    finishedAt: new Date().toISOString()
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");

  buildCombinedOutputs(outDir, meta.workTitleKo, toc.workTitle, episodesData);
  gitCheckpoint(`Build combined outputs for work ${workId}`);
  console.log(`전체 완료! 저장된 회차 수: ${episodesData.length}화 / 총 API 호출: ${apiCallCount}회`);
}

main().catch(err => {
  console.error("번역 오류:", err);
  process.exit(1);
});
