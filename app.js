// ════════════════════════════════════════════════════
//  ⚙️  Supabase 설정
// ════════════════════════════════════════════════════
const SUPABASE_URL      = 'https://uvkhjulyccytzeilykum.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV2a2hqdWx5Y2N5dHplaWx5a3VtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0NTQ5NzQsImV4cCI6MjA5MjAzMDk3NH0.AXb-AyKGhmJq_SvEMqFza47qegiTndwXH0ajU40kWiE';
// ════════════════════════════════════════════════════

const OFFLINE = SUPABASE_URL.includes('여기에');
const sb = OFFLINE ? null : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ══════════════════════════════════════════════════
//  전역 상태
// ══════════════════════════════════════════════════
let cu         = null;
let curY       = new Date().getFullYear();
let curM       = new Date().getMonth();   // 0-based
let calView    = 'mine';
let filterType = '';
let notifOn    = true;

// ★ 누적 근무표 캐시: 모든 월을 메모리에 보관
//   allSchedules[year][month] = { "이름": { "날짜": "유형" } }
let allSchedules = {};   // { 2026: { 5: {...}, 6: {...} }, 2025: {...} }

// 현재 보고 있는 월의 근무 데이터 (편의 참조)
function getMonthData(y, m) { return allSchedules[y]?.[m] || {}; }
function curData()          { return getMonthData(curY, curM + 1); }
function curNames()         { return Object.keys(curData()); }

let allMembers    = [];
let notices       = [];
let feedPosts     = [];
let shiftComments = {};   // { "Y-M-D": [comments] }
let commentLikes  = {};
let modalDate     = null;
let parsedExcel   = null;
let channels      = [];

// 검색 상태
let searchName   = '';   // 이름 검색 대상
let myShiftYear  = new Date().getFullYear();
let myShiftMonth = new Date().getMonth() + 1;  // 1-based

// ── 근무 유형 색상 팔레트 ─────────────────────────
const PALETTE = [
  { bg:'#dbeafe', text:'#1e40af', dot:'#2563eb', border:'#93c5fd' },
  { bg:'#dcfce7', text:'#15803d', dot:'#16a34a', border:'#86efac' },
  { bg:'#fef3c7', text:'#92400e', dot:'#d97706', border:'#fcd34d' },
  { bg:'#ffe4e6', text:'#9f1239', dot:'#e11d48', border:'#fda4af' },
  { bg:'#f3e8ff', text:'#6b21a8', dot:'#9333ea', border:'#d8b4fe' },
  { bg:'#ffedd5', text:'#9a3412', dot:'#ea580c', border:'#fdba74' },
  { bg:'#cffafe', text:'#155e75', dot:'#0891b2', border:'#67e8f9' },
  { bg:'#fce7f3', text:'#9d174d', dot:'#db2777', border:'#f9a8d4' },
  { bg:'#ecfdf5', text:'#065f46', dot:'#059669', border:'#6ee7b7' },
  { bg:'#f8fafc', text:'#334155', dot:'#64748b', border:'#cbd5e1' },
];
let typeColorMap = {};

function assignColors(types) {
  let idx = Object.keys(typeColorMap).length;
  types.forEach(t => { if (!typeColorMap[t]) { typeColorMap[t] = PALETTE[idx++ % PALETTE.length]; } });
}
function tc(type) { return typeColorMap[type] || PALETTE[9]; }

// 전체 캐시에서 유형 추출
function allTypes() {
  const s = new Set();
  Object.values(allSchedules).forEach(ym =>
    Object.values(ym).forEach(d =>
      Object.values(d).forEach(w => Object.values(w).forEach(t => s.add(t)))
    )
  );
  return [...s];
}
function monthTypes(y, m) {
  const s = new Set();
  const d = getMonthData(y, m);
  Object.values(d).forEach(wd => Object.values(wd).forEach(t => s.add(t)));
  return [...s];
}

// ══════════════════════════════════════════════════
//  초기화
// ══════════════════════════════════════════════════
window.addEventListener('DOMContentLoaded', async () => {
  const raw = localStorage.getItem('ws_session');
  if (raw) {
    try {
      const s = JSON.parse(raw);
      if (await attemptLogin(s.name, s.phone, s.birth, true)) return;
    } catch { /**/ }
    localStorage.removeItem('ws_session');
  }
  hide('loading'); showScreen('login-screen');
});

// ══════════════════════════════════════════════════
//  인증
// ══════════════════════════════════════════════════
async function attemptLogin(name, phone, birth, silent = false) {
  try {
    let user = null;
    if (OFFLINE) {
      if (name === '김동권' && phone === '0932' && birth === '890726') {
        user = { id:1, name:'김동권', phone:'0932', birth:'890726', role:'admin', status:'approved', memo:'', created_at:new Date().toISOString() };
        allMembers = [user];
        initOfflineSampleData();
      }
    } else {
      const { data } = await sb.from('app_users').select('*')
        .eq('name',name).eq('phone',phone).eq('birth',birth).maybeSingle();
      user = data;
      if (user) await loadAll();
    }
    if (!user) { if (!silent) showErr($('l-err'),'이름, 연락처, 생년월일을 다시 확인해주세요.'); return false; }
    if (user.status==='pending') {
      if (!silent) {
        const inSched = Object.values(allSchedules[curY]||{}).some(d=>Object.keys(d).includes(name));
        showErr($('l-err'), inSched
          ? `승인 대기 중입니다. 근무표에 '${name}'님의 일정이 있습니다.`
          : '관리자 승인 대기 중입니다.');
      }
      return false;
    }
    if (user.status==='rejected') { if (!silent) showErr($('l-err'),'가입이 거절되었습니다. 관리자에게 문의하세요.'); return false; }
    cu = user;
    localStorage.setItem('ws_session', JSON.stringify({ name, phone, birth }));
    hide('loading');
    enterApp();
    return true;
  } catch (e) { console.error(e); if (!silent) showErr($('l-err'),'연결 오류: '+e.message); return false; }
}

function initOfflineSampleData() {
  // 오프라인 테스트: 3개월치 샘플
  allSchedules = {
    2026: {
      3: { '이미영':{'2':'[금요]설교','10':'[오전]사회'}, '박지훈':{'5':'[새벽]설교','20':'[수요]설교'} },
      4: { '이미영':{'3':'[저녁]기도','15':'[금요]자막'}, '박지훈':{'8':'[오전]사회','22':'[새벽]설교'}, '최수연':{'1':'[금요]영상','18':'[수요]설교'} },
      5: { '김동권':{'6':'[오전]자막','17':'[새벽]설교','24':'[저녁]기도'}, '이미영':{'2':'[금요]기도','10':'[수요]설교','25':'[오전]사회'}, '박지훈':{'5':'[새벽]설교','13':'[금요]영상','28':'[저녁]설교'}, '최수연':{'4':'[오전]사회','16':'[금요]자막','30':'[수요]설교'} },
    }
  };
  // 색상 배정
  const types = new Set();
  Object.values(allSchedules).forEach(ym=>Object.values(ym).forEach(d=>Object.values(d).forEach(w=>Object.values(w).forEach(t=>types.add(t)))));
  assignColors([...types]);
}

async function doLogin() {
  const name=val('l-name'), phone=val('l-phone'), birth=val('l-pw');
  $('l-err').style.display='none';
  if (!name||!phone||!birth) return showErr($('l-err'),'모든 항목을 입력해주세요.');
  const btn=$('login-btn'); btn.textContent='로그인 중...'; btn.disabled=true;
  await attemptLogin(name, phone, birth);
  btn.textContent='로그인'; btn.disabled=false;
}

