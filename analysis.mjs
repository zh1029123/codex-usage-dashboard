import { day } from './config.mjs';

export const localDate = ms => {
  const d = new Date(ms);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
};
const startOf = s => new Date(s + 'T00:00:00').getTime();
export const unknown = '未识别';
const zero = () => ({ input: 0, output: 0, cache: 0, write: 0, total: 0, reasoning: 0, cost: null, unpriced: 0, count: 0 });
const modelKey = (model, effort) => JSON.stringify([model ?? unknown, effort ?? unknown]);
const add = (row, e) => {
  row.input += e[3]; row.output += e[4]; row.cache += e[5]; row.total += e[6];
  row.reasoning += e[8]; row.write += e[9]; row.count++;
  if (e[7] == null) row.unpriced += e[6];
  else row.cost = (row.cost ?? 0) + e[7];
};

export function unionIntervals(intervals, start = -Infinity, end = Infinity) {
  if(start>=end)return [];
  const sorted = intervals.filter(([a,b])=>a<end&&b>start).map(([a,b])=>[Math.max(a,start),Math.min(b,end)]).sort((a,b)=>a[0]-b[0]);
  const result = [];
  for (const t of sorted) {
    const previous = result.at(-1);
    if (previous && t[0] <= previous[1]) previous[1] = Math.max(previous[1],t[1]);
    else result.push(t);
  }
  return result;
}
const duration = intervals => intervals.reduce((n,[a,b])=>n+b-a,0);
const sumTime = (intervals, start, end) => duration(unionIntervals(intervals,start,end));
const byTotal = (a,b) => b.total-a.total || b.active-a.active;
const number = v => Number.isFinite(v) ? v : null;

// ccusage is a separate run. Only compare calendar days that had finished
// before it ran, and identify days where retained events explain the delta.
export function reconcileDaily(local, report, generatedAt) {
  if (!generatedAt || !local) return null;
  const cutoff=localDate(generatedAt);
  const remote=new Map(report.map(row=>[row.period,row.total]));
  const dates=[...new Set([...remote.keys(),...local.keys()])].filter(d=>d && d<cutoff).sort();
  const differences=[];
  for (const date of dates) {
    const {total=0,retained=0}=local.get(date)??{};
    const offline=remote.get(date)??0;
    if (total!==offline) differences.push({date,total,offline,retained,explained:total-offline===retained && retained>0});
  }
  return {days:dates.length,through:dates.at(-1)??null,differences};
}

export function parseRange(params, now) {
  const range = params.get('range') || '7d';
  const date = localDate(now);
  if (!['7d','30d','all','custom','today'].includes(range)) throw new Error('无效的日期范围');
  const from = range === 'all' ? null : range === 'custom' ? params.get('from') : localDate(startOf(date) - ((range === 'today' ? 1 : Number(range.slice(0,-1))) - 1) * day * 1000);
  const to = range === 'custom' ? params.get('to') : date;
  for (const d of [from, to]) if (d !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || localDate(startOf(d)) !== d)) throw new Error('请输入有效日期');
  if (!to || (range === 'custom' && (!from || from > to || to>date))) throw new Error('请输入有效的起止日期');
  return { range, from, to, begin: from ? startOf(from) : 0, end: Math.min(now, startOf(to) + day*1000 - 1) };
}

