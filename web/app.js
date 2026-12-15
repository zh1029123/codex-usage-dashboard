const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const view = $('#view');
const sections = {
  overview:['总览','用量总览','首页','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  quota:['额度趋势','额度趋势','额度','M3 3v18h18 M6 14l4-5 4 3 6-7 M15 5h5v5'],
  models:['模型用量','模型用量','模型','M12 2l10 5-10 5L2 7z M2 12l10 5 10-5 M2 17l10 5 10-5'],
  tasks:['项目与会话','项目与会话','项目','M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18'],
  habits:['使用时长','使用时长','时长','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2'],
  system:['数据来源','数据来源','数据','M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0'],
};
const icon = path=>'<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
$('#refresh').innerHTML=icon('M20 10a8 8 0 1 0-2 8 M20 4v6h-6')+'<span>刷新</span>';

const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const num = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1});
const whole = new Intl.NumberFormat('zh-CN');
const time = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const iso = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const dateText = ms => ms ? time.format(ms) : '—';
const when = ms => {
  if (!ms) return '尚无数据';
  const [,month,day] = iso.format(ms).split('-').map(Number);
  const clock = time.format(ms).split(' ').at(-1);
  return (iso.format(ms)===iso.format(Date.now()) ? '今天' : month+' 月 '+day+' 日')+' '+clock;
};
const n = v => v==null ? '—' : num.format(v);
const pp = v => v==null ? '无法估算' : v>0&&v<.05?'< 0.1%':n(v)+'%';
const modelLabel = v=>v?.replace(/^gpt-([0-9.]+)-(astra|sol|terra|luna)$/i,(_,v,f)=>'GPT-'+v+' '+f[0].toUpperCase()+f.slice(1))||'未知模型';
const timeSpent = ms=>ms>=86400000?Math.floor(ms/3600000)+' 小时'+(Math.floor(ms/60000)%60?' '+Math.floor(ms/60000)%60+' 分钟':''):duration(ms);
const sessionName = t=>t.title || (t.started?'会话 · '+when(Date.parse(t.started)):'未命名会话 · '+t.id.slice(-6));
const fmtTokens = v => v==null?'暂无记录':v>=1e8?n(v/1e8)+' 亿':v>=1e4?n(v/1e4)+' 万':whole.format(v);
const tokenCount = v => '<span class="mono" title="'+(v==null?'':whole.format(v)+' Token')+'">'+fmtTokens(v)+'</span>';
const duration = ms => {
  if (ms==null) return '暂无记录';
  if (ms>0 && ms<60000) return '不到 1 分钟';
  const min=Math.floor(Math.max(0,ms)/60000), days=Math.floor(min/1440), hrs=Math.floor(min%1440/60);
  return days?days+' 天'+(hrs?' '+hrs+' 小时':''):hrs?hrs+' 小时'+(min%60?' '+min%60+' 分钟':''):min+' 分钟';
};
const dollars = v => v==null?'无参考价格':v>0&&v<.01?'不到 0.01 美元':v.toLocaleString('zh-CN',{maximumFractionDigits:2,minimumFractionDigits:2})+' 美元';
const cacheRate = r => r.input>0 ? n(r.cache/r.input*100)+'%' : '无输入记录';
const effortNames = {none:'关闭',persistent:'持续推理',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'很高',ultra:'超高',max:'最高','未识别':'未记录'};
const effortLabel = v => effortNames[v] || v;
const quotaErrorText = error => ({
  '官方额度接口请求受限':'OpenAI 暂时限制查询次数',
  '本机 Codex App Server 套接字不可用':'暂时连不上本机 Codex，请确认 Codex 已启动并支持查询额度',
  '本机 Codex App Server 连接失败':'连接本机 Codex 失败，本机用量仍可查看',
  '当前登录未公开 ChatGPT 额度身份':'当前登录方式无法查询 ChatGPT 额度，本机用量仍可查看',
  'Codex App Server 已断开':'与本机 Codex 的连接已中断',
})[error] || error;
const explain = (title,text) => '<details class="explain"><summary>'+esc(title)+'</summary><p>'+esc(text)+'</p></details>';
const pageInfo = (page,pages,attr) => pages>1?'<div class="paging"><button class="control" data-'+attr+'="'+(page-1)+'" '+(page===1?'disabled':'')+'>上一页</button><span class="subtle">第 '+page+' / '+pages+' 页</span><button class="control" data-'+attr+'="'+(page+1)+'" '+(page===pages?'disabled':'')+'>下一页</button></div>':'';
const encode = x => encodeURIComponent(x);
const decoded = x => decodeURIComponent(x);
const defaultFilters = () => ({range:'7d',from:'',to:'',project:'',model:'',effort:'',q:'',sort:'tokens',page:1});
const filters = { models:defaultFilters(), tasks:defaultFilters(), habits:defaultFilters() };
const trendFilters = { range:'24',kind:'seven-day',cycle:'' };
let ccType='daily', ccPage=1, ccQuery='', ccData, projectsExpanded=false, modelMode='model', quotaMetric='remaining', overviewMetric='tokens', overviewHours='24', status, report, quotaTrend, charts=[];
let reportWarnings=[];
let generation=0, activeRequest;
const getPage = () => Object.hasOwn(sections,location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
const badge = (t,c='') => '<span class="label '+c+'">'+esc(t)+'</span>';
const panel = (title,sub,body,extra='') => '<section class="panel"><div class="panel-head"><div><h2>'+esc(title)+'</h2>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</div>'+extra+'</div>'+body+'</section>';
const empty = (title,body='') => '<div class="empty"><div><strong>'+esc(title)+'</strong>'+esc(body)+'</div></div>';
const chip = (group,value,label,actual) => '<button class="control '+(actual===value?'selected':'')+'" data-'+group+'="'+esc(value)+'" aria-pressed="'+(actual===value)+'">'+esc(label)+'</button>';

const minigrid = rows => '<div class="panel mini-grid">'+rows.map(([label,value,note])=>'<div class="mini"><div class="mini-label">'+esc(label)+'</div><div class="mini-value mono">'+esc(value)+'</div><small>'+esc(note)+'</small></div>').join('')+'</div>';
function setTheme(mode) {
  document.documentElement.dataset.theme=mode;
  const target=$('#theme');
  target.setAttribute('aria-pressed',String(mode==='dark'));
  target.innerHTML=mode==='dark'?icon('M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5'):icon('M20 14a8.5 8.5 0 0 1-10-10 8.6 8.6 0 1 0 10 10z');
  target.title=mode==='dark'?'切换浅色模式':'切换深色模式';
  target.setAttribute('aria-label',target.title);
  charts.forEach(c=>c.redraw());
}
setTheme(localStorage.getItem('codex-theme') || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
$('#theme').onclick=()=>{ const mode=document.documentElement.dataset.theme==='dark'?'light':'dark'; localStorage.setItem('codex-theme',mode); setTheme(mode); };
$('#close').onclick=()=>$('#details').close();
const clock = () => {
  for(const elm of $$('[data-reset]')) elm.textContent=Date.now()<+elm.dataset.reset?'还剩 '+duration(+elm.dataset.reset-Date.now()):'等待重置';
};
setInterval(clock,15000);
function nav(page) {
  $('#navigation').innerHTML=Object.entries(sections).map(([k,[t,,short,path]])=>'<a href="#'+k+'" class="nav" aria-label="'+t+'" '+(k===page?'aria-current="page"':'')+'>'+icon(path)+'<span class="nav-title">'+t+'</span><span class="nav-short">'+short+'</span></a>').join('');
  $('#crumb').textContent=sections[page][1];
  document.title=sections[page][1]+' · Codex 用量';
}
function setConnection(state, label) { const c=$('#connection'); c.dataset.state=state; c.innerHTML='<i></i>'+esc(label); }
async function api(path,signal) {
  const res=await fetch('/api/'+path,{signal,cache:'no-store'});
  const result=await res.json();
  if (!res.ok) throw new Error(result.error||'读取数据失败');
  return result;
}

function forecastText(w) {
  const f=w?.forecast;
  if (!f) return ['暂时无法预计',{
    stale:'等待更新额度',reset:'等待额度重置',coverage:'最近的记录太少',flat:'近期额度变化很小',
    activity:'最近使用时间太短',unavailable:'账号未提供这项额度',
  }[w?.forecastReason]||'记录不足'];
  if(f.state==='exhausted')return ['已用完','请等待额度重置'];
  const basis='按最近 '+duration(f.minutes*60000)+' 的用量估算';
  if(f.state==='after-reset')return ['预计够用到重置',basis];
  return ['预计 '+when(f.eta*1000)+' 用完',basis];
}
function quotaCard(key,w) {
  const weekly=key==='seven-day', title=weekly?'周额度':'5 小时额度';
  const c=w?.current;
  if(!c)return '';
  const remain=Math.max(0,100-c.usedPercent), until=c.resetsAt*1000;
  const days=(until-Date.now())/86400000;
  const [forecast,reason]=forecastText(w);
  const plan=weekly&&!w.stale&&days>=1&&remain>0?'想用到重置，每天平均可用约 '+pp(remain/days):'';
  const forecastLabel=!w.forecast?'暂时无法预测何时用完':forecast;
  return `<section class="panel quota ${weekly?'primary':''}">
    <div class="card-title"><h2>${title}剩余</h2>${badge(w.stale?'上次记录 · '+when(c.observedAt*1000):'账号额度',w.stale?'warn':'tint')}</div>
    <div class="quota-value"><strong class="quota-number">${n(remain)}<span>%</span></strong><span>已用 ${n(c.usedPercent)}%</span></div>
    <div class="meter ${remain<=10?'urgent':remain<=20?'low':''}" role="meter" aria-label="${title}剩余" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${remain}"><span style="width:${remain}%"></span></div>
    <div class="reset-date"><strong>${when(until)} 重置</strong><span data-reset="${until}">${duration(until-Date.now())}</span></div>
    <div class="forecast"><strong>${forecastLabel}</strong><span>${reason}</span>${plan?'<p>'+plan+'</p>':''}</div>
  </section>`;
}
function paceMetrics(w, keys) {
  return keys.map(([key,label,isRate])=>{
    const m=w?.metrics?.[key], value=isRate?m?.rate:m?.amount;
    if(value==null)return [label,'暂无数据','可用记录不足'];
    let note=m.resets?'期间重置 '+m.resets+' 次':m.amount===0?'剩余额度没有变化':'剩余 '+pp(100-m.first)+' → '+pp(100-m.last);
    if(!isRate && m.span<key*3600*.95)note='仅记录了 '+duration(m.span*1000);
    if(isRate)note=m.full?'按最近 '+key+' 小时计算':'统计了 '+duration(m.covered*1000);
    return [label,pp(value)+(isRate?' / 小时':''),note];
  });
}
function freshness(label, at, stale=false) {
  return '<span class="freshness '+(stale?'warning':'')+'" title="'+when(at)+'">'+esc(label)+' '+(at?when(at).replace('今天 ',''):'等待更新')+'</span>';
}
function chartMarkup(id,alt,tall=false) {
  return '<div class="chart-shell '+(tall?'tall':'')+'"><canvas class="chart" id="'+id+'" role="img" aria-label="'+esc(alt)+'" tabindex="0"></canvas><div class="tooltip" hidden></div></div>';
}

function clearCharts() { charts.forEach(c=>c.observer.disconnect()); charts=[]; }
function chart(id, points, settings={}) {
  const canvas=$('#'+id); if(!canvas||!points.length)return;
  const tip=$('.tooltip',canvas.parentNode);
  const ctx=canvas.getContext('2d');
  let active=-1, screen=[];
  function draw() {
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if(!width||!height)return;
    const scale=devicePixelRatio||1;
    canvas.width=width*scale;canvas.height=height*scale; ctx.scale(scale,scale);
    const css=getComputedStyle(canvas), color=k=>css.getPropertyValue(k).trim();
    const line=color('--line'), text=color('--muted'), primary=color('--brand-2'), other=color('--teal');
    const peak=Math.max(1,...points.map(p=>p.y+(p.y2||0)));
    const step=peak/4, order=10**Math.floor(Math.log10(step));
    const maxY=settings.yMax || 4*order*[1,1.5,2,2.5,3,4,5,7.5,10].find(v=>v>=step/order);
    ctx.font='12px system-ui';
    const longest=Math.max(...[0,1,2,3,4].map(i=>ctx.measureText(settings.axis(maxY*i/4)).width));
    const box={l:Math.max(42,Math.ceil(longest)+11),r:15,t:13,b:29};
    const plotW=Math.max(1,width-box.l-box.r), plotH=height-box.t-box.b;
    const min=settings.min??points[0].x, max=Math.max(settings.max??points.at(-1).x,min+1);
    const plotX=x=>box.l+(x-min)/(max-min)*plotW;
    const plotY=y=>box.t+plotH-y/maxY*plotH;
    ctx.textAlign='right';ctx.textBaseline='middle';
    for(let i=0;i<=4;i++){
      const y=box.t+plotH*i/4;
      ctx.strokeStyle=line;ctx.beginPath();ctx.moveTo(box.l,y);ctx.lineTo(width-box.r,y);ctx.stroke();
      ctx.fillStyle=text;ctx.fillText(settings.axis(maxY*(4-i)/4),box.l-7,y);
    }
    ctx.textBaseline='top';
    const tickCount=settings.bars?Math.min(points.length,width<420?3:7):width<500?3:5;
    let labelEnd=-1;
    for(let i=0;i<tickCount;i++){
      const fraction=tickCount>1?i/(tickCount-1):.5;
      const x=settings.bars?points[Math.round((points.length-1)*fraction)].x:min+(max-min)*fraction;
      ctx.fillStyle=text;
      ctx.textAlign=settings.bars?'center':i===0?'left':i===tickCount-1?'right':'center';
      const label=settings.xAxis(x), textWidth=ctx.measureText(label).width;
      const tickX=settings.bars?Math.min(width-textWidth/2-1,Math.max(textWidth/2+1,plotX(x))):plotX(x);
      const start=ctx.textAlign==='right'?tickX-textWidth:ctx.textAlign==='center'?tickX-textWidth/2:tickX;
      if(start<labelEnd)continue;
      labelEnd=start+textWidth+5;
      ctx.fillText(label,tickX,height-box.b+9);
    }
    screen=points.map(p=>({x:plotX(p.x),y:plotY(p.y),data:p}));
    if(settings.bars){
      const bar=Math.max(1,Math.min(38,plotW/points.length*.56));
      ctx.save();ctx.beginPath();ctx.rect(box.l-1,box.t-1,plotW+2,plotH+2);ctx.clip();
      for(const p of screen){
        const cols=p.data.y2==null?[[0,p.data.y,primary]]:[[0,p.data.y,primary],[p.data.y,p.data.y2,other]];
        for(const [start,value,c] of cols){
          if(value<=0)continue;
          ctx.fillStyle=c;
          ctx.beginPath();ctx.roundRect(p.x-bar/2,plotY(start+value),bar,plotY(start)-plotY(start+value),[Math.min(5,bar/3),Math.min(5,bar/3),0,0]);ctx.fill();
        }
      }
      ctx.restore();
    } else {
      ctx.strokeStyle=primary;ctx.fillStyle=primary;ctx.lineWidth=2.4;ctx.lineJoin='round';
      ctx.save();ctx.globalAlpha=.075;
      // Fill a continuous section at once to avoid seams between samples.
      ctx.beginPath();
      for(let i=0;i<screen.length;i++) {
        const p=screen[i];
        if(!i||p.data.break)ctx.moveTo(p.x,plotY(0));
        else ctx.lineTo(p.x,screen[i-1].y);
        ctx.lineTo(p.x,p.y);
        if(!screen[i+1]||screen[i+1].data.break){ctx.lineTo(p.x,plotY(0));ctx.closePath();}
      }
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      screen.forEach((p,i)=>{
        if(!i||p.data.break)ctx.moveTo(p.x,p.y);
        else{ctx.lineTo(p.x,screen[i-1].y);ctx.lineTo(p.x,p.y);}
      });ctx.stroke();
      for(let i=0;i<screen.length;i++){
        const p=screen[i];if(!i||i===screen.length-1||i===active||(p.data.break&&screen[i+1]?.data.break)){ctx.beginPath();ctx.arc(p.x,p.y,3.6,0,Math.PI*2);ctx.fill();}
      }
    }
    if(active>=0 && screen[active]){
      const p=screen[active];
      ctx.strokeStyle=text;ctx.lineWidth=1;ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(p.x,box.t);ctx.lineTo(p.x,box.t+plotH);ctx.stroke();ctx.setLineDash([]);
      tip.textContent=p.data.tip;
      tip.hidden=false;
      tip.style.left=Math.max(2,Math.min(width-tip.offsetWidth-2,p.x+7))+'px';
      tip.style.top=Math.max(0,Math.min(45,p.y-27))+'px';
    } else tip.hidden=true;
  }
  function readPoint(e) {
    const x=e.clientX-canvas.getBoundingClientRect().left;
    const next=screen.reduce((i,p,j)=>i<0||Math.abs(p.x-x)<Math.abs(screen[i].x-x)?j:i,-1);
    if(active===next)return;
    active=next;
    draw();
  }
  canvas.addEventListener('pointermove',readPoint);
  canvas.addEventListener('pointerdown',readPoint);
  canvas.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch'){active=-1;draw();}});
  canvas.addEventListener('blur',()=>{active=-1;draw();});
  canvas.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();active=Math.max(0,Math.min(screen.length-1,active+(e.key==='ArrowRight'?1:-1)));draw();
  });
  const observer=new ResizeObserver(draw);observer.observe(canvas);
  charts.push({observer,redraw:draw});draw();
}
const dateAxis = ms => dateText(ms).split(' ')[0];
const timeAxis = ms => dateText(ms).split(' ').at(-1);
const percentChart = (id,t,overview) => {
  const remaining=overview||quotaMetric==='remaining';
  const points=t.points.map(p=>{
    const y=remaining?Math.max(0,100-p.usedPercent):p.usedPercent;
    return {x:p.observedAt*1000,y,break:p.broken,tip:when(p.observedAt*1000)+' · '+(remaining?'剩余':'已用')+' '+n(y)+'%'};
  });
  const from=t.from;
  chart(id,points,{min:from*1000,max:t.to*1000,yMax:Math.max(100,...points.map(p=>p.y)),axis:v=>n(v)+'%',
    xAxis:t.to-from<=26*3600?ms=>iso.format(ms)===iso.format(t.to*1000)?timeAxis(ms):dateText(ms):dateAxis});
};
function dailyChart(id,rows,metric) {
  if(!rows.length)return;
  const byDate=new Map(rows.map(r=>[r.date,r]));
  const from=Date.parse((report.from||rows[0].date)+'T00:00:00+08:00');
  const to=Date.parse(report.to+'T00:00:00+08:00');
  const timeline=[];
  const start=(to-from)>3660*86400000?Date.parse(rows[0].date+'T00:00:00+08:00'):from;
  for(let d=start;d<=to;d+=86400000){
    const date=iso.format(d);
    timeline.push(byDate.get(date)||{date,absent:true});
  }
  const points=timeline.map(r=>{
    const x=Date.parse(r.date+'T00:00:00+08:00');
    if(r.absent)return {x,y:0,tip:r.date+' · 没有记录'};
    return {x,y:metric==='active'?r.active/3600000:r.total,tip:r.date+' · '+(metric==='active'?duration(r.active):whole.format(r.total)+' Token')};
  });
  chart(id,points,{bars:true,min:points[0]?.x-43200000,max:points.at(-1)?.x+43200000,axis:v=>metric==='active'?(v>0&&v<1?n(v*60)+' 分钟':n(v)+' 小时'):fmtTokens(v),xAxis:dateAxis});
}
const detailRow=(title,note,value,click='')=>'<'+(click?'button type="button" data-session="'+encode(click)+'"':'div')+' class="rline"><div><strong>'+esc(title)+'</strong><small>'+esc(note)+'</small></div><span class="amount mono">'+esc(value)+'</span></'+(click?'button':'div')+'>';
const rangeButtons=(group,selected,items)=>'<div class="range-group">'+items.map(([v,l])=>chip(group,v,l,selected)).join('')+'</div>';
const trendRanges=[['5','近 5 小时'],['24','近 24 小时'],['168','近 7 天']];
const jump=(href,label)=>'<a class="jump" href="#'+href+'">'+esc(label)+'<span aria-hidden="true"> →</span></a>';
function quotaChartPanel(t,isOverview=false,w) {
  const hasPoints=t.points.length>0, remaining=isOverview||quotaMetric==='remaining';
  const last=t.last || t.points.at(-1);
  const title=t.kind==='five-hour'?'5 小时额度':'周额度';
  const mode=remaining?'剩余':'已用';
  const extra=isOverview?rangeButtons('overview-range',overviewHours,trendRanges):hasPoints?
    rangeButtons('quota-metric',quotaMetric,[['remaining','剩余'],['used','已用']]):'';
  if(!hasPoints) {
    const missing=!w?.current && w?.forecastReason==='unavailable';
    return panel(title+'变化','',missing?empty('当前账号未提供 '+title,'可切换额度类型查看其他记录。'):empty('这段时间没有额度记录','试试更长的时间范围。'),extra);
  }

  const changing=t.points.some((p,i)=>i && p.cycle!==t.points[i-1].cycle);
  const sub=isOverview?'':when(t.first.observedAt*1000)+' 至 '+when(last.observedAt*1000);
  const amount=remaining?Math.max(0,100-last.usedPercent):last.usedPercent;
  const content=(!isOverview?'<div class="chart-reading"><strong>'+mode+' '+n(amount)+'%</strong><span>'+n(t.rawCount)+' 条记录</span></div>':'')
    +chartMarkup('quotaChart',mode+title+'变化',!isOverview)
    +'<div class="legend"><span><i></i>'+mode+title+'</span>'
    +(t.interruptions||changing?'<span>断线处为'+(t.interruptions?'记录中断':'')+(changing?(t.interruptions?'或':'')+'额度重置':'')+'</span>':'')
    +(isOverview?jump('quota','详情'):'')+'</div>';
  return panel(title+'变化',sub,content,extra);
}
function reminderText(v) {
  const level=v.kind.match(/^remaining-(\d+)$/)?.[1];
  if(level)return '周额度降至 '+level+'% 或更少';
  if(v.kind==='reset')return v.key.startsWith('seven-day:')?'周额度已重置':'5 小时额度已重置';
  return v.body.replace('耗尽','用完');
}
function reminders(q,count=6) {
  const rows=q.notices.slice(0,count).map(v=>detailRow(reminderText(v),'',when(v.at*1000))).join('');
  return rows?'<div class="rows reminders">'+rows+'</div>':empty('还没有额度提醒','额度不足或重置时会在这里显示。');
}
function overview(s,r,t) {
  const q=s.quota,w=q.windows['seven-day'],short=q.windows['five-hour'];
  const today=r?.daily.find(x=>x.date===r.to);
  const weekly=quotaCard('seven-day',w);
  const metrics=paceMetrics(w,[[1,'近 1 小时已用'],[24,'近 24 小时已用'],[168,'近 7 天累计用量'],[3,'近 3 小时平均用量',true]]);
  if(w.metrics[168]?.amount>100) {
    metrics[2][1]=Number((w.metrics[168].amount/100).toFixed(2))+' 倍';
    metrics[2][2]='周额度重置 '+w.metrics[168].resets+' 次';
  }
  const sources=`<div class="source-line">${freshness('额度更新于',w.current?.observedAt*1000,w.stale||!!q.error)}
      <span class="divider"></span>${freshness('日志检查于',s.monitor?.at||s.snapshotAt,s.monitor?.stale||s.monitor?.failed)}
      ${!short.current?'<span class="support">'+(short.forecastReason==='unavailable'?'账号未提供 5 小时额度':'正在等待 5 小时额度')+'</span>':''}</div>`;
  const usage=today?`<div class="today"><strong>${tokenCount(today.total)}</strong> Token</div>
    <div class="rows">${detailRow('输入 Token','含 '+fmtTokens(today.cache)+' 缓存',fmtTokens(today.input))}
      ${detailRow('输出 Token','',fmtTokens(today.output))}
      ${detailRow('缓存命中率','',cacheRate(today))}
      ${detailRow('运行时长','',activeTime(today))}</div>`:empty(r?'今天还没有使用记录':'暂时读不到本机用量');
  const chartTools=rangeButtons('overview-metric',overviewMetric,[['tokens','Token'],['active','时长']]);
  const projects=r?.projects.slice(0,5).map(p=>`<button class="rline" type="button" data-open-project="${encode(p.id)}"><strong>${esc(p.name)}</strong><span class="amount">${tokenCount(p.total)}</span></button>`).join('');
  const todayCard=panel('今日用量','',usage,'<button class="jump" data-today>今天的会话 →</button>');
  const trendCard=panel('近 7 天趋势','',r?.daily.length?chartMarkup('overviewDaily',overviewMetric==='tokens'?'每天的 Token 用量':'每天的运行时长'):empty('没有本机用量记录'),chartTools);
  const projectCard=panel('近 7 天项目排行','按 Token 用量排序',projects?'<div class="rows">'+projects+'</div>':empty('暂无项目记录'),jump('tasks','全部项目'));
  if(!weekly) {
    const local=short.current?quotaCard('five-hour',short):'';
    if(!r?.summary.sessions) {
      const last=s.monitor?.lastUsage;
      const waiting=!s.monitor||s.monitor.scanning;
      const issue=!r||logProblem(s.monitor);
      const title=issue?'本机日志暂时无法读取':waiting?'正在整理本机记录':last?'近 7 天没有使用记录':'等待第一次使用记录';
      const note=issue?'请确认看板和 Codex 使用同一账号及会话目录。已有记录会保留。':waiting?
        '首次读取可能需要几分钟，完成后会自动显示统计。':last?'上次使用在 '+when(last)+'。可以在「项目与会话」里选择全部历史。':
        '在这台机器上用 Codex 完成一次任务后，看板会自动显示 Token 用量、使用时长和项目排行。';
      return '<div class="stack">'+local+panel(title,'', '<p class="compare-text">'+esc(note)+'</p>',jump(last&&!issue?'tasks':'system',last&&!issue?'查看会话':'查看数据来源'))+'</div>';
    }
    const total=r.summary;
    const summary=minigrid([['近 7 天用量',fmtTokens(total.total),'Token'],['运行时长',activeTime(total),'重叠时段只算一次'],
      ['会话数',n(total.sessions),'涉及 '+n(total.projects)+' 个项目'],['缓存命中率',cacheRate(total),'占输入 Token 的比例']]);
    return '<div class="stack">'+local+'<div class="two even">'+todayCard+projectCard+'</div>'+summary+trendCard+'</div>';
  }
  return `<div class="stack">
    <div class="overview-main"><div class="overview-grid ${short.current?'has-short':''}">${weekly}${quotaCard('five-hour',short)}${minigrid(metrics)}</div>${sources}</div>
    <div class="two overview-charts">${t?quotaChartPanel(t,true,w):panel('周额度变化','',empty('暂时读不到额度曲线','请稍后刷新。'))}${todayCard}</div>
    <div class="two">${trendCard}${projectCard}</div>
    <details class="explain"><summary>额度提醒${q.notices[0]?' · '+when(q.notices[0].at*1000):''}</summary>${reminders(q)}</details>
  </div>`;
}
function trendPage(s,t) {
  if(!s.quota.at&&!t.rawCount) {
    const note=quotaErrorText(s.quota.error)||'正在向本机 Codex 查询额度';
    return panel('等待账号额度','', '<p class="compare-text">'+esc(note)+'。收到第一条记录后，趋势图会自动更新。看板不会用 Token 数量推算账号余额。</p>',jump('system','查看数据来源'));
  }
  const w=s.quota.windows[t.kind], f=forecastText(w);
  const opts=t.cycles.map((c,i)=>opt(String(c.cycle),when(c.cycle*1000)+' 至 '+(i===0?'现在':when(c.latest*1000)),String(t.selected))).join('');
  const pastCycle=trendFilters.range==='cycle'&&t.selected&&t.selected!==t.cycles[0]?.cycle;
  const metrics=pastCycle?minigrid([
    ['最早记录',t.first?'已用 '+n(t.first.usedPercent)+'%':'没有记录',t.first?when(t.first.observedAt*1000):''],
    ['最后记录',t.last?'已用 '+n(t.last.usedPercent)+'%':'没有记录',t.last?when(t.last.observedAt*1000):''],
    ['记录条数',n(t.rawCount),'仅统计所选周期'],
    ['记录中断',n(t.interruptions)+' 次','超过 3 分钟没有更新'],
  ]):minigrid([...paceMetrics(w,[[1,'近 1 小时平均用量',true],[3,'近 3 小时平均用量',true],[24,'近 24 小时平均用量',true]]),['预计用完时间',f[0],f[1]]]);
  return `<div class="stack"><div class="panel filters quota-filters">
    <label>额度类型<select id="window">${opt('seven-day','周额度',t.kind)}${opt('five-hour','5 小时额度'+(!s.quota.windows['five-hour'].available?'（未提供）':''),t.kind)}</select></label>
    ${rangeButtons('trend-range',trendFilters.range,[...trendRanges,['cycle','历史周期']])}
    ${trendFilters.range==='cycle'?'<label>记录时间<select id="cycle" '+(!opts?'disabled':'')+'>'+(opts||'<option>没有历史记录</option>')+'</select></label>':''}
    </div>${quotaChartPanel(t,false,w)}${t.rawCount?metrics:''}
    ${explain('累计用量为什么会超过 100%？','100% 代表一整轮额度。统计期间如果有重置，各轮用量会相加。两次记录之间超过 3 分钟，图上会断开。同一轮额度在断开前后的差额计入累计用量，平均速度和预计用完时间只按连续记录估算。')}
    ${panel('额度提醒','',reminders(s.quota,5)+(s.quota.notices.length>5?'<details class="explain"><summary>查看更早的提醒</summary>'+reminders({notices:s.quota.notices.slice(5)},35)+'</details>':''))}</div>`;
}