async function doRegister() {
  const name=val('r-name'), phone=val('r-phone'), birth=val('r-pw');
  const errEl=$('r-err'), okEl=$('r-ok');
  errEl.style.display='none'; okEl.style.display='none';
  if (!name||!phone||!birth)   return showErr(errEl,'모든 항목을 입력해주세요.');
  if (!/^\d{4}$/.test(phone))  return showErr(errEl,'연락처는 숫자 4자리로 입력해주세요.');
  if (!/^\d{6}$/.test(birth))  return showErr(errEl,'생년월일은 숫자 6자리로 입력해주세요.');
  if (!OFFLINE) {
    const {data:ex}=await sb.from('app_users').select('id').eq('name',name).eq('phone',phone).maybeSingle();
    if (ex) return showErr(errEl,'이미 가입된 계정입니다.');
    const {error}=await sb.from('app_users').insert({name,phone,birth,role:'employee',status:'pending'});
    if (error) return showErr(errEl,'오류가 발생했습니다. 다시 시도해주세요.');
  }
  const inSched = Object.values(allSchedules[curY]||{}).some(d=>Object.keys(d).includes(name));
  let msg=`'${name}'님의 가입 신청이 완료되었습니다.`;
  if (inSched) msg+=` 근무표에 '${name}'님의 일정이 있습니다. 관리자 승인 후 바로 확인하실 수 있습니다.`;
  else msg+=' 관리자 승인 후 로그인 가능합니다.';
  okEl.textContent=msg; okEl.style.display='block';
  ['r-name','r-phone','r-pw'].forEach(id=>$(id).value='');
}

function doLogout() {
  cu=null; localStorage.removeItem('ws_session');
  channels.forEach(c=>sb?.removeChannel(c)); channels=[];
  allMembers=[]; allSchedules={}; notices=[]; feedPosts=[];
  shiftComments={}; commentLikes={}; typeColorMap={}; filterType='';
  showScreen('login-screen'); showLoginCard();
  ['l-name','l-phone','l-pw'].forEach(id=>$(id).value='');
  $('l-err').style.display='none';
}

function showLoginCard(){$('reg-card').style.display='none';$('login-card').style.display='block';}
function showRegCard(){$('login-card').style.display='none';$('reg-card').style.display='block';}

// ══════════════════════════════════════════════════
//  앱 진입
// ══════════════════════════════════════════════════
function enterApp() {
  showScreen('main-screen');
  $('hdr-name').textContent=cu.name; $('hdr-avatar').textContent=cu.name[0];
  $('btn-admin').style.display=isAdmin()?'flex':'none';
  assignColors(allTypes());
  renderCalendar();
  renderNotices();
  if (isAdmin()) renderAdmin();
  subscribeRealtime();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if ('Notification' in window && Notification.permission==='default') Notification.requestPermission();
}

function isAdmin() { return cu?.role==='admin'||cu?.role==='superadmin'; }

// ══════════════════════════════════════════════════
//  실시간 구독
// ══════════════════════════════════════════════════
function subscribeRealtime() {
  if (OFFLINE) return;
  channels.forEach(c=>sb.removeChannel(c)); channels=[];

  channels.push(sb.channel('rt_users')
    .on('postgres_changes',{event:'*',schema:'public',table:'app_users'},async()=>{
      const{data}=await sb.from('app_users').select('*');
      if(data){allMembers=data.filter(u=>u.status==='approved');window._pending=data.filter(u=>u.status==='pending');}
      if(isAdmin()){renderAdmin();updatePendingBadge();}
    }).subscribe());

  // ★ 근무표 변경: 해당 연월 캐시만 업데이트
  channels.push(sb.channel('rt_schedules')
    .on('postgres_changes',{event:'*',schema:'public',table:'schedules'},payload=>{
      const row=payload.new;
      if (!allSchedules[row.year]) allSchedules[row.year]={};
      allSchedules[row.year][row.month]=row.data||{};
      assignColors(allTypes());
      if (row.year===curY&&row.month===curM+1) { filterType=''; renderCalendar(); }
      if ($('tab-myshift').style.display!=='none') renderMyShift();
      if ($('tab-search').style.display!=='none')  renderSearchResult();
      if (isAdmin()&&$('tab-admin').style.display!=='none') buildSchedPreview();
      showToastMsg(`${row.year}년 ${row.month}월 근무표가 업데이트되었습니다.`);
    }).subscribe());

  channels.push(sb.channel('rt_comments')
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'shift_comments'},payload=>{
      const row=payload.new;
      const author=allMembers.find(u=>u.id===row.user_id);
      const key=`${row.year}-${row.month}-${row.day}`;
      if(!shiftComments[key]) shiftComments[key]=[];
      if(!shiftComments[key].find(c=>c.id===row.id)){
        shiftComments[key].push({...row,author_name:author?.name||'알 수 없음'});
        if(!commentLikes[row.id]) commentLikes[row.id]=new Set();
      }
      if(row.year===curY&&row.month===curM+1) renderCalendar();
      if(modalDate?.year===row.year&&modalDate?.month===row.month&&modalDate?.day===row.day) renderDayModal();
      if(row.user_id!==cu.id) pushNotify(`${author?.name||'누군가'}님의 댓글`,`${row.month}월 ${row.day}일: ${row.content}`);
    }).subscribe());

  channels.push(sb.channel('rt_notices')
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'notices'},payload=>{
      const n={...payload.new,is_unread:true};
      if(!notices.find(x=>x.id===n.id)){notices.unshift(n);renderNotices();updateNoticeBadge();pushNotify(`새 공지: ${n.title}`,n.body);}
    }).subscribe());

  channels.push(sb.channel('rt_feeds')
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'feed_posts'},payload=>{
      const idx=feedPosts.findIndex(p=>p.id===payload.new.id);
      if(idx>=0) feedPosts[idx]={...feedPosts[idx],...payload.new};
      if($('tab-feed').style.display!=='none') renderMyFeed();
      if(isAdmin()&&$('tab-admin').style.display!=='none') renderAdminFeed();
      if(payload.new.admin_reply&&payload.new.user_id===cu.id) pushNotify('관리자 답변 도착',payload.new.admin_reply);
    }).subscribe());
}

function pushNotify(title,body){
  if(!('Notification'in window)||Notification.permission!=='granted') return;
  try{new Notification(title,{body,icon:'icon-192.png'});}catch{}
}

// ══════════════════════════════════════════════════
//  탭 전환
// ══════════════════════════════════════════════════
function switchTab(tab, btn) {
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  ['cal','myshift','search','notice','feed','admin'].forEach(t=>
    $(`tab-${t}`).style.display=t===tab?'block':'none'
  );
  const titles={cal:'근무표',myshift:'내 근무',search:'근무 검색',notice:'공지사항',feed:'소통',admin:'관리자'};
  $('hdr-title').textContent=titles[tab]||tab;
  if(tab==='myshift') { myShiftYear=curY; myShiftMonth=curM+1; renderMyShift(); }
  if(tab==='search')  { renderSearchFilters(); renderSearchResult(); }
  if(tab==='notice')  clearNoticeBadge();
  if(tab==='feed')    renderMyFeed();
  if(tab==='admin')   renderAdmin();
}

// ══════════════════════════════════════════════════
//  캘린더
// ══════════════════════════════════════════════════
function setView(v){calView=v;filterType='';$('view-mine').classList.toggle('active',v==='mine');$('view-all').classList.toggle('active',v==='all');renderCalendar();}
function setFilter(type){filterType=filterType===type?'':type;renderCalendar();}

function changeMonth(d){
  curM+=d;if(curM>11){curM=0;curY++;}if(curM<0){curM=11;curY--;}
  filterType='';
  // 이미 캐시에 있으면 그냥 렌더, 없으면 DB 로드
  if(!OFFLINE&&!allSchedules[curY]?.[curM+1]){
    loadMonthSchedule(curY,curM+1).then(()=>{assignColors(allTypes());renderCalendar();});
  } else renderCalendar();
}

