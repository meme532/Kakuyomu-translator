// Range inputs are the source of truth for continuous intervals. A sparse list
// stays tied to the exact TOC object it was picked from, separately per mode.
window.EpisodeDesk = (() => {
  const $=id=>document.getElementById(id);
  const dialog=$('episodeSheet');
  const saved={local:null,bg:null};
  const inputs=m=>m==='bg'?[$('bgStartEpInput'),$('bgEndEpInput')]:[$('batchStart'),$('batchEnd')];
  const work=()=>extractWorkMainUrl($('bgWorkUrlInput').value.trim()) || $('bgWorkUrlInput').value.trim();
  const toc=m=>m==='bg'?(window.__bgPrefetchedToc?.url===work()?window.__bgPrefetchedToc:null):batchState;
  const numbers=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
  function compress(ns) {
    let parts=[];
    for(let i=0;i<ns.length;i++) {
      const first=ns[i];
      while(ns[i+1]===ns[i]+1)i++;
      parts.push(first===ns[i]?String(first):first+'–'+ns[i]);
    }
    return parts.join(', ');
  }
  function read(m) {
    const [start,end]=inputs(m),eps=toc(m)?.episodes;
    const s=Number(start.value),e=Number(end.value),explicit=saved[m];
    if(explicit) {
      if(explicit.eps!==eps||explicit.s!==s||explicit.e!==e)return {error:'목차나 범위가 바뀌었어요. 화수를 다시 선택해 주세요.'};
      return {s,e,list:explicit.ns.slice(),label:compress(explicit.ns)+'화 · '+explicit.ns.length+'편'};
    }
    if(!start.value||!end.value||!Number.isSafeInteger(s)||!Number.isSafeInteger(e)||s<1||e<(m==='bg'?0:1))
      return {error:'시작과 끝에 올바른 화수를 입력해 주세요.'};
    if(e && e<s)return {error:'끝 화가 시작 화보다 앞에 있어요.'};
    if(eps && (!eps.length||s>eps.length||e>eps.length))return {error:'목차에 있는 화수만 선택할 수 있어요.'};
    const last=e||eps?.length;
    return {s,e,label:!last?s+'화부터 마지막까지':s===last?s+'화 한 편':s+'–'+last+'화 · '+(last-s+1)+'편'};
  }
  function refresh(m) {
    const result=read(m),el=$(m+'PickSummary');
    el.textContent=result.error||result.label;
    el.classList.toggle('invalid',!!result.error);
    el.title=el.textContent;
    const sparse=!!saved[m];
    const [a,b]=inputs(m);
    for(const input of [a,b])input.closest('label').hidden=sparse;
    $(m+'ResetPick').hidden=!sparse;
    $(m+'Choose').textContent=sparse?'선택 변경':'목차에서 선택';
    if(m==='local')$('localPickBar').hidden=window.__appEnvMode==='bg'||!batchState.episodes.length;
    else $('bgChoose').hidden=!toc('bg')?.episodes?.length;
  }
  function reset(m) { saved[m]=null;refresh(m); }
  function resetBackground(){
    const [a,b]=inputs('bg');
    a.value=b.value=1;
    $('bgForceRetrans').checked=false;
    saved.bg=null;
    window.__bgPrefetchedToc=null;
    $('bgTocInfoBadge').style.display='none';
    refresh('bg');
  }
  function apply(m,ns) {
    const [a,b]=inputs(m),s=ns[0],e=ns[ns.length-1];
    a.value=s;b.value=e;
    saved[m]=ns.length===e-s+1?null:{eps:toc(m).episodes,s,e,ns};
    refresh(m);
  }
  // Index saved rows once per render. Do not scan the entire cache for each chip.
  function index() {
    const map=new Map();
    for(const source of [batchState.results,cache])for(const row of source) {
      if(!row?.url)continue;
      const key=normalizeEpUrl(row.url);
      if(!map.has(key))map.set(key,row);
      const id=key.match(/\/episodes\/(\d+)/)?.[1];
      if(id&&!map.has('ep:'+id))map.set('ep:'+id,row);
    }
    return url=>{
      const key=normalizeEpUrl(url);
      return map.get(key)||map.get('ep:'+key.match(/\/episodes\/(\d+)/)?.[1]);
    };
  }
  function bgInfo() {
    if(typeof bgWorkCache==='undefined')return null;
    const url=work(),id=url.match(/works\/(\d+)/)?.[1]||url.match(/syosetu\.com\/(\w+)/)?.[1]?.toLowerCase()||
      url.replace(/^.*novelup\.plus\/story\/(\d+)$/,'novelup_$1').replace(/^.*alphapolis\.co\.jp\/novel\/(\d+)\/(\d+)$/,'alpha_$1_$2');
    const row=bgWorkCache.get([bgCfg.repo,bgCfg.branch,id].join('|'))?.row;
    if(!row)return null;
    const files=new Set(row.epFiles.map(epIndex)),pending=row.metaObj?.pendingEpisodes;
    const partial=new Set((pending||[]).map(r=>Number(r.episode)));
    return n=>partial.has(n)?'partial':!files.has(n)?'todo':Array.isArray(pending)?'done':'stored';
  }
  const names={partial:'미번역 포함',todo:'대기',done:'완료',stored:'저장됨',unknown:'확인 전'};
  let mode,eps,rows,checked,filtered,page,origin;
  const limit=50;
  function summary() {
    const ns=Array.from(checked).sort((a,b)=>a-b);
    const label=compress(ns);
    $('pickedCount').textContent=ns.length?ns.length+'편 선택':'선택한 회차 없음';
    $('pickedRange').textContent=ns.length?label+'화':'회차를 누르거나 범위를 추가하세요.';
    $('applyPicked').disabled=!ns.length;
    $('pickedRange').title=label;
    $('episodesList').querySelectorAll('input').forEach(el=>el.checked=checked.has(Number(el.value)));
  }
  function render(p=1) {
    const q=$('episodeSearch').value.trim().toLowerCase(),status=$('episodeState').value;
    const query=q.normalize('NFKC').replace(/\s|화/g,'').replace(/[~〜–—]/g,'-').replace(/、/g,',');
    const numeric=/^\d[\d,-]*$/.test(query);
    let matches=null;
    if(numeric){
      const ranges=query.split(',').map(chunk=>chunk.split('-').map(Number));
      const valid=ranges.every(([a,b=a,...rest])=>!rest.length&&a>=1&&a<=b&&b<=rows.length);
      matches=valid? n=>ranges.some(([a,b=a])=>n>=a&&n<=b) : ()=>false;
    }
    filtered=rows.filter(r=>(!status||(status==='selected'?checked.has(r.n):r.state===status))&&
      (numeric?matches(r.n):r.text.includes(q)));
    const pages=Math.max(1,Math.ceil(filtered.length/limit));
    page=Math.min(pages,Math.max(1,p));
    $('pageLabel').textContent=filtered.length+'편 · '+page+' / '+pages;
    $('pageBack').disabled=page<=1;$('pageNext').disabled=page>=pages;
    $('pickMatches').disabled=!filtered.length;
    const box=$('episodesList');
    box.replaceChildren();
    for(const r of filtered.slice((page-1)*limit,page*limit)) {
      const label=document.createElement('label');
      label.className='pick-line '+r.state;
      const mark=document.createElement('input');mark.type='checkbox';mark.value=r.n;
      const num=document.createElement('b');num.textContent=r.n+'화';
      const title=document.createElement('span');title.textContent=r.title;
      if(r.chapter){const note=document.createElement('small');note.textContent=r.chapter;title.prepend(note);}
      const badge=document.createElement('em');badge.textContent=names[r.state];
      label.append(mark,num,title,badge);box.append(label);
    }
    if(!filtered.length)box.textContent=numeric?'숫자와 범위, 상태 필터를 확인해 주세요.':'조건에 맞는 회차가 없어요.';
    box.scrollTop=0;
    summary();
  }
  function open(m,loadSelection=true) {
    if(dialog.open||batchState.running)return;
    const info=toc(m);
    if(!info?.episodes?.length)return toast('먼저 목차를 확인해 주세요.');
    mode=m;eps=info.episodes;origin=document.activeElement;
    const hit=index(),lookup=m==='bg'?bgInfo():null;
    rows=eps.map((ep,i)=>{
      const n=i+1,a=m==='local'?hit(ep.url):null;
      const state=m==='bg'?(lookup?.(n)||'unknown'):!a?'todo':!a.parasOrig?.length||missingRows(a)?'partial':'done';
      const title=String(a?.titleKo||ep.title||ep.titleOrig||'제목 없음');
      const chapter=String(ep.chapterTitle||'');
      return {n,title,chapter,state,text:[title,chapter,ep.title,ep.titleOrig].join(' ').toLowerCase()};
    });
    const r=read(m);
    checked=new Set(loadSelection&&!r.error?(r.list||numbers(r.s,r.e||eps.length)):[]);
    $('pickerBook').textContent=info.workTitle||'작품 목차';
    $('pickerMode').textContent=(m==='bg'?'백그라운드':'로컬')+' · 전체 '+eps.length+'화';
    $('episodeSearch').value='';$('episodeState').value='';
    for(const opt of $('episodeState').options)opt.disabled=!!opt.value&&opt.value!=='selected'&&!rows.some(r=>r.state===opt.value);
    $('pickFrom').value=r.error?1:r.s;$('pickTo').value=r.error||!loadSelection||r.list?$('pickFrom').value:r.e||eps.length;
    $('pickFrom').max=$('pickTo').max=eps.length;
    $('pickError').textContent='';
    $('pickUnfinished').disabled=!rows.some(r=>['todo','partial'].includes(r.state));
    $('pickHint').textContent=m==='bg'&&!lookup?'저장 여부는 저장소를 연결하고 새로고침하면 표시돼요.':'화수, 제목, 장 이름을 검색한 뒤 결과를 추가하세요.';
    render();dialog.showModal();$('closePicker').focus({preventScroll:true});
  }
  $('episodesList').onchange=e=>{
    const n=Number(e.target.value);
    if(e.target.checked)checked.add(n);else checked.delete(n);
    if($('episodeState').value==='selected')render(page);else summary();
  };
  $('pageBack').onclick=()=>render(page-1);$('pageNext').onclick=()=>render(page+1);
  $('episodeSearch').oninput=$('episodeState').onchange=()=>render();
  $('addRange').onclick=()=>{
    const s=Number($('pickFrom').value),e=Number($('pickTo').value);
    if(!Number.isInteger(s)||!Number.isInteger(e)||s<1||e<s||e>eps.length){
      $('pickError').textContent='1–'+eps.length+'화 안에서 시작과 끝을 확인해 주세요.';return;
    }
    $('pickError').textContent='';numbers(s,e).forEach(n=>checked.add(n));render(page);
  };
  $('pickMatches').onclick=()=>{filtered.forEach(r=>checked.add(r.n));summary();};
  $('pickClear').onclick=()=>{checked.clear();render(page);};
  $('pickUnfinished').onclick=()=>{checked=new Set(rows.filter(r=>r.state==='todo'||r.state==='partial').map(r=>r.n));render(page);};
  $('pickLast').onclick=()=>{checked=new Set(rows.slice(-10).map(r=>r.n));$('episodeState').value='selected';$('episodeSearch').value='';render();};
  $('closePicker').onclick=()=>dialog.close();
  dialog.onclose=()=>{origin?.focus?.({preventScroll:true});rows=filtered=[];};
  $('applyPicked').onclick=()=>{
    if(toc(mode)?.episodes!==eps){dialog.close();return toast('목차가 변경됐어요. 다시 선택해 주세요.');}
    if(!checked.size)return;
    apply(mode,Array.from(checked).sort((a,b)=>a-b));
    dialog.close();$(mode+'PickBar').scrollIntoView({block:'center'});
  };
  for(const m of ['local','bg']){
    for(const el of inputs(m))el.addEventListener('input',()=>reset(m));
    $(m+'ResetPick').onclick=()=>{const [a,b]=inputs(m);b.value=a.value;reset(m);};
    $(m+'Choose').onclick=async()=>{
      if(m==='bg'&&!toc('bg')?.episodes?.length){
        if(typeof bgFetchTocInfo!=='function')return toast('백그라운드 모듈을 불러오는 중이에요.');
        await bgFetchTocInfo(true);
      }else open(m,true);
    };
    $(m+'One').onclick=()=>{const [a,b]=inputs(m);b.value=a.value;reset(m);};
    $(m+'Ten').onclick=()=>{
      const [a,b]=inputs(m);const s=Number(a.value);
      if(!Number.isSafeInteger(s)||s<1)return toast('시작 화를 입력해 주세요.');
      b.value=Math.min(toc(m)?.episodes.length||Infinity,s+9);reset(m);
    };
    $(m+'All').onclick=()=>{const [a,b]=inputs(m);a.value=1;b.value=toc(m)?.episodes?.length||0;reset(m);};
    refresh(m);
  }
  $('bgWorkUrlInput').addEventListener('input',()=>{
    resetBackground();
    queueMicrotask(()=>refresh('bg'));
  });
  $('bgForceRetrans').addEventListener('change',()=>refresh('bg'));
  function single(n){apply('local',[n]);$('localPickBar').scrollIntoView({block:'center'});toast(n+'화 선택 · 번역 시작을 눌러 주세요.');}
  return {read,open,refresh,reset,resetBackground,index,single};
})();