const opt = (value,label,selected) => '<option value="'+esc(value)+'"'+(value===selected?' selected':'')+'>'+esc(label)+'</option>';
function filterBar(r,page) {
  const f=filters[page];
  const select=(key,label,options,first)=>'<label>'+label+'<select data-filter="'+key+'">'+(first?opt('',first,f[key]):'')+options.map(([v,l])=>opt(v,l,f[key])).join('')+'</select></label>';
  const now=iso.format(Date.now());
  return '<div class="panel filters">'+select('range','日期范围',[['today','今天'],['7d','近 7 天'],['30d','近 30 天'],['all','全部历史'],['custom','自定义']])
    +(f.range==='custom'?'<label>开始日期<input data-date="from" type="date" max="'+now+'" value="'+esc(f.from)+'"></label><label>结束日期<input data-date="to" type="date" max="'+now+'" value="'+esc(f.to)+'"></label><button class="control" id="applyDates">应用日期</button>':'')
    +select('project','项目',r.options.projects.map(p=>[p.id,p.name]),'全部项目')
    +select('model','模型',r.options.models.map(v=>[v,modelLabel(v)]),'全部模型')
    +select('effort','推理强度',r.options.efforts.map(v=>[v,effortLabel(v)]),'全部强度')
    +(page==='tasks'?select('sort','排序',[['tokens','Token 用量'],['quota','周额度用量'],['time','运行时长'],['latest','最近活动']])+'<label class="grow">查找会话<input id="query" type="search" placeholder="名称、项目或 ID" value="'+esc(f.q)+'"></label>':'')
    +(f.range!=='7d'||f.project||f.model||f.effort||f.q||f.sort!=='tokens'?'<button class="control" id="resetFilters">清除筛选</button>':'')
    +'</div>';
}
const table = (heads,rows) => '<table class="table wide-table"><thead><tr>'+heads.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map((x,i)=>'<td '+(i?'data-label="'+esc(heads[i])+'"':'')+'>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const scopeText = r=>r.from===r.to?r.to:r.from?r.from+' 至 '+r.to:'全部历史';
const cacheDetail = x => '<b>'+cacheRate(x)+'</b><span class="cell-sub">缓存 '+tokenCount(x.cache)+'</span>';
const costDetail = x=>esc(dollars(x.cost))+(x.unpriced>0&&x.cost!=null?'<span class="cell-sub">仅部分有定价</span>':'');
const modelName = x => '<strong title="'+esc(x.model)+'">'+esc(modelLabel(x.model))+'</strong>'+(x.effort?'<span class="cell-sub">推理强度 · '+esc(effortLabel(x.effort))+'</span>':'');
const activeTime = r => r.active>0?timeSpent(r.active):r.count>0?'时长未知':'0 分钟';
const metricTable = (rows,openTasks=false)=>table(['模型','总 Token','输入 / 输出','缓存命中率','运行时长','周额度估算','API 费用估算'],
  rows.map(x=>[modelName(x)+(openTasks?'<button class="link model-link" data-open-model="'+encode(x.model)+'" data-effort="'+encode(x.effort||'')+'">查看会话 →</button>':''),
    '<b>'+tokenCount(x.total)+'</b>',tokenCount(x.input)+'<span class="cell-sub">输出 '+tokenCount(x.output)+'</span>',cacheDetail(x),activeTime(x),pp(x.quota),costDetail(x)]));
const quotaNote='100% 代表一整轮周额度，跨多轮时用量会相加。根据同一时段的账号额度变化，按各会话的 API 费用比例估算。缺少价格时改按 Token 比例估算。';
function modelsPage(r) {
  const rows=modelMode==='model'?r.models:r.combinations;
  const attributed=rows.filter(x=>x.quota>0);
  const efficiency=attributed.length?table(['模型','周额度估算','参与估算的 Token','每 1% 额度的 Token 数'],
    attributed.map(x=>[modelName(x),pp(x.quota),tokenCount(x.quotaTokens),tokenCount(x.quotaTokens/x.quota)]))
    : empty('没有足够的记录','需要同一时段的账号额度变化和本机会话用量。');
  const s=r.summary;
  return '<div class="stack">'+filterBar(r,'models')
    +minigrid([['总 Token',fmtTokens(s.total),'输入和输出之和'],['输入 Token',fmtTokens(s.input),'其中 '+fmtTokens(s.input-s.cache)+' 未命中缓存'],
      ['输出 Token',fmtTokens(s.output),'其中 '+fmtTokens(s.reasoning)+' 用于推理'],['缓存命中率',cacheRate(s),'缓存输入 '+fmtTokens(s.cache)+' Token']])
    +panel('模型用量明细',scopeText(r),rows.length?metricTable(rows,true):empty('没有符合条件的模型','请清除筛选或更换日期。'),
      rangeButtons('model-mode',modelMode,[['model','按模型'],['effort','按模型和推理强度']]))
    +'<div class="two even">'+panel('周额度用量估算','仅统计所选日期','<div class="rows">'
      +detailRow('当前筛选结果','',pp(s.quota))
      +(r.quota.outside?detailRow('其他会话或模型','',pp(r.quota.outside)):'')
      +detailRow('无法确认用途','可能来自其他设备或记录中断的时段',r.quota.from&&r.to>=iso.format(r.quota.from*1000)&&(!r.from||r.from<=iso.format(r.quota.to*1000))?pp(r.quota.unassigned):'无记录')+'</div>'
      +explain('额度是怎么算的？',quotaNote))
    +panel('按 API 价格估算','只用于比较模型，实际账单以账号为准','<div class="rows">'+detailRow('费用合计',s.unpriced?fmtTokens(s.unpriced)+' Token 无定价，未计入合计':'按标准价格计算',dollars(s.cost))+'</div>'
      +explain('什么是缓存命中率？','模型再次读取相同内容时，部分输入可以从缓存中读取。缓存命中率等于缓存输入除以全部输入。总 Token 已经包含缓存输入和推理用量。'))
    +'</div>'+panel('每 1% 周额度能用多少 Token','仅计算能对应到额度变化的 Token。用量越少，估算误差越大。',efficiency)+'</div>';
}
function tasksPage(r) {
  const ranked=projectsExpanded?r.projects:r.projects.slice(0,5);
  const sort=filters.tasks.sort;
  const rankValue=p=>sort==='quota'?p.quota:sort==='time'?p.active:p.total;
  const amount=p=>sort==='quota'?pp(p.quota):sort==='time'?activeTime(p):sort==='latest'?when(Date.parse(p.updated)):tokenCount(p.total);
  const max=Math.max(1,...ranked.map(x=>rankValue(x)??0));
  const projects=ranked.length?'<div class="rows projects">'+ranked.map(p=>`<button type="button" class="rline" data-project="${encode(p.id)}">
    <div><strong>${esc(p.name)}</strong><small>${p.sessions} 个会话 · ${sort==='time'?fmtTokens(p.total)+' Token':activeTime(p)}${p.quota!=null&&sort!=='quota'?' · 约用 '+pp(p.quota)+' 周额度':''}</small></div>
    <span class="amount">${amount(p)}</span>${sort!=='latest'?'<div class="meter bar"><span style="width:'+(rankValue(p)??0)/max*100+'%"></span></div>':''}</button>`).join('')+'</div>':empty('没有符合条件的项目');
  const rows=r.tasks.map(x=>['<button class="link" data-session="'+encode(x.id)+'">'+esc(sessionName(x))+'</button><span class="cell-sub">'+esc(x.project.name)+(x.archived?' · 已归档':'')+(x.incomplete?' · 部分记录缺失':'')+(x.retainedTokens?' · 含历史数据':'')+'</span>',
    esc(x.models.map(modelLabel).join(' / ')||'未记录'),esc(x.efforts.map(effortLabel).join(' / ')||'未记录'),activeTime(x),'<b>'+tokenCount(x.total)+'</b>',pp(x.quota),when(Date.parse(x.updated))]);
  const projectToggle=r.projects.length>5?'<button class="control" id="toggleProjects" aria-expanded="'+projectsExpanded+'">'+(projectsExpanded?'收起项目':'查看全部 '+r.projects.length+' 个项目')+'</button>':'';
  const ranking=({tokens:'Token 用量',quota:'估算的周额度用量',time:'运行时长',latest:'最近活动'})[sort];
  const sessions=panel('会话列表',r.summary.sessions+' 个会话 · 按'+ranking+'排序，子任务计入所属会话',
    rows.length?table(['会话 / 项目','模型','推理强度','运行时长','总 Token','周额度估算','最近活动'],rows)+pageInfo(r.page,Math.ceil(r.summary.sessions/r.pageSize),'page')
      :empty('没有符合条件的会话','请清除筛选或更换日期。'));
  const stats=minigrid([['项目',r.summary.projects+' 个',scopeText(r)],['会话',r.summary.sessions+' 个','包括已归档的会话'],['总 Token',fmtTokens(r.summary.total),'输入和输出之和'],['运行时长',activeTime(r.summary),'并行任务不重复计时']]);
  const summary='<div class="two even">'+panel('项目排行','按'+ranking+'排序，点击项目查看会话',projects,projectToggle)
    +panel('每日 Token 用量',scopeText(r),r.daily.length?chartMarkup('taskDaily','每日 Token 用量',true):empty('没有每日用量记录'))+'</div>';
  const filtered=filters.tasks.project||filters.tasks.q||filters.tasks.model||filters.tasks.effort;
  return '<div class="stack">'+filterBar(r,'tasks')+stats
    +(!filtered&&rows.length?'<button class="jump skip-list" data-scroll-list>直接查看会话 ↓</button>':'')
    +(!filtered&&rows.length?summary:'')+'<div id="session-list">'+sessions+'</div>'+(filtered&&rows.length?summary:'')
    +explain('周额度用量是怎么算的？',quotaNote)+'</div>';
}

const weekdays=['周一','周二','周三','周四','周五','周六','周日'];
const heatLabel = (d,h,ms) => weekdays[d]+' '+String(h).padStart(2,'0')+':00–'+String(h+1).padStart(2,'0')+':00 · 共 '+duration(ms);
function habitsPage(r) {
  const values=r.heat.flat(), peak=Math.max(0,...values), i=values.indexOf(peak);
  const active=peak>0?weekdays[Math.floor(i/24)]+' '+String(i%24).padStart(2,'0')+':00':'暂无记录';
  const heat=[0,12].map(start=>{
    const axis='<span></span>'+Array.from({length:12},(_,j)=>'<span class="heat-axis">'+(j%2===0?String(j+start).padStart(2,'0'):'')+'</span>').join('');
    const cells=r.heat.map((line,d)=>'<span class="heat-day">'+weekdays[d]+'</span>'+line.slice(start,start+12).map((ms,j)=>{
      const h=j+start, text=heatLabel(d,h,ms), selected=d*24+h===i;
      return '<button type="button" class="heat-cell" data-heat="'+(d*24+h)+'" data-reading="'+text+'" title="'+text+'" aria-label="'+text+'" aria-pressed="'+selected+'" tabindex="'+(selected?0:-1)+'" style="--strength:'+(peak?Math.round(ms/peak*98):0)+'%"></button>';
    }).join('')).join('');
    return '<div class="heat">'+axis+cells+'</div>';
  }).join('');
  const byWeek=r.heat.map(a=>a.reduce((n,x)=>n+x,0));
  const weekday=byWeek.map((ms,i)=>`<div class="weekday"><span>${weekdays[i]}</span><div class="meter"><span style="width:${ms/Math.max(1,...byWeek)*100}%"></span></div><strong>${timeSpent(ms)}</strong></div>`).join('');
  const high=r.tasks.filter(x=>x.total>0).slice(0,5).map(x=>detailRow(sessionName(x),x.project.name,fmtTokens(x.total)+' Token',x.id)).join('');
  const covered=r.daily.filter(d=>d.quota>0);
  const quota=covered.reduce((n,row)=>n+row.quota,0);
  const history=covered.length?table(['日期','周额度估算','每 1% 的 Token 数'],covered.slice(-15).reverse().map(d=>[d.date,pp(d.quota),tokenCount(d.quotaTokens/d.quota)])):empty('没有足够的记录','需要同一时段的账号额度变化和本机会话用量。');
  return '<div class="stack">'+filterBar(r,'habits')
    +minigrid([['总运行时长',activeTime(r.summary),'并行任务不重复计时'],['最忙时段',active,peak>0?'累计 '+timeSpent(peak):'没有时长记录'],
      ['运行 1 小时用量',r.quota.active&&quota?pp(quota/(r.quota.active/3600000)):'无法估算','按周额度估算'],['会话数',r.summary.sessions,scopeText(r)]])
    +panel('常用时段','颜色越深，累计运行时间越长。点击格子查看时长。',peak?'<p id="heat-reading" class="heat-reading" aria-live="polite">'+heatLabel(Math.floor(i/24),i%24,peak)+'</p><div class="heat-wrap" role="group" aria-label="每周各时段的运行时长">'+heat+'</div>':empty('没有运行时长记录'))
    +'<div class="two">'+panel('每天运行时长','',r.daily.some(x=>x.active>0)?chartMarkup('habitDaily','每天运行时长'):empty('当前范围没有运行时长记录'))+panel('按星期统计','',peak?weekday:empty('没有运行时长记录'))+'</div>'
    +'<div class="two even">'+panel('用量最高的会话','按 Token 用量排序',high?'<div class="rows">'+high+'</div>':empty('没有会话记录'))
    +panel('每天用了多少额度','最近 15 个有估算结果的日期',history)+'</div>'
    +explain('运行时长是怎么算的？','统计从任务开始到结束的时间，包含任务等待。未结束的任务只算到最后一次记录用量时。多个任务同时运行的时段只计一次。')+'</div>';
}
const logProblem=m=>!!(m?.stale||m?.failed||m?.snapshotFailed||m?.errors?.length);

function comparison(c) {
  const info=c?.comparison;
  if(!info?.days)return '';
  const n=info.differences.length;
  const result=info.differences.filter(x=>!x.explained).length;
  const text=`已核对 ${info.days} 天，${info.days-n} 天完全一致`+(n>result?'，'+(n-result)+' 天的差额来自保留的历史记录':'')+(result?'，还有 '+result+' 天有差异':'')+'。';
  const tableBody=n?table(['日期','看板总 Token','报表总 Token','相差 Token','原因'],info.differences.slice().reverse().map(x=>[
    x.date,whole.format(x.total),whole.format(x.offline),whole.format(x.total-x.offline),x.explained?'原日志已不在目录中，看板保留了之前的统计':'两个来源结果不同，待核对'])):'';
  return panel('每日用量核对','截至 '+info.through+'，不包含生成报表当天','<p class="compare-text">'+text+'</p>'+tableBody);
}
function systemPage(s,cc) {
  const m=s.monitor,c=s.ccusage,q=s.quota;
  const comp=(name,key,state,last,note)=>{
    const version=s.sourceVersions?.[key]?.version;
    return '<div class="status-item"><div class="card-title"><h3>'+name+'</h3>'+state+'</div><p>最近更新 <b>'+when(last)+'</b></p><p>'+esc(note)+'</p>'
      +(version?'<small class="component-version">'+esc({tracker:'AI Usage Tracker',monitor:'codex-monitor',ccusage:'ccusage'}[key])+' '+esc(version)+'</small>':'')+'</div>';
  };
  const quotaLate=!!q.error||q.windows['seven-day'].stale;
  const logIssue=logProblem(m);
  const quotaNote=q.error?(quotaErrorText(q.error)+(q.nextAt?'，预计 '+when(q.nextAt*1000)+' 重试。':'')):'约每 '+q.interval+' 秒查询一次。'+(q.windows['five-hour'].forecastReason==='unavailable'?'当前账号只提供周额度。':'');
  const files=m?'已检查 '+(m.scanned??0)+' / '+(m.files??0)+' 份日志，'+(m.errors?.length||0)+' 份读取失败。':'正在等待首次检查。';
  const logs=m?.failed||m?.snapshotFailed?'无法读取会话日志，请核对 Codex 目录。已有统计会保留。':files+(m?.lastUsage?'最近一次使用 '+when(m.lastUsage)+'。':'');
  const components='<div class="status-list">'+comp('账号额度','tracker',badge(q.error?'正在重试':quotaLate?'等待更新':q.at?'正常':'等待读取',quotaLate?'warn':'tint'),q.at*1000,quotaNote)
    +comp('本机会话日志','monitor',badge(logIssue?'需要检查':m?.scanning?'正在读取':m?'正常':'等待读取',logIssue?'warn':'tint'),logIssue?s.snapshotAt:m?.at,logs)
    +comp('每日报表','ccusage',badge(c?.error?'生成失败':c?.progress==='running'?'正在生成':c?.stale?'未按时更新':c?.at?'已生成':'等待生成',c?.error||c?.stale?'warn':'tint'),c?.at,
      c?.error||(c?.progress==='running'?'正在读取日志，当前显示上一份报表。':'每天 04:40 开始生成。新用量请看总览。'))+'</div>';
  const all=(cc?.report??[]).slice().sort((a,b)=>String(b.period).localeCompare(String(a.period)));
  const period=row=>ccType==='session'&&Number.isFinite(Date.parse(row.period))?
    iso.format(Date.parse(row.period))+' '+timeAxis(Date.parse(row.period)):row.period;
  function reportLabel(row){
    if(ccType==='session')return esc(row.session)+'<span class="cell-sub">'+esc(period(row))+'</span>';
    const cutoff=cc?.at?iso.format(cc.at):'';
    const partial=row.period && cutoff.startsWith(row.period);
    return esc(row.period)+(partial?'<span class="cell-sub">截至 '+(ccType==='monthly'?dateText(cc.at):timeAxis(cc.at))+'</span>':'');
  }
  const matching=ccQuery?all.filter(row=>[row.session,period(row)].some(value=>String(value??'').toLowerCase().includes(ccQuery.toLowerCase()))):all;
  const perPage=12, pages=Math.max(1,Math.ceil(matching.length/perPage)), page=Math.min(ccPage,pages);
  const rows=matching.slice((page-1)*perPage,page*perPage);
  const reportTable=rows.length?table([ccType==='session'?'会话 ID':ccType==='monthly'?'月份':'日期','总 Token','输入 Token','输出 Token','缓存命中率'],
    rows.map(x=>[reportLabel(x),
      tokenCount(x.total),tokenCount(x.input),tokenCount(x.output),cacheDetail(x)]))+pageInfo(page,pages,'cc-page')
    :!cc?empty('报表读取失败','请稍后刷新。'):ccQuery?empty('没有匹配的记录','清空搜索即可查看全部。'):c?.progress==='done'?empty('还没有用量记录','下一次生成报表时会读取新的会话。'):empty('暂无报表','生成完成后即可浏览。');
  const errors=(m?.errors||[]).slice(0,12).map(x=>detailRow(x.session||'日志文件',x.reason,'读取失败')).join('');
  const retained=m?.missing?'<p class="history-note">'+m.missing+' 份旧日志已不在原目录。看板保留了它们的统计'+(m.retainedTokens?'，共 '+whole.format(m.retainedTokens)+' 个 Token':'')+'。每日报表只读取当前文件。</p>':'';
  return '<div class="stack">'+panel('更新状态','',components+retained)
    +(errors?panel('未读到的日志','暂时使用上次读取的结果。','<div class="rows">'+errors+'</div>'):'')
    +comparison(c)
    +'<div id="cc-report">'+panel('用量报表（ccusage）','共 '+whole.format(all.length)+' 条'+(ccQuery?' · 找到 '+whole.format(matching.length)+' 条':'')
      +' · '+(cc?.at?'生成于 '+when(cc.at):'尚未生成'),
      (all.length?'<label class="cc-search">搜索<input id="ccQuery" type="search" placeholder="'+(ccType==='session'?'会话 ID 或日期':ccType==='monthly'?'输入月份，如 2026-12':'输入日期，如 2026-12-01')+'" value="'+esc(ccQuery)+'"></label>':'')
      +(ccType==='session'?'<p class="secondary">这份报表单独列出子会话。「项目与会话」已将子会话合并到所属会话。</p>':'')+reportTable,
      '<div class="tools">'+rangeButtons('cc',ccType,[['daily','每日'],['monthly','每月'],['session','会话']])
      +(all.length?'<a class="control" download="ccusage-'+ccType+'.json" href="/api/ccusage?type='+ccType+'">下载 JSON</a>':'')+'</div>')+'</div>'
    +explain('账号额度和本机用量有什么区别？','账号额度来自 Codex，包含这个账号在所有设备上的使用。Token 来自这台服务器的会话日志。模型和会话的周额度、API 费用都是估算值。')+'</div>';
}

function dialog(id) {
  const r=report?.tasks.find(x=>x.id===id);
  if(!r)return;
  const range=scopeText(report);
  $('#dialog-body').innerHTML='<h3>'+esc(sessionName(r))+'</h3><p class="secondary">'+esc(r.project.name)+' · '+range+'</p><div class="rows">'
    +detailRow('总 Token','输入和输出之和',whole.format(r.total))+detailRow('输入 Token','包含缓存',whole.format(r.input))
    +detailRow('未缓存的输入','',whole.format(r.input-r.cache))
    +detailRow('缓存命中率',whole.format(r.cache)+' Token 来自缓存',cacheRate(r))
    +detailRow('输出 Token',whole.format(r.reasoning)+' Token 用于推理',whole.format(r.output))
    +detailRow('运行时长',(r.partial?'含未结束的任务，计至最后一次记录。':'')+'最近活动 '+when(Date.parse(r.updated)),activeTime(r))
    +detailRow('周额度估算',r.quota==null?'没有可对应的额度变化':'按同一时段的账号用量估算',pp(r.quota))
    +detailRow('API 费用估算',r.unpriced?whole.format(r.unpriced)+' Token 没有参考价格':'按公开 API 价格换算',dollars(r.cost))+'</div>'
    +'<h3 class="detail-section">模型明细</h3>'+(r.breakdown?.length?metricTable(r.breakdown):empty('这段时间没有单独记录模型明细'))
    +'<div class="detail-section"><p class="subtle">会话 ID '+esc(r.id)+'</p><button class="control" id="sessionTrend">查看此会话的每日用量</button></div>';
  $('#sessionTrend').onclick=()=>{
    const current=filters[getPage()]||filters.tasks;
    filters.tasks={...current,q:r.id,page:1};
    $('#details').close();
    if(getPage()==='tasks')load(false).then(()=>$('#taskDaily')?.scrollIntoView({block:'center'}));
    else {scrollToTrend=true;location.hash='tasks';}
  };
  $('#details').showModal();
}
function notices(s) {
  const banner=$('#banner');
  const issues=[];
  const localOnly=!s.quota.at && !!s.quota.error;
  if(localOnly) {
    if(getPage()==='overview')issues.push([false,'暂时查不到账号额度。看板会自动重试，本机用量可单独统计。']);
  } else if(s.quota.error||s.quota.windows['seven-day'].stale)issues.push([true,(quotaErrorText(s.quota.error)||'账号额度尚未更新')+(s.quota.at?'。当前显示 '+when(s.quota.at*1000)+' 的额度。':'。')+(s.quota.nextAt*1000>Date.now()?'预计 '+timeAxis(s.quota.nextAt*1000)+' 重试。':'')]);
  if(s.monitor?.scanning)issues.push([false,'正在读取本机日志 · 已检查 '+s.monitor.scanned+' / '+s.monitor.files+' 个文件。']);
  if(logProblem(s.monitor))issues.push([true,'本机会话更新异常。请在「数据来源」查看详情。']);
  if(s.ccusage?.error||s.ccusage?.stale)issues.push([true,'每日报表未按时更新，请在「数据来源」查看详情。']);
  for(const text of reportWarnings)issues.push([true,text]);
  const recent=s.quota.notices.find(x=>{
    const [kind,cycle]=x.key.split(':');
    const w=s.quota.windows[kind];
    return w?.current?.cycle===Number(cycle)&&!w.stale&&Date.now()-x.at*1000<86400000&&
      (x.kind!=='exhaustion'||w.forecast?.state==='projected'&&w.forecast.eta*1000-Date.now()<7200000);
  });
  const show=recent&&localStorage.getItem('notice-dismissed:'+recent.key)!=='yes';
  banner.innerHTML=issues.map(([error,text])=>'<div class="notice '+(error?'error':'')+'"><span aria-hidden="true">'+(error?'⚠':'◷')+'</span><span>'+esc(text)+'</span></div>').join('')
    +(show?'<div id="quotaNotification" class="notice '+(recent.kind==='reset'?'':'error')+'"><span aria-hidden="true">◉</span><span>'+esc(reminderText(recent))+' · '+dateText(recent.at*1000)+'</span><button class="link" id="dismissNotice" aria-label="关闭这一条额度通知">关闭</button></div>':'');
  if(show)$('#dismissNotice').onclick=()=>{localStorage.setItem('notice-dismissed:'+recent.key,'yes');notices(s);};
  const issue=issues.some(([err])=>err);
  setConnection(issue?'bad':'good',issue?'更新异常':localOnly?'本机统计':s.monitor&&s.quota.at?'更新正常':'正在更新');
}
let searchTimer,scrollToTrend=false;
function search(input,action) {
  if(!input)return;
  const apply=()=>{clearTimeout(searchTimer);if(input.isConnected)action(input.value.trim());};
  input.oninput=e=>{clearTimeout(searchTimer);if(!e.isComposing)searchTimer=setTimeout(apply,320);};
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)apply();};
}
function openTasks(options) {
  filters.tasks={...defaultFilters(),...options,page:1};
  projectsExpanded=false;
  location.hash='tasks';
}
function bind(page) {
  const change=()=>load(false);
  if(page==='overview'){
    const taskLink=$('a.jump[href="#tasks"]');
    if(taskLink)taskLink.onclick=()=>{filters.tasks=defaultFilters();projectsExpanded=false;};
    const trendLink=$('a.jump[href="#quota"]');
    if(trendLink)trendLink.onclick=()=>{Object.assign(trendFilters,{range:overviewHours,kind:'seven-day',cycle:''});quotaMetric='remaining';};
  }
  for(const btn of $$('[data-overview-range]'))btn.onclick=()=>{overviewHours=btn.dataset.overviewRange;change();};
  for(const btn of $$('[data-overview-metric]'))btn.onclick=()=>{overviewMetric=btn.dataset.overviewMetric;render(page);};
  for(const btn of $$('[data-open-project]'))btn.onclick=()=>openTasks({project:decoded(btn.dataset.openProject)});
  for(const btn of $$('[data-open-model]'))btn.onclick=()=>openTasks({...filters.models,model:decoded(btn.dataset.openModel),effort:decoded(btn.dataset.effort)||filters.models.effort});
  if($('[data-today]'))$('[data-today]').onclick=()=>openTasks({range:'today',sort:'latest'});
  const showSessions=()=>$('#session-list')?.scrollIntoView({block:'start'});
  if($('[data-scroll-list]'))$('[data-scroll-list]').onclick=showSessions;
  for(const e of $$('[data-filter]',view))e.onchange=()=>{
    const f=filters[page];f[e.dataset.filter]=e.value;f.page=1;
    if(e.dataset.filter==='range'&&e.value==='custom'){
      f.to=f.to||iso.format(Date.now());f.from=f.from||iso.format(Date.now()-6*86400000);
    }
    change();
  };
  const apply=$('#applyDates');
  if(apply)apply.onclick=()=>{const f=filters[page]; const from=$('[data-date=from]').value,to=$('[data-date=to]').value;
    if(!from||!to||from>to||to>iso.format(Date.now())){$('#banner').innerHTML='<p class="notice error" role="alert">开始日期不能晚于结束日期，结束日期不能超过今天。</p>';return;}
    f.from=from;f.to=to;f.page=1;change();
  };
  search($('#query'),value=>{filters.tasks.q=value;filters.tasks.page=1;change();});
  const clear=$('#resetFilters');if(clear)clear.onclick=()=>{filters[page]=defaultFilters();change();};
  const toggle=$('#toggleProjects');if(toggle)toggle.onclick=()=>{projectsExpanded=!projectsExpanded;render(page);$('#toggleProjects')?.focus();};
  for(const btn of $$('[data-project]',view))btn.onclick=async()=>{filters.tasks.project=decoded(btn.dataset.project);filters.tasks.page=1;await change();showSessions();};
  for(const btn of $$('[data-page]',view))btn.onclick=async()=>{filters.tasks.page=+btn.dataset.page;await change();showSessions();};
  for(const btn of $$('[data-session]',view))btn.onclick=()=>dialog(decoded(btn.dataset.session));
  for(const btn of $$('[data-trend-range]',view))btn.onclick=()=>{trendFilters.range=btn.dataset.trendRange;change();};
  for(const btn of $$('[data-model-mode]',view))btn.onclick=()=>{modelMode=btn.dataset.modelMode;render(page);};
  for(const btn of $$('[data-quota-metric]',view))btn.onclick=()=>{quotaMetric=btn.dataset.quotaMetric;render(page);};
  for(const btn of $$('[data-cc]',view))btn.onclick=()=>{ccType=btn.dataset.cc;ccPage=1;ccQuery='';change();};
  for(const btn of $$('[data-cc-page]',view))btn.onclick=()=>{ccPage=+btn.dataset.ccPage;render(page,ccData);$('#cc-report').scrollIntoView();};
  search($('#ccQuery'),value=>{ccQuery=value;ccPage=1;render(page,ccData);});
  const heatCells=$$('[data-heat]',view).sort((a,b)=>+a.dataset.heat-+b.dataset.heat);
  const chooseHeat=cell=>{
    const previous=$('[data-heat][aria-pressed=true]',view);
    previous.setAttribute('aria-pressed','false');previous.tabIndex=-1;
    cell.setAttribute('aria-pressed','true');cell.tabIndex=0;
    $('#heat-reading').textContent=cell.dataset.reading;
  };
  for(const cell of heatCells){
    cell.onclick=()=>chooseHeat(cell);
    cell.onkeydown=e=>{
      const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-24,ArrowDown:24}[e.key];
      if(!step)return;
      e.preventDefault();
      const next=heatCells[Math.min(167,Math.max(0,+cell.dataset.heat+step))];
      chooseHeat(next);next.focus();
    };
  }
  if($('#window'))$('#window').onchange=e=>{trendFilters.kind=e.target.value;trendFilters.cycle='';change();};
  if($('#cycle'))$('#cycle').onchange=e=>{trendFilters.cycle=e.target.value;change();};
}
function render(page,cc) {
  const input=view.querySelector('input[type="search"]:focus');
  const opened=$$('details[open] summary',view).map(el=>el.textContent);
  const heat=$('[data-heat][aria-pressed=true]')?.dataset.heat;
  clearCharts();
  view.innerHTML=({overview:()=>overview(status,report,quotaTrend),quota:()=>trendPage(status,quotaTrend),models:()=>modelsPage(report),
    tasks:()=>tasksPage(report),habits:()=>habitsPage(report),system:()=>systemPage(status,cc)})[page]();
  bind(page);
  if(input){
    const next=document.getElementById(input.id);
    if(next){next.focus({preventScroll:true});next.setSelectionRange(input.selectionStart,input.selectionEnd);}
  }
  if(heat && page==='habits')$('[data-heat="'+heat+'"]')?.click();
  for(const el of $$('details summary',view))if(opened.includes(el.textContent))el.parentNode.open=true;
  if(['overview','quota'].includes(page)&&quotaTrend)percentChart('quotaChart',quotaTrend,page==='overview');
  if(page==='overview'&&report)dailyChart('overviewDaily',report.daily,overviewMetric);
  if(page==='tasks')dailyChart('taskDaily',report.daily,'tokens');
  if(page==='habits')dailyChart('habitDaily',report.daily,'active');
  notices(status);clock();
}
let currentPage;
async function load(initial=false) {
  const page=getPage();
  const switchPage=page!==currentPage;
  currentPage=page;
  const id=++generation;
  activeRequest?.abort();
  activeRequest=new AbortController();
  const signal=AbortSignal.any([activeRequest.signal,AbortSignal.timeout(15000)]);
  nav(page);
  view.setAttribute('aria-busy','true');$('#refresh').disabled=true;
  if(initial||switchPage){
    clearCharts(); setConnection('good','正在读取'); $('#banner').innerHTML='';
    view.innerHTML='<div class="skeleton-grid" role="status" aria-label="正在读取数据"><div></div><div></div><div></div></div>';
  }
  try {
    const reads=[api('status',signal)];
    if(page==='system')reads.push(api('ccusage?type='+ccType,signal));
    else if(page==='quota')reads.push(api('trend?'+new URLSearchParams(trendFilters),signal));
    else {
      const p=new URLSearchParams(filters[page]||{range:'7d'});
      if(page==='tasks'&&matchMedia('(max-width:760px)').matches)p.set('size','10');
      reads.push(api('report?'+p,signal));
    }
    if(page==='overview')reads.push(api('trend?range='+overviewHours+'&kind=seven-day',signal));
    const [s,a,b]=await Promise.allSettled(reads);
    if(id!==generation)return;
    if(signal.aborted)throw new Error('等待数据超时');
    if(s.status==='rejected')throw s.reason;
    if(!['overview','system'].includes(page)&&a.status==='rejected')throw a.reason;
    status=s.value;
    reportWarnings=[];
    if(['overview','models','tasks','habits'].includes(page)){
      report=a.value??null;
      if(!report)reportWarnings.push('暂时读不到本机用量，账户额度仍可查看。');
    }
    if(page==='quota'||page==='overview'){
      quotaTrend=(page==='quota'?a.value:b?.value)??null;
      if(!quotaTrend)reportWarnings.push('暂时读不到额度曲线。');
    }
    if(page==='system'){
      ccData=a.value??null;
      if(!ccData)reportWarnings.push('暂时读不到报表，仍可查看各来源的更新状态。');
    }
    render(page,page==='system'?ccData:null);
    if(scrollToTrend && page==='tasks'){$('#taskDaily')?.scrollIntoView({block:'center'});scrollToTrend=false;}
  }catch(e){
    if(id!==generation)return;
    const message=e.message==='Failed to fetch'?'无法连接到看板':e.message;
    setConnection('bad','连接异常');
    if(!initial&&!switchPage&&status&&!$('.skeleton-grid',view)) $('#banner').innerHTML='<div class="notice error" role="alert">'+esc(message)+'。显示上一份数据。 <button class="link" id="retry">重试</button></div>';
    else view.innerHTML=panel('数据读取失败','',empty('暂时无法读取本机数据',message)+'<button class="control" id="retry">重新连接</button>');
    $('#retry').onclick=()=>load(false);
  }finally{
    if(id===generation){view.setAttribute('aria-busy','false');$('#refresh').disabled=false;}
  }
}
$('.skip').onclick=event=>{
  event.preventDefault();
  const main=$('#main-content');
  main.focus({preventScroll:true});
  main.scrollIntoView();
};
$('#refresh').onclick=()=>load(false);
addEventListener('hashchange',()=>{if($('#details').open)$('#details').close();load(false);scrollTo(0,0);});
function autoRefresh(){
  if(!document.hidden&&!$('#details').open&&!$('#refresh').disabled&&!view.querySelector('input:focus,select:focus'))load(false);
}
setInterval(autoRefresh,60000);
document.addEventListener('visibilitychange',()=>{if(Date.now()-(status?.now||0)>45000)autoRefresh();});
load(true);