async function loadMonthSchedule(y,m){
  const{data}=await sb.from('schedules').select('data').eq('year',y).eq('month',m).maybeSingle();
  if(!allSchedules[y]) allSchedules[y]={};
  allSchedules[y][m]=data?.data||{};
}

function renderLegend(){
  const el=$('cal-legend'); if(!el) return;
  const types=monthTypes(curY,curM+1);
  if(!types.length){el.innerHTML='';return;}
  el.innerHTML=`<div class="legend-wrap">
    <button class="legend-btn${filterType===''?' active':''}" onclick="setFilter('')" style="background:#f0f0ea;color:#666;border-color:#ddd">전체</button>
    ${types.map(t=>{const c=tc(t);return`<button class="legend-btn${filterType===t?' active':''}" onclick="setFilter('${esc(t)}')" style="background:${c.bg};color:${c.text};border-color:${c.border}"><span class="legend-dot" style="background:${c.dot}"></span>${t}</button>`;}).join('')}
  </div>`;
}

function renderCalendar(){
  const DN=['일','월','화','수','목','금','토'];
  const MN=['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  const fd=new Date(curY,curM,1).getDay();
  const dim=new Date(curY,curM+1,0).getDate();
  const now=new Date();
  const d=curData();
  const names=Object.keys(d);
  const myRaw=isAdmin()?{}:(d[cu.name]||{});
  const myDays=new Set(Object.keys(myRaw).map(Number).filter(n=>!isNaN(n)));

  $('month-label').textContent=`${curY}년 ${MN[curM]}`;

  // 전체 근무자 맵
  const allMap={};
  names.forEach((name,idx)=>{
    const wd=d[name]||{};
    Object.entries(wd).forEach(([dayStr,type])=>{
      const dn=parseInt(dayStr); if(isNaN(dn)||dn<1||dn>31) return;
      if(!allMap[dn]) allMap[dn]=[];
      allMap[dn].push({name,type,c:tc(type)});
    });
  });

  // 필터
  const fm={};
  if(filterType){Object.entries(allMap).forEach(([d,ws])=>{const fw=ws.filter(w=>w.type===filterType);if(fw.length)fm[parseInt(d)]=fw;});}
  else Object.assign(fm,allMap);
  const fmMy=new Set();
  if(filterType){myDays.forEach(d=>{if(myRaw[String(d)]===filterType)fmMy.add(d);});}
  else myDays.forEach(d=>fmMy.add(d));

  let html=DN.map(d=>`<div class="cal-head">${d}</div>`).join('');
  for(let i=0;i<fd;i++) html+=`<div class="cal-cell empty"></div>`;

  for(let d=1;d<=dim;d++){
    const isMy=myDays.has(d);
    const isMyF=fmMy.has(d);
    const isToday=now.getFullYear()===curY&&now.getMonth()===curM&&now.getDate()===d;
    const dow=new Date(curY,curM,d).getDay();
    const key=`${curY}-${curM+1}-${d}`;
    const cmtCnt=(shiftComments[key]||[]).length;
    const myType=myRaw[String(d)]||'';
    const myC=myType?tc(myType):null;
    const workers=fm[d]||[];
    const dimmed=(filterType&&!isMyF&&calView==='mine'&&!isAdmin())||(filterType&&!workers.length&&(calView==='all'||isAdmin()));
    let cls='cal-cell'+(dow===0?' sun':'')+(dow===6?' sat':'')+(isToday?' today':'')+(dimmed?' dimmed':'');
    let style='';
    if(isMy&&calView==='mine'&&!isAdmin()&&myC) style=`style="background:${myC.bg};border-color:${myC.border}"`;
    let dots='';
    if((calView==='all'||isAdmin())&&workers.length){
      dots=`<div class="shift-dots">${workers.slice(0,5).map(w=>`<div class="shift-dot" style="background:${w.c.dot}" title="${w.name}: ${w.type}"></div>`).join('')}${workers.length>5?`<span class="more-dot">+${workers.length-5}</span>`:''}</div>`;
    }
    const typeTip=myType&&!isAdmin()&&calView==='mine'&&myC?`<div class="type-tip" style="color:${myC.text}">${myType.replace(/[\[\]]/g,'').slice(0,4)}</div>`:'';
    const cmt=cmtCnt?`<div class="cmt-indicator">${cmtCnt}</div>`:'';
    const myDot=isMy&&!isAdmin()?`<span class="my-dot" style="background:${myC?.dot||'#185FA5'}"></span>`:'';
    html+=`<div class="${cls}" ${style} onclick="openDayModal(${d})"><div class="day-num-wrap"><span class="day-num">${d}</span>${myDot}</div>${typeTip}${dots}${cmt}</div>`;
  }
  $('cal-grid').innerHTML=html;
  renderLegend();
  renderShiftList(dim,MN,DN,myDays,myRaw,fm,allMap,isAdmin());
}

function renderShiftList(dim,MN,DN,myDays,myRaw,fm,allMap,admin){
  const el=$('shift-list');
  const makeChips=ws=>ws.map(w=>{const c=w.c;return`<span class="worker-chip" style="background:${c.bg};color:${c.text};border:1px solid ${c.border}">${w.name} <span class="chip-type">${w.type}</span></span>`;}).join('');
  if(admin||calView==='all'){
    let html=`<div class="list-section-title">${filterType?`'${filterType}' 근무`:''} 이번 달 전체</div>`;
    let any=false;
    for(let d=1;d<=dim;d++){const ws=fm[d]||[];if(!ws.length)continue;any=true;const key=`${curY}-${curM+1}-${d}`;const cc=(shiftComments[key]||[]).length;html+=`<div class="list-card${isPast(d)?' past':''}" onclick="openDayModal(${d})"><div class="list-card-header"><span class="list-date">${MN[curM]} ${d}일 <span class="list-dow">${DN[new Date(curY,curM,d).getDay()]}</span></span><div style="display:flex;gap:6px;align-items:center">${cc?`<span class="cmt-cnt">${cc}개 댓글</span>`:''}<span class="worker-cnt">${ws.length}명</span></div></div><div class="worker-chips">${makeChips(ws)}</div></div>`;}
    if(!any)html+=`<p class="empty-state">${filterType?`'${filterType}' 근무자가 없습니다`:'근무 일정이 없습니다. 엑셀을 업로드해주세요.'}</p>`;
    el.innerHTML=html;return;
  }
  const arr=[...myDays].filter(d=>!filterType||myRaw[String(d)]===filterType).sort((a,b)=>a-b);
  if(!arr.length){el.innerHTML=`<p class="empty-state">${filterType?`'${filterType}' 근무일이 없습니다`:'이번 달 등록된 근무일이 없습니다.'}</p>`;return;}
  let html=`<div class="list-section-title">${filterType?`'${filterType}' `:''} 근무일 (${arr.length}일)</div>`;
  html+=arr.map(d=>{const type=myRaw[String(d)]||'';const c=type?tc(type):null;const key=`${curY}-${curM+1}-${d}`;const cc=(shiftComments[key]||[]).length;return`<div class="list-card${isPast(d)?' past':''}" onclick="openDayModal(${d})"><div class="list-card-header"><span class="list-date">${MN[curM]} ${d}일 <span class="list-dow">${DN[new Date(curY,curM,d).getDay()]}</span></span><div style="display:flex;gap:6px;align-items:center">${cc?`<span class="cmt-cnt">${cc}개 댓글</span>`:''}${type&&c?`<span class="duty-badge" style="background:${c.bg};color:${c.text};border:1px solid ${c.border}">${type}</span>`:''}</div></div></div>`;}).join('');
  html+=`<div class="notif-row" onclick="toggleNotif()"><div class="toggle${notifOn?' on':''}"></div><span>근무일 전날 알림 <b>${notifOn?'켜짐':'꺼짐'}</b></span></div>`;
  el.innerHTML=html;
}

function toggleNotif(){notifOn=!notifOn;renderCalendar();}
function isPast(d){const n=new Date();return(curY<n.getFullYear())||(curY===n.getFullYear()&&curM<n.getMonth())||(curY===n.getFullYear()&&curM===n.getMonth()&&d<n.getDate());}

// ══════════════════════════════════════════════════
//  날짜 모달
// ══════════════════════════════════════════════════
function openDayModal(day){
  const DN=['일','월','화','수','목','금','토'];
  const MN=['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  modalDate={year:curY,month:curM+1,day};
  $('modal-title').textContent=`${MN[curM]} ${day}일 (${DN[new Date(curY,curM,day).getDay()]})`;
  $('comment-modal').style.display='flex';
  renderDayModal();
}

function renderDayModal(){
  if(!modalDate) return;
  const{year,month,day}=modalDate;
  const key=`${year}-${month}-${day}`;
  const d=getMonthData(year,month);
  const workers=Object.keys(d).filter(n=>d[n][String(day)]).map(n=>({name:n,type:d[n][String(day)]}));
  let wHtml=`<div class="modal-section"><div class="modal-section-title">이 날 근무자</div>`;
  wHtml+=workers.length?workers.map(w=>{const c=tc(w.type);return`<div class="day-worker-row"><div style="display:flex;align-items:center;gap:9px"><div class="worker-av" style="background:${c.bg};color:${c.text}">${w.name[0]}</div><span class="worker-nm">${w.name}</span></div><span class="duty-badge" style="background:${c.bg};color:${c.text};border:1px solid ${c.border}">${w.type}</span></div>`;}).join(''):`<p class="empty-state" style="padding:10px 0">근무자가 없습니다</p>`;
  wHtml+='</div>';
  const cmts=shiftComments[key]||[];
  let cHtml=`<div class="modal-section"><div class="modal-section-title">댓글 (${cmts.length})</div>`;
  cHtml+=cmts.length?cmts.map(c=>{const lk=commentLikes[c.id]||new Set();const liked=lk.has(cu.id);return`<div class="comment-item"><div class="comment-header"><span class="comment-author">${c.author_name}</span><span class="comment-time">${fmtDate(c.created_at)}</span></div><div class="comment-text">${esc(c.content)}</div><div class="comment-actions"><button class="like-btn${liked?' liked':''}" onclick="toggleLike(${c.id})"><svg width="12" height="12" viewBox="0 0 12 12" fill="${liked?'#e74c3c':'none'}"><path d="M6 10.5C6 10.5 1 7.5 1 4a2.5 2.5 0 015 0 2.5 2.5 0 015 0c0 3.5-5 6.5-5 6.5z" stroke="${liked?'#e74c3c':'#bbb'}" stroke-width="1.2"/></svg>${lk.size||''}</button>${isAdmin()||c.user_id===cu.id?`<button class="del-btn" onclick="deleteComment('${key}',${c.id})">삭제</button>`:''}</div></div>`;}).join(''):`<p class="empty-state" style="padding:10px 0">첫 댓글을 남겨보세요</p>`;
  cHtml+='</div>';
  $('modal-body').innerHTML=wHtml+cHtml;
}

function closeModalById(id){$(id).style.display='none';if(id==='comment-modal')modalDate=null;}
function closeBgModal(e,id){if(e.target===$(id))closeModalById(id);}

async function submitComment(){
  const txt=$('comment-input').value.trim();
  if(!txt||!modalDate) return;
  const key=`${modalDate.year}-${modalDate.month}-${modalDate.day}`;
  const cmt={id:Date.now(),author_name:cu.name,user_id:cu.id,content:txt,created_at:new Date().toISOString(),...modalDate};
  if(!OFFLINE){const{data}=await sb.from('shift_comments').insert({user_id:cu.id,...modalDate,content:txt}).select('*').single();if(data){cmt.id=data.id;cmt.created_at=data.created_at;}}
  else{if(!shiftComments[key])shiftComments[key]=[];shiftComments[key].push(cmt);if(!commentLikes[cmt.id])commentLikes[cmt.id]=new Set();renderDayModal();renderCalendar();}
  $('comment-input').value='';
}
function toggleLike(commentId){if(!commentLikes[commentId])commentLikes[commentId]=new Set();const s=commentLikes[commentId];s.has(cu.id)?s.delete(cu.id):s.add(cu.id);if(!OFFLINE)s.has(cu.id)?sb.from('comment_likes').upsert({comment_id:commentId,user_id:cu.id}):sb.from('comment_likes').delete().eq('comment_id',commentId).eq('user_id',cu.id);renderDayModal();}
function deleteComment(key,commentId){if(!confirm('댓글을 삭제하시겠습니까?'))return;shiftComments[key]=(shiftComments[key]||[]).filter(c=>c.id!==commentId);if(!OFFLINE)sb.from('shift_comments').delete().eq('id',commentId);renderDayModal();renderCalendar();}

// ══════════════════════════════════════════════════
//  내 근무 탭 — 월별 선택 + 근무형태별 통계
// ══════════════════════════════════════════════════
function renderMyShift(){
  const el=$('myshift-content');
  if(isAdmin()){el.innerHTML='<p class="empty-state">관리자 계정에는 근무 일정이 없습니다.</p>';return;}

  // 내가 근무한 전체 월 목록
  const availMonths=[];
  Object.entries(allSchedules).forEach(([y,ym])=>{
    Object.entries(ym).forEach(([m,d])=>{if(d[cu.name])availMonths.push({y:parseInt(y),m:parseInt(m)});});
  });
  availMonths.sort((a,b)=>a.y!==b.y?b.y-a.y:b.m-a.m);

  if(!availMonths.length){
    el.innerHTML='<p class="empty-state">등록된 근무 기록이 없습니다.</p>';return;
  }

  // 선택된 월이 없으면 가장 최근 월로
  if(!availMonths.find(x=>x.y===myShiftYear&&x.m===myShiftMonth)){
    myShiftYear=availMonths[0].y; myShiftMonth=availMonths[0].m;
  }

  const MN=['','1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  const DN=['일','월','화','수','목','금','토'];

  // 월 선택 탭
  const monthTabs=availMonths.map(x=>`<button class="month-tab-btn${x.y===myShiftYear&&x.m===myShiftMonth?' active':''}" onclick="selectMyShiftMonth(${x.y},${x.m})">${x.y}년 ${MN[x.m]}</button>`).join('');

  const myRaw=getMonthData(myShiftYear,myShiftMonth)[cu.name]||{};
  const myDays=Object.keys(myRaw).map(Number).sort((a,b)=>a-b);
  const now=new Date();
  const total=myDays.length;
  const remaining=myDays.filter(d=>!isPastForMonth(myShiftYear,myShiftMonth-1,d)).length;

  // 근무형태별 통계
  const typeCount={};
  myDays.forEach(d=>{const t=myRaw[String(d)];if(t)typeCount[t]=(typeCount[t]||0)+1;});

  // 전체 기간 누적 통계
  const cumTypeCount={};
  availMonths.forEach(({y,m})=>{
    const raw=getMonthData(y,m)[cu.name]||{};
    Object.values(raw).forEach(t=>{cumTypeCount[t]=(cumTypeCount[t]||0)+1;});
  });
  const cumTotal=Object.values(cumTypeCount).reduce((a,b)=>a+b,0);

  let html=`
    <div class="my-header-card">
      <div class="my-name-badge">${cu.name}</div>
      <div class="search-stats">
        <div class="stat-item"><div class="stat-num">${cumTotal}</div><div class="stat-label">전체 근무</div></div>
        <div class="stat-divider"></div>
        <div class="stat-item"><div class="stat-num">${availMonths.length}</div><div class="stat-label">근무 개월</div></div>
        <div class="stat-divider"></div>
        <div class="stat-item"><div class="stat-num" style="color:#185FA5">${remaining}</div><div class="stat-label">이번 달 남음</div></div>
      </div>
    </div>

    <!-- 전체 누적 근무형태 통계 -->
    <div class="stat-section-card">
      <div class="stat-section-title">전체 기간 근무형태별 누적</div>
      <div class="type-stat-grid">
        ${Object.entries(cumTypeCount).sort((a,b)=>b[1]-a[1]).map(([type,cnt])=>{
          const c=tc(type);
          return`<div class="type-stat-block" style="background:${c.bg};border:1px solid ${c.border}">
            <div class="type-stat-name" style="color:${c.text}">${type}</div>
            <div class="type-stat-big" style="color:${c.dot}">${cnt}</div>
            <div class="type-stat-sub" style="color:${c.text}">회</div>
          </div>`;
        }).join('')}
      </div>
    </div>

    <!-- 월 선택 -->
    <div class="list-section-title">월 선택</div>
    <div class="month-tabs">${monthTabs}</div>

    <!-- 선택 월 상세 -->
    <div class="stat-section-card" style="margin-top:10px">
      <div class="stat-section-title">${myShiftYear}년 ${MN[myShiftMonth]} 근무현황</div>
      ${Object.keys(typeCount).length?`
        <div class="type-stat-grid" style="margin-bottom:12px">
          ${Object.entries(typeCount).map(([type,cnt])=>{const c=tc(type);return`<div class="type-stat-block" style="background:${c.bg};border:1px solid ${c.border}"><div class="type-stat-name" style="color:${c.text}">${type}</div><div class="type-stat-big" style="color:${c.dot}">${cnt}</div><div class="type-stat-sub" style="color:${c.text}">회</div></div>`;}).join('')}
        </div>`:''}
      ${myDays.length?myDays.map(d=>{
        const type=myRaw[String(d)]||'';const c=type?tc(type):null;
        const dow=new Date(myShiftYear,myShiftMonth-1,d).getDay();
        const key=`${myShiftYear}-${myShiftMonth}-${d}`;
        const cc=(shiftComments[key]||[]).length;
        const isToday=now.getFullYear()===myShiftYear&&now.getMonth()===myShiftMonth-1&&now.getDate()===d;
        const past=isPastForMonth(myShiftYear,myShiftMonth-1,d)&&!isToday;
        return`<div class="search-card${isToday?' today-card':past?' past-card':''}" ${type&&c?`style="border-left:4px solid ${c.dot}"`:''} onclick="viewDayInCalendar(${myShiftYear},${myShiftMonth-1},${d})">
          <div class="search-card-left">
            <div class="search-day-num${isToday?' today-num':''}" ${c?`style="color:${c.dot}"`:''}>${d}</div>
            <div><div class="search-dow">${DN[dow]}요일${isToday?` <span class="today-label">오늘</span>`:''}</div>
              ${type&&c?`<span class="duty-badge" style="background:${c.bg};color:${c.text};border:1px solid ${c.border}">${type}</span>`:''}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            ${cc?`<span class="cmt-cnt">${cc}개 댓글</span>`:''}
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style="color:#ddd"><path d="M5 3l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          </div>
        </div>`;
      }).join(''):'<p class="empty-state">이 달에 근무 일정이 없습니다.</p>'}
    </div>`;
  el.innerHTML=html;
}

function selectMyShiftMonth(y,m){myShiftYear=y;myShiftMonth=m;renderMyShift();}
function isPastForMonth(y,m,d){const n=new Date();return(y<n.getFullYear())||(y===n.getFullYear()&&m<n.getMonth())||(y===n.getFullYear()&&m===n.getMonth()&&d<n.getDate());}

function viewDayInCalendar(y,m0,d){
  // 해당 달로 이동 후 날짜 모달 열기
  curY=y; curM=m0;
  switchTab('cal',$('btn-cal'));
  renderCalendar();
  setTimeout(()=>openDayModal(d),100);
}

// ══════════════════════════════════════════════════
//  이름/월별 검색 탭
// ══════════════════════════════════════════════════
// 검색 상태
let srchName='';
let srchYear=new Date().getFullYear();
let srchMonth=0; // 0=전체

function renderSearchFilters(){
  // 연도 목록
  const years=[...new Set(Object.keys(allSchedules).map(Number))].sort((a,b)=>b-a);
  // 전체 이름 목록
  const allNames=new Set();
  Object.values(allSchedules).forEach(ym=>Object.values(ym).forEach(d=>Object.keys(d).forEach(n=>allNames.add(n))));
  const names=[...allNames].sort();

  $('search-filters').innerHTML=`
    <div class="filter-row">
      <div class="filter-label">연도</div>
      <div class="filter-chips">
        <button class="filter-chip${srchYear===0?' active':''}" onclick="setSrchYear(0)">전체</button>
        ${years.map(y=>`<button class="filter-chip${srchYear===y?' active':''}" onclick="setSrchYear(${y})">${y}년</button>`).join('')}
      </div>
    </div>
    <div class="filter-row">
      <div class="filter-label">월</div>
      <div class="filter-chips">
        <button class="filter-chip${srchMonth===0?' active':''}" onclick="setSrchMonth(0)">전체</button>
        ${[1,2,3,4,5,6,7,8,9,10,11,12].map(m=>`<button class="filter-chip${srchMonth===m?' active':''}" onclick="setSrchMonth(${m})">${m}월</button>`).join('')}
      </div>
    </div>
    <div class="filter-row">
      <div class="filter-label">이름</div>
      <div class="search-bar-wrap">
        <input id="search-input" class="search-input" placeholder="이름 입력 또는 선택" value="${srchName}" oninput="srchName=this.value;renderSearchResult()">
        ${srchName?`<button class="search-clear-btn" onclick="clearSrchName()">✕</button>`:''}
      </div>
      <div class="filter-chips" style="margin-top:6px">
        ${names.map(n=>`<button class="filter-chip${srchName===n?' active':''}" onclick="setSrchName('${n}')">${n}</button>`).join('')}
      </div>
    </div>`;
}

function setSrchYear(y){srchYear=y;renderSearchFilters();renderSearchResult();}
function setSrchMonth(m){srchMonth=m;renderSearchFilters();renderSearchResult();}
function setSrchName(n){srchName=n;renderSearchFilters();renderSearchResult();}
function clearSrchName(){srchName='';renderSearchFilters();renderSearchResult();}

function renderSearchResult(){
  const el=$('search-result');
  const MN=['','1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  const DN=['일','월','화','수','목','금','토'];

  // 조회 대상 월 목록
  let monthList=[];
  Object.entries(allSchedules).forEach(([y,ym])=>{
    if(srchYear&&parseInt(y)!==srchYear) return;
    Object.entries(ym).forEach(([m,d])=>{
      if(srchMonth&&parseInt(m)!==srchMonth) return;
      monthList.push({y:parseInt(y),m:parseInt(m),d});
    });
  });
  monthList.sort((a,b)=>a.y!==b.y?b.y-a.y:b.m-a.m);

  if(!monthList.length){el.innerHTML='<p class="empty-state">해당 기간에 근무표가 없습니다.</p>';return;}

  // 이름 필터
  const nameFilter=srchName.trim();

  // 전체 집계 (이름 필터 적용)
  const cumCount={};  // { 유형: 횟수 }
  let cumTotal=0;
  monthList.forEach(({d})=>{
    const targets=nameFilter?{[nameFilter]:d[nameFilter]||null}:d;
    Object.entries(targets).forEach(([,wd])=>{
      if(!wd) return;
      Object.values(wd).forEach(t=>{cumCount[t]=(cumCount[t]||0)+1;cumTotal++;});
    });
  });

  let html='';

  // 집계 요약
  if(Object.keys(cumCount).length){
    const label=nameFilter?`'${nameFilter}'님`:'전체';
    const period=`${srchYear||'전체'}년 ${srchMonth?srchMonth+'월':'전체'}`;
    html+=`<div class="stat-section-card">
      <div class="stat-section-title">${period} · ${label} 근무형태별 집계</div>
      <div style="font-size:13px;color:#aaa;margin-bottom:10px">총 ${cumTotal}건</div>
      <div class="type-stat-grid">
        ${Object.entries(cumCount).sort((a,b)=>b[1]-a[1]).map(([type,cnt])=>{const c=tc(type);return`<div class="type-stat-block" style="background:${c.bg};border:1px solid ${c.border}"><div class="type-stat-name" style="color:${c.text}">${type}</div><div class="type-stat-big" style="color:${c.dot}">${cnt}</div><div class="type-stat-sub" style="color:${c.text}">회</div></div>`;}).join('')}
      </div>
    </div>`;
  }

  // 월별 상세
  monthList.forEach(({y,m,d})=>{
    const targets=nameFilter?Object.fromEntries(Object.entries(d).filter(([n])=>n===nameFilter)):d;
    const entries=Object.entries(targets).flatMap(([name,wd])=>
      Object.entries(wd||{}).map(([day,type])=>({name,day:parseInt(day),type}))
    ).sort((a,b)=>a.day-b.day);
    if(!entries.length) return;

    html+=`<div class="list-section-title">${y}년 ${MN[m]} (${entries.length}건)</div>`;
    html+=entries.map(({name,day,type})=>{
      const c=tc(type);const dow=new Date(y,m-1,day).getDay();
      const key=`${y}-${m}-${day}`;const cc=(shiftComments[key]||[]).length;
      return`<div class="list-card" onclick="viewDayInCalendar(${y},${m-1},${day})">
        <div class="list-card-header">
          <div>
            <span class="list-date">${MN[m]} ${day}일 <span class="list-dow">${DN[dow]}</span></span>
            ${!nameFilter?`<span style="font-size:12px;color:#888;margin-left:6px">${name}</span>`:''}
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            ${cc?`<span class="cmt-cnt">${cc}개 댓글</span>`:''}
            ${type?`<span class="duty-badge" style="background:${c.bg};color:${c.text};border:1px solid ${c.border}">${type}</span>`:''}
          </div>
        </div>
      </div>`;
    }).join('');
  });

  el.innerHTML=html||'<p class="empty-state">조건에 맞는 근무 기록이 없습니다.</p>';
}

// ══════════════════════════════════════════════════
//  공지
// ══════════════════════════════════════════════════
function renderNotices(){const el=$('notice-list');if(!notices.length){el.innerHTML='<p class="empty-state">등록된 공지가 없습니다.</p>';return;}el.innerHTML=notices.map(n=>`<div class="notice-card${n.is_unread?' unread':''}" onclick="toggleNotice(${n.id},this)">${n.is_unread?`<span class="new-badge">NEW</span>`:''}<div class="n-title">${esc(n.title)}</div><div class="n-meta">${fmtDate(n.created_at)}</div><div class="n-body">${esc(n.body)}</div></div>`).join('');updateNoticeBadge();}
function toggleNotice(id,el){el.classList.toggle('open');const n=notices.find(x=>x.id===id);if(n)n.is_unread=false;el.querySelector('.new-badge')?.remove();el.querySelector('.n-title').style.fontWeight='';el.classList.remove('unread');updateNoticeBadge();if(!OFFLINE)sb.from('notice_reads').upsert({notice_id:id,user_id:cu.id});}
function updateNoticeBadge(){const cnt=notices.filter(n=>n.is_unread).length;let b=$('btn-notice').querySelector('.nav-badge');if(cnt>0){if(!b){b=document.createElement('div');b.className='nav-badge';$('btn-notice').appendChild(b);}b.textContent=cnt;}else b?.remove();}
function clearNoticeBadge(){notices.forEach(n=>n.is_unread=false);$('btn-notice').querySelector('.nav-badge')?.remove();}

// ══════════════════════════════════════════════════
//  피드
// ══════════════════════════════════════════════════
async function submitFeed(){const txt=$('feed-input').value.trim();const errEl=$('feed-err'),okEl=$('feed-ok');errEl.style.display='none';okEl.style.display='none';if(!txt)return showErr(errEl,'내용을 입력해주세요.');const post={id:Date.now(),user_id:cu.id,author_name:cu.name,content:txt,admin_reply:null,created_at:new Date().toISOString()};if(!OFFLINE){const{data}=await sb.from('feed_posts').insert({user_id:cu.id,content:txt,is_private:true}).select('*').single();if(data){post.id=data.id;post.created_at=data.created_at;}}feedPosts.unshift(post);$('feed-input').value='';okEl.textContent='전송되었습니다. 관리자가 확인 후 답변드립니다.';okEl.style.display='block';setTimeout(()=>okEl.style.display='none',3000);renderMyFeed();}
function renderMyFeed(){const myPosts=feedPosts.filter(p=>p.user_id===cu.id);const el=$('feed-list');if(!myPosts.length){el.innerHTML='<p class="empty-state">전송된 피드가 없습니다.</p>';return;}el.innerHTML=myPosts.map(p=>`<div class="feed-card"><div class="feed-content">${esc(p.content)}</div><div class="feed-time">${fmtDate(p.created_at)}</div>${p.admin_reply?`<div class="feed-reply"><div class="feed-reply-label">관리자 답변</div>${esc(p.admin_reply)}</div>`:`<div class="feed-pending">답변 대기 중...</div>`}</div>`).join('');}

// ══════════════════════════════════════════════════
//  관리자
// ══════════════════════════════════════════════════
function renderAdmin(){renderPending();renderMembers();buildSchedPreview();renderAdminFeed();updatePendingBadge();}
function updatePendingBadge(){const cnt=(window._pending||[]).length;let b=$('btn-admin').querySelector('.nav-badge');if(cnt>0){if(!b){b=document.createElement('div');b.className='nav-badge';$('btn-admin').appendChild(b);}b.textContent=cnt;}else b?.remove();}

function renderPending(){if(OFFLINE){$('pending-list').innerHTML='<p class="empty-state">오프라인 모드</p>';return;}const pending=window._pending||[];$('pending-badge').innerHTML=pending.length?`<span class="cnt-badge">${pending.length}</span>`:'';const el=$('pending-list');if(!pending.length){el.innerHTML='<p class="empty-state">대기 중인 신청이 없습니다.</p>';return;}el.innerHTML=pending.map(u=>{const inSched=Object.values(allSchedules).some(ym=>Object.values(ym).some(d=>d[u.name]));return`<div class="member-row" onclick="openMemberModal(${u.id})"><div class="member-av">${u.name[0]}</div><div class="member-info"><div class="m-name">${u.name} ${inSched?'<span class="sched-match-tag">근무표 있음</span>':''}</div><div class="m-sub">연락처: ${u.phone} · 생년월일: ${u.birth}</div></div><div class="m-actions" onclick="event.stopPropagation()"><button class="act-btn approve" onclick="approveUser(${u.id})">승인</button><button class="act-btn reject" onclick="rejectUser(${u.id})">거절</button></div></div>`;}).join('');}

function renderMembers(){const el=$('member-list');if(!allMembers.length){el.innerHTML='<p class="empty-state">승인된 회원이 없습니다.</p>';return;}el.innerHTML=allMembers.map((u,i)=>{const rl=u.role==='superadmin'?'최고관리자':u.role==='admin'?'관리자':'직원';const cnt=Object.values(allSchedules).reduce((s,ym)=>s+Object.values(ym).reduce((s2,d)=>s2+Object.keys(d[u.name]||{}).length,0),0);const c=PALETTE[i%PALETTE.length];return`<div class="member-row" onclick="openMemberModal(${u.id})"><div class="member-av" style="background:${c.bg};color:${c.text}">${u.name[0]}</div><div class="member-info"><div class="m-name">${u.name} <span class="role-tag">${rl}</span></div><div class="m-sub">연락처: ${u.phone} · 전체 ${cnt}건</div></div><svg width="14" height="14" viewBox="0 0 14 14" fill="none" style="color:#ddd;flex-shrink:0"><path d="M5 3l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></div>`;}).join('');}

function openMemberModal(id){const u=allMembers.find(x=>x.id===id)||(window._pending||[]).find(x=>x.id===id);if(!u)return;const rl=u.role==='superadmin'?'최고관리자':u.role==='admin'?'관리자':'직원';const sl=u.status==='approved'?'승인됨':u.status==='pending'?'가입 대기':'거절됨';const inSched=Object.values(allSchedules).some(ym=>Object.values(ym).some(d=>d[u.name]));let actHtml='';const adm=isAdmin();if(adm&&u.id!==cu.id){if(u.status==='pending'){actHtml=`<button class="detail-btn promote" onclick="approveUser(${u.id});closeModalById('member-modal')">승인</button><button class="detail-btn reject-btn" onclick="rejectUser(${u.id});closeModalById('member-modal')">거절</button>`;}else{if(u.role==='employee')actHtml+=`<button class="detail-btn promote" onclick="changeRole(${u.id},'admin');openMemberModal(${u.id})">관리자 지정</button>`;if(u.role==='admin')actHtml+=`<button class="detail-btn demote" onclick="changeRole(${u.id},'employee');openMemberModal(${u.id})">직원으로 변경</button>`;if(u.role!=='superadmin')actHtml+=`<button class="detail-btn reject-btn" onclick="if(confirm('삭제?')){removeUser(${u.id});closeModalById('member-modal')}">삭제</button>`;}}
$('member-modal-body').innerHTML=`<div class="member-detail-top"><div class="member-av-lg">${u.name[0]}</div><div><div style="font-size:19px;font-weight:700">${u.name}</div><div style="font-size:13px;color:#888;margin-top:2px">${rl} · ${sl}</div>${inSched?'<span class="sched-match-tag" style="margin-top:4px;display:inline-block">근무표 등록됨</span>':''}</div></div><div class="detail-table"><div class="detail-row"><span>연락처 뒷자리</span><span>${u.phone}</span></div><div class="detail-row"><span>생년월일</span><span>${u.birth}</span></div><div class="detail-row"><span>가입일</span><span>${fmtDate(u.created_at)}</span></div></div>${adm?`<div style="margin-top:10px"><div style="font-size:12px;font-weight:600;color:#888;margin-bottom:5px">관리자 메모</div><textarea class="memo-area" id="memo-${u.id}">${u.memo||''}</textarea><button class="save-memo-btn" onclick="saveMemo(${u.id})">메모 저장</button></div><div class="detail-actions">${actHtml}</div>`:''}`;
$('member-modal').style.display='flex';}
async function saveMemo(uid){const memo=$(`memo-${uid}`)?.value||'';const u=allMembers.find(x=>x.id===uid);if(!u)return;u.memo=memo;if(!OFFLINE)await sb.from('app_users').update({memo}).eq('id',uid);showToastMsg('저장되었습니다.');}
async function approveUser(id){if(!OFFLINE)await sb.from('app_users').update({status:'approved'}).eq('id',id);window._pending=(window._pending||[]).filter(u=>u.id!==id);await refreshMembers();renderAdmin();}
async function rejectUser(id){if(!OFFLINE)await sb.from('app_users').update({status:'rejected'}).eq('id',id);window._pending=(window._pending||[]).filter(u=>u.id!==id);renderPending();}
async function changeRole(id,role){const u=allMembers.find(x=>x.id===id);if(!u)return;u.role=role;if(!OFFLINE)await sb.from('app_users').update({role}).eq('id',id);renderMembers();}
async function removeUser(id){allMembers=allMembers.filter(x=>x.id!==id);if(!OFFLINE)await sb.from('app_users').delete().eq('id',id);renderAdmin();}
async function refreshMembers(){if(OFFLINE)return;const{data}=await sb.from('app_users').select('*');allMembers=(data||[]).filter(u=>u.status==='approved');window._pending=(data||[]).filter(u=>u.status==='pending');}

function renderAdminFeed(){const el=$('admin-feed-list');if(!feedPosts.length){el.innerHTML='<p class="empty-state">피드가 없습니다.</p>';return;}el.innerHTML=feedPosts.map(p=>`<div class="feed-card"><div class="feed-author">${p.author_name||'직원'}</div><div class="feed-content">${esc(p.content)}</div><div class="feed-time">${fmtDate(p.created_at)}</div>${p.admin_reply?`<div class="feed-reply"><div class="feed-reply-label">답변 완료</div>${esc(p.admin_reply)}</div>`:`<div class="reply-wrap"><input id="ar-${p.id}" class="reply-input" placeholder="답변 입력..."><button class="reply-btn" onclick="sendReply(${p.id})">답변 전송</button></div>`}</div>`).join('');}
async function sendReply(postId){const input=$(`ar-${postId}`);const txt=input?.value.trim();if(!txt)return showToastMsg('답변 내용을 입력해주세요.');const p=feedPosts.find(x=>x.id===postId);if(!p)return;p.admin_reply=txt;if(!OFFLINE)await sb.from('feed_posts').update({admin_reply:txt,replied_at:new Date().toISOString()}).eq('id',postId);renderAdminFeed();}
async function postNotice(){const title=val('n-title'),body=val('n-body');if(!title||!body)return;const n={id:Date.now(),title,body,created_at:new Date().toISOString(),is_unread:true};if(!OFFLINE){const{data}=await sb.from('notices').insert({title,body,created_by:cu.id}).select('*').single();if(data){n.id=data.id;n.created_at=data.created_at;}}else{notices.unshift(n);renderNotices();}$('n-title').value='';$('n-body').value='';toast('notice-toast');}

// ══════════════════════════════════════════════════
//  엑셀 업로드
// ══════════════════════════════════════════════════
function dragOver(e){e.preventDefault();$('upload-zone').classList.add('drag');}
function dragLeave(){$('upload-zone').classList.remove('drag');}
function dropFile(e){e.preventDefault();$('upload-zone').classList.remove('drag');parseExcelFile(e.dataTransfer.files[0]);}
function handleExcelFile(inp){const f=inp.files[0];if(f)parseExcelFile(f);inp.value='';}

function parseExcelFile(file){
  const reader=new FileReader();
  reader.onload=e=>{
    try{const wb=XLSX.read(new Uint8Array(e.target.result),{type:'array'});const ws=wb.Sheets[wb.SheetNames[0]];processExcelRows(XLSX.utils.sheet_to_json(ws,{header:1,defval:null}),file.name,wb.SheetNames[0]);}
    catch(err){showExcelErr('파일 읽기 오류: '+err.message);}
  };
  reader.readAsArrayBuffer(file);
}

function processExcelRows(rows,fileName,sheetName){
  if(!rows||rows.length<2){showExcelErr('데이터가 없거나 형식이 맞지 않습니다.');return;}
  let year=curY,month=curM+1;
  const src=sheetName+' '+fileName;
  const ymM=src.match(/(\d{4})[년\s_-]*(\d{1,2})[월\s_-]/);
  if(ymM){year=parseInt(ymM[1]);month=parseInt(ymM[2]);}
  const header=rows[0];
  const nameCol=header.findIndex(h=>h&&String(h).trim()==='이름');
  if(nameCol<0){showExcelErr('"이름" 열을 찾을 수 없습니다.');return;}
  const dateCols=[];
  header.forEach((h,i)=>{if(i===nameCol||h==null)return;const m=String(h).match(/^(\d{1,2})/);if(m){const d=parseInt(m[1]);if(d>=1&&d<=31)dateCols.push({i,d});}});
  if(!dateCols.length){showExcelErr('날짜 열을 찾을 수 없습니다.');return;}
  const result={};const types=new Set();
  rows.slice(1).forEach(row=>{
    if(!row||row.every(v=>v==null))return;
    const name=String(row[nameCol]||'').trim();if(!name)return;
    result[name]={};
    dateCols.forEach(({i,d})=>{const v=row[i];if(v==null||v==='')return;const t=String(v).trim();if(t){result[name][String(d)]=t;types.add(t);}});
  });
  const names=Object.keys(result);
  if(!names.length){showExcelErr('근무자 데이터를 찾을 수 없습니다.');return;}
  parsedExcel={year,month,data:result};
  assignColors([...types]);
  showExcelPreview(result,year,month,names,dateCols,types);
}

function showExcelPreview(result,year,month,names,dateCols,types){
  $('upload-zone').style.display='none';$('excel-preview').style.display='block';
  $('excel-info').textContent=`${year}년 ${month}월 · 근무자 ${names.length}명 · 유형 ${types.size}종`;
  let th='<tr><th>이름</th>';dateCols.forEach(({d})=>th+=`<th>${d}</th>`);th+='</tr>';
  const tb=names.map(name=>{const d=result[name];let r=`<tr><td style="font-weight:600;text-align:left;padding-left:8px;white-space:nowrap">${name}</td>`;dateCols.forEach(({d:day})=>{const v=d[String(day)]||'';const c=v?tc(v):null;r+=`<td ${c?`style="background:${c.bg};color:${c.text};font-weight:600"`:''} title="${v}">${v?v.replace(/[\[\]]/g,'').slice(0,4):''}</td>`;});return r+'</tr>';}).join('');
  $('preview-table').innerHTML=`<thead>${th}</thead><tbody>${tb}</tbody>`;
  $('parse-summary').innerHTML=`<b>근무자:</b> ${names.join(', ')}<br><b>유형:</b> ${[...types].map(t=>{const c=tc(t);return`<span style="background:${c.bg};color:${c.text};padding:1px 6px;border-radius:4px;font-size:11px;margin:0 2px">${t}</span>`;}).join('')}`;
}

function showExcelErr(msg){clearExcel();const t=$('excel-err-toast');t.textContent=msg;t.style.display='block';setTimeout(()=>t.style.display='none',5000);}
function clearExcel(){parsedExcel=null;$('upload-zone').style.display='block';$('excel-preview').style.display='none';$('excel-err-toast').style.display='none';}

async function applyExcelSchedule(){
  if(!parsedExcel)return;
  const{year,month,data}=parsedExcel;
  // ★ 누적 캐시에 추가 (기존 달 데이터 보존)
  if(!allSchedules[year]) allSchedules[year]={};
  allSchedules[year][month]=data;
  assignColors(allTypes()); filterType='';
  curY=year; curM=month-1;
  if(!OFFLINE){
    const{error}=await sb.from('schedules').upsert({year,month,data,updated_by:cu.id,updated_at:new Date().toISOString()},{onConflict:'year,month'});
    if(error){showExcelErr('저장 오류: '+error.message);return;}
  }
  clearExcel();
  switchTab('cal',$('btn-cal'));
  renderCalendar();
  buildSchedPreview();
  toast('excel-toast');
}

function buildSchedPreview(){
  const el=$('sched-form');
  // 저장된 모든 월 표시
  const allMonths=[];
  Object.entries(allSchedules).forEach(([y,ym])=>Object.keys(ym).forEach(m=>allMonths.push({y:parseInt(y),m:parseInt(m)})));
  allMonths.sort((a,b)=>a.y!==b.y?b.y-a.y:b.m-a.m);
  if(!allMonths.length){el.innerHTML='<p class="empty-state">업로드된 근무표가 없습니다.</p>';return;}
  const MN=['','1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  let html='';
  allMonths.forEach(({y,m})=>{
    const d=getMonthData(y,m);const names=Object.keys(d);
    html+=`<div style="margin-bottom:14px"><div style="font-size:12px;font-weight:700;color:#185FA5;margin-bottom:6px">${y}년 ${MN[m]}</div>`;
    html+=names.map(name=>{const wd=d[name]||{};const days=Object.keys(wd).map(Number).sort((a,b)=>a-b);const approved=allMembers.some(u=>u.name===name);return`<div class="sched-preview-row"><span class="sched-name">${name}${!approved?'<span class="unregistered-tag">미가입</span>':''}</span><span class="sched-days">${days.map(d2=>{const t=wd[String(d2)];const c=t?tc(t):null;return c?`<span class="day-chip" style="background:${c.bg};color:${c.text};border:1px solid ${c.border}" title="${t}">${d2}</span>`:`<span class="day-chip">${d2}</span>`;}).join('')}</span></div>`;}).join('');
    html+='</div>';
  });
  el.innerHTML=html;
}

// ══════════════════════════════════════════════════
//  Supabase 전체 로드
// ══════════════════════════════════════════════════
async function loadAll(){
  const[uRes,sRes,nRes,fRes,cRes]=await Promise.all([
    sb.from('app_users').select('*'),
    sb.from('schedules').select('*').order('year').order('month'), // ★ 전체 월 로드
    sb.from('notices').select('*').order('created_at',{ascending:false}),
    sb.from('feed_posts').select('*,app_users(name)').order('created_at',{ascending:false}),
    sb.from('shift_comments').select('*,app_users(name)').gte('year',curY-1), // 최근 2년치
  ]);
  const all=uRes.data||[];
  allMembers=all.filter(u=>u.status==='approved');
  window._pending=all.filter(u=>u.status==='pending');

  // ★ 전체 월 누적 캐시 구성
  allSchedules={};
  (sRes.data||[]).forEach(row=>{
    if(!allSchedules[row.year]) allSchedules[row.year]={};
    allSchedules[row.year][row.month]=row.data||{};
  });
  assignColors(allTypes());

  notices=(nRes.data||[]).map(n=>({...n,is_unread:true}));
  feedPosts=(fRes.data||[]).map(p=>({...p,author_name:p.app_users?.name}));
  shiftComments={};
  (cRes.data||[]).forEach(c=>{const key=`${c.year}-${c.month}-${c.day}`;if(!shiftComments[key])shiftComments[key]=[];if(!shiftComments[key].find(x=>x.id===c.id))shiftComments[key].push({...c,author_name:c.app_users?.name});if(!commentLikes[c.id])commentLikes[c.id]=new Set();});
}

function showScreen(id){document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));$(id).classList.add('active');}

// ── 유틸 ──────────────────────────────────────────
function $(id){return document.getElementById(id);}
function val(id){return($(id)?.value||'').trim();}
function hide(id){$(id).style.display='none';}
function showErr(el,msg){el.textContent=msg;el.style.display='block';}
function toast(id){const e=$(id);if(!e)return;e.style.display='block';setTimeout(()=>e.style.display='none',3000);}
function showToastMsg(msg){let el=$('g-toast');if(!el){el=document.createElement('div');el.id='g-toast';el.style.cssText='position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:rgba(26,26,24,.9);color:#fff;padding:10px 20px;border-radius:20px;font-size:13px;z-index:999;opacity:0;transition:opacity .2s;white-space:nowrap';document.body.appendChild(el);}el.textContent=msg;el.style.opacity='1';setTimeout(()=>el.style.opacity='0',2500);}
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function fmtDate(s){if(!s)return'';try{const d=new Date(s);return`${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;}catch{return'';}}
// onclick 인라인에서 작은따옴표 포함 문자열 안전하게 처리
function esc2(s){return String(s||'').replace(/'/g,"\\'");}
