// Layout and reader controls. The translation cache remains the only source of saved text.
window.PaperUI = (() => {
  const $=id=>document.getElementById(id);
  const modeIsPaper=()=>document.documentElement.dataset.design==='paper';
  const scroller=$('mainScroll'),article=$('readerCard'),shelf=$('recentShelf');
  const bg=()=>window.__appEnvMode==='bg';
  const buttons=['historyBtn','exitNovelBtn','readerExitBtn','demoModeBtn','translateAllBtn','translateTextBtn','translateUrlBtn','localOne','localAll','localTen','localChoose','localResetPick','batchStart','batchEnd','urlInput','localPackShortEps','retranslateBtn'];
  let focused=false,view=null,wasDisabled=new Map();
  function busy(active){
    const items=[...buttons.map($),...document.querySelectorAll('.env-mode-btn,.mode-tab')];
    if(active) {
      for(const el of items)if(el){wasDisabled.set(el,el.disabled);el.disabled=true;}
    } else {for(const [el,value] of wasDisabled)el.disabled=value;wasDisabled.clear();}
    document.body.classList.toggle('translating',active);
  }
  const node=(type,txt,cls='')=>{const e=document.createElement(type);e.className=cls;e.textContent=txt;return e;};
  function recent(){
    shelf.replaceChildren();
    shelf.hidden=!modeIsPaper()||!!view||bg()||$('batchPanel').style.display==='block';
    if(shelf.hidden)return;
    const rows=cache.filter(x=>x?.parasOrig?.length&&Array.isArray(x.parasKo)&&!String(x.url).startsWith('demo://')).slice(0,3);
    const head=node('div','','shelf-head');
    const link=node('button',rows.length?'기록 전체 →':'설정 열기 →');
    link.onclick=()=>$(rows.length?'historyBtn':'settingsBtn').click();
    head.append(node('strong',rows.length?'최근 번역':'처음 사용한다면'),link);shelf.append(head);
    if(!rows.length){
      const sample=node('button','','welcome');
      sample.append(node('span','あ','kana'),node('span','샘플로 읽기 화면 둘러보기'),node('span','→'));
      sample.onclick=()=>$('demoModeBtn').click();
      shelf.append(node('p','설정에서 번역 API 키를 등록하세요. 키가 없어도 샘플을 읽어 볼 수 있어요.'),sample);
    }
    rows.forEach((item,i)=>{
      const button=node('button','','recent-row'),info=node('div','');
      const work=item.workTitleKo||item.workTitle||'직접 입력';
      const pending=missingRows(item);
      info.append(node('strong',work),node('span',[item.episodeIndex?item.episodeIndex+'화':'',item.titleKo||item.titleOrig].filter(Boolean).join(' · ')||'번역문'));
      button.append(node('i',String(i+1).padStart(2,'0')),info,node('small',pending?'미번역 '+pending:'읽기 →',pending?'pending':''));
      button.onclick=()=>{
        if(!cache.includes(item)){recent();return;}
        if(item.url)$('urlInput').value=item.url;
        renderEpisode(item);
      };
      shelf.append(button);
    });
  }
  function meter(){
    if(!view||!modeIsPaper())return;
    const remaining=article.offsetHeight-scroller.clientHeight;
    const ratio=remaining>0?Math.max(0,Math.min(1,(scroller.getBoundingClientRect().top-article.getBoundingClientRect().top+12)/remaining)):1;
    $('readMeter').firstElementChild.style.transform='scaleX('+ratio+')';
  }
  function goRead(){
    if(!view)return;
    scroller.scrollTop+=article.getBoundingClientRect().top-scroller.getBoundingClientRect().top-8;
    meter();
  }
  function focus(flag) {
    const offset=article.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
    focused=!!flag&&modeIsPaper()&&!!view;
    document.body.classList.toggle('just-read',focused);
    $('readFocus').textContent=focused?'집중 종료':'집중 읽기';
    $('readFocus').setAttribute('aria-pressed',String(focused));
    scroller.scrollTop+=article.getBoundingClientRect().top-scroller.getBoundingClientRect().top-offset;
    meter();
  }
  function read(ep){
    view=ep;
    $('readControls').hidden=false;$('readMeter').hidden=false;
    document.body.classList.add('with-text');shelf.hidden=true;shelf.replaceChildren();
    if(modeIsPaper()&&!batchState.running)goRead();
    else scroller.scrollTop=0;
  }
  function home(){
    view=null;focus(false);$('readControls').hidden=true;$('readMeter').hidden=true;
    document.body.classList.remove('with-text');recent();
  }
  function mode(name) {
    const background=name==='bg';
    document.body.classList.toggle('remote-view',background);
    document.querySelectorAll('.env-mode-btn').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.envMode===name)));
    $('paperHeading').textContent=background?'백그라운드 번역':'작품 번역';
    $('paperEyebrow').textContent=background?'GITHUB ACTIONS':'日本語　→　한국어';
    if(!currentEpisode)home();
    recent();
    scroller.scrollTop=0;
  }
  const groups=[];
  function fold(el,caption){
    if(!el||el.closest('details'))return;
    const d=document.createElement('details');
    d.className='paper-options';
    d.append(node('summary',caption));el.before(d);d.append(el);
    d.open=!modeIsPaper();groups.push(d);
  }
  function design(name){
    focus(false);
    for(const d of groups)d.open=name!=='paper';
    recent();
    if(name==='paper')meter();
  }
  $('backDesk').onclick=()=>{focus(false);scroller.scrollTop=0;};
  $('readFocus').onclick=()=>focus(!focused);
  document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&focused)focus(false);});
  scroller.addEventListener('scroll',meter,{passive:true});
  window.addEventListener('resize',meter);
  new ResizeObserver(meter).observe(article);
  new MutationObserver(()=>{if(!view)recent();}).observe($('batchPanel'),{attributes:true,attributeFilter:['style']});
  new MutationObserver(()=>{if(!view&&!$('historyModal').classList.contains('open'))recent();}).observe($('historyModal'),{attributes:true,attributeFilter:['class']});
  $('urlInput').setAttribute('aria-label','로컬 번역 작품 주소');
  $('bgWorkUrlInput').setAttribute('aria-label','백그라운드 번역 작품 주소');
  $('statusText').setAttribute('role','status');
  $('translateAllBtn').title='작품 목차를 먼저 확인하고 번역할 회차 고르기';
  $('bgOpenSettingsShortcutBtn').textContent='연결 설정';
  $('localOfflineBadge').title='차단된 문단은 기기 번역으로 보완합니다.';
  $('bgCheckTocBtn').textContent='화수 고르기';
  $('bgWorkUrlInput').parentElement.classList.add('bg-address');
  $('bgStartEpInput').parentElement.parentElement.classList.add('bg-numbers');
  const configBox=$('bgSyncedSummary').parentElement;
  configBox.classList.add('bg-summary');
  fold(configBox,'번역 설정 · 목차 구조 · 최적화');
  $('bgForceRetrans').closest('label').classList.add('force-label');
  $('bgStartBtn').parentElement.classList.add('bg-launch');
  $('batchWorkTitle').closest('.batch-row').classList.add('book-info');
  $('exportTxtBtn').parentElement.classList.add('formats');
  document.addEventListener('DOMContentLoaded',()=>{
    mode(window.__appEnvMode||'local');
    const wait=new MutationObserver(()=>{
      if($('bgRetryOptsPanel')){fold($('bgRetryOptsPanel'),'재시도와 병렬 번역 설정');wait.disconnect();}
    });
    if($('bgRetryOptsPanel'))fold($('bgRetryOptsPanel'),'재시도와 병렬 번역 설정');
    else wait.observe($('bgPanel'),{subtree:true,childList:true});
  });
  return {read,home,design,mode,busy};
})();