export function buildReport(snapshot, params, now, a) {
  const tasks = snapshot?.tasks ?? [];
  const {range,from,to,begin,end} = parseRange(params,now);
  const projectFilter = params.get('project') || '';
  const modelFilter = params.get('model') || '';
  const effortFilter = params.get('effort') || '';
  const textFilter = params.get('q')?.toLocaleLowerCase().trim() || '';
  const options = { projects: new Map(), models: new Set(), efforts: new Set() };
  const projects = new Map(), combos = new Map(), models = new Map(), days = new Map();
  const allIntervals = [], taskRows = [];
  const sums = zero(), heat = Array.from({length:7},()=>Array(24).fill(0));
  let allocated = 0, incomplete = 0, assignedInRange = 0, retainedTokens = 0;
  const hasSelection = projectFilter || modelFilter || effortFilter || textFilter;
  for (const t of tasks) {
    options.projects.set(t.project.id,t.project.name);
    for (let i=0;i<t.events.length;i++) {
      const e=t.events[i];
      options.models.add(e[1]??unknown);
      options.efforts.add(e[2]??unknown);
      if (hasSelection && e[0]!=null && e[0]>=begin && e[0]<=end) assignedInRange+=a.shares.get(t.id+':'+i)??0;
    }
    for (const turn of t.turns) {
      options.models.add(turn[2]??unknown);
      options.efforts.add(turn[3]??unknown);
    }
    if (projectFilter && t.project.id !== projectFilter) continue;
    if (textFilter && ![t.title,t.id,t.project.name].some(v=>v?.toLocaleLowerCase().includes(textFilter))) continue;
    const task = { id:t.id, title:t.title, project:t.project, archived:t.archived, incomplete:t.incomplete, started:t.started,
      ...zero(), quota:null, quotaTokens:0, retainedTokens:0 };
    let latest = 0;
    const taskModels = new Set(), taskEfforts = new Set(), taskBreakdown = new Map();
    function taskGroup(model,effort) {
      const key = modelKey(model,effort);
      if (!taskBreakdown.has(key)) taskBreakdown.set(key,{model,effort,...zero(),intervals:[],quota:null});
      return taskBreakdown.get(key);
    }
    for (let i=0;i<t.events.length;i++) {
      const e = t.events[i];
      if ((e[0] == null ? range !== 'all' : e[0]<begin || e[0]>end) || (modelFilter && (e[1]??unknown)!==modelFilter) ||
        (effortFilter && (e[2]??unknown)!==effortFilter)) continue;
      const share = a.shares.get(t.id+':'+i);
      if(e[10]) { task.retainedTokens+=e[6]; retainedTokens+=e[6]; }
      if(e[0]!=null) latest=Math.max(latest,e[0]);
      const model = e[1] ?? unknown, effort = e[2] ?? unknown;
      taskModels.add(model); taskEfforts.add(effort);
      const comboId = modelKey(model,effort);
      if (!combos.has(comboId)) combos.set(comboId,{model,effort,...zero(),intervals:[],quota:null,quotaTokens:0});
      if (!models.has(model)) models.set(model,{model,...zero(),intervals:[],quota:null,quotaTokens:0});
      if (e[0]!=null && !days.has(localDate(e[0]))) days.set(localDate(e[0]),{...zero(),active:0,quota:0});
      const timeBucket = e[0]==null ? null : days.get(localDate(e[0]));
      const breakdown = taskGroup(model,effort);
      for (const row of [task,sums,combos.get(comboId),models.get(model),breakdown,timeBucket].filter(Boolean)) add(row,e);
      if (share != null) {
        for (const row of [task,combos.get(comboId),models.get(model),breakdown,timeBucket].filter(Boolean)) {
          row.quota = (row.quota??0)+share;
          row.quotaTokens = (row.quotaTokens??0)+e[6];
        }
        allocated += share;
      }
    }
    const turns = t.turns.filter(([s,e,m,f])=>s<end&&e>begin&&(!modelFilter||(m??unknown)===modelFilter)&&(!effortFilter||(f??unknown)===effortFilter));
    for(const turn of turns) {
      allIntervals.push(turn);
      latest=Math.max(latest,Math.min(end,turn[1]));
      if (turn[4]) task.partial=true;
      const model = turn[2] ?? unknown, effort = turn[3] ?? unknown;
      taskModels.add(model); taskEfforts.add(effort);
      if (!models.has(model)) models.set(model,{model,...zero(),intervals:[],quota:null,quotaTokens:0});
      const combo = modelKey(model,effort);
      if (!combos.has(combo)) combos.set(combo,{model,effort,...zero(),intervals:[],quota:null,quotaTokens:0});
      models.get(model).intervals.push(turn);
      combos.get(combo).intervals.push(turn);
      taskGroup(model,effort).intervals.push(turn);
    }
    if (!task.count && !turns.length) continue;
    task.updated=latest?new Date(latest).toISOString():null;
    task.active = sumTime(turns,begin,end);
    task.models = [...taskModels];
    task.efforts = [...taskEfforts];
    task.breakdown = [...taskBreakdown.values()].map(({intervals,...row})=>({...row,active:sumTime(intervals,begin,end)})).sort(byTotal);
    incomplete += Number(task.incomplete);
    taskRows.push(task);
    const id = t.project.id;
    if (!projects.has(id)) projects.set(id,{...t.project,...zero(),quota:null,sessions:0,intervals:[]});
    const project = projects.get(id);
    if (task.updated && (!project.updated || project.updated<task.updated)) project.updated=task.updated;
    for (const field of ['input','output','cache','write','total','reasoning','unpriced','count']) project[field] += task[field];
    for (const field of ['cost','quota']) if (task[field] != null) project[field] = (project[field]??0) + task[field];
    project.sessions++;
    project.intervals.push(...turns);
  }
  const outside = hasSelection && assignedInRange-allocated>1e-9 ? assignedInRange-allocated : 0;
  const unassigned = a.unassignedEvents?.reduce((n,[ms,v])=>ms>=begin && ms<=end ? n+v:n,0) ?? a.unassigned;
  const intervals = unionIntervals(allIntervals,begin,end);
  for (const [start,stop] of intervals) {
    for (let at=start; at<stop;) {
      const d = new Date(at);
      const next = Math.min(stop,Math.floor(at/3600000)*3600000+3600000);
      const date = localDate(at);
      if (!days.has(date)) days.set(date,{...zero(),active:0,quota:0});
      days.get(date).active += next-at;
      heat[(d.getDay()+6)%7][d.getHours()] += next-at;
      at = next;
    }
  }
  const clean = ({intervals,...row})=>({...row,active:sumTime(intervals,begin,end)});
  const taskSort = params.get('sort') || 'tokens';
  if (!['tokens','quota','time','latest'].includes(taskSort)) throw new Error('无效的排序');
  const SORT = { tokens:byTotal, quota:(a,b)=>(b.quota??-1)-(a.quota??-1)||byTotal(a,b), time:(a,b)=>b.active-a.active, latest:(a,b)=>(b.updated||'').localeCompare(a.updated||'') };
  taskRows.sort(SORT[taskSort]);
  const pageSize = params.get('size')==='10'?10:25;
  const pages = Math.max(1,Math.ceil(taskRows.length/pageSize));
  const page = Math.max(1,Math.min(pages,Math.trunc(number(Number(params.get('page'))) || 1)));
  return { range,from,to, options: { projects:[...options.projects].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name)),
    models:[...options.models].sort(),efforts:[...options.efforts].sort() },
    summary:{...sums,active:duration(intervals),sessions:taskRows.length,projects:projects.size,incomplete,retainedTokens,quota:allocated||null},
    daily:[...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({date,...d})),
    projects:[...projects.values()].map(clean).sort(SORT[taskSort]),
    models:[...models.values()].map(clean).sort(byTotal),
    combinations:[...combos.values()].map(clean).sort(byTotal),
    heat,
    tasks:taskRows.slice((page-1)*pageSize,page*pageSize),page,pageSize,
    quota:{allocated,outside,unassigned,from:a.from??null,to:a.to??null,
      active:a.from&&a.to?sumTime(intervals,Math.max(begin,a.from*1000),Math.min(end,a.to*1000)):0},
  };
}
