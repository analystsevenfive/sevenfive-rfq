/*******************************************************************************
 * ระบบขอราคา — แผนกขาย (/sales/) และแผนกช่าง (/tech/) ใช้ไฟล์เดียวกัน (Preact + htm, ไม่ต้อง build)
 * หน้า: แดชบอร์ด (#/) · รายละเอียดงาน (#/job/…) · สร้าง (#/new) · แก้ไข (#/edit/…) · คัดลอก (#/copy/…)
 * ช่าง: ขอราคาอะไหล่ (#/new หรือ #/new/RP-… เมื่อเปิดจากงานซ่อม) · แจ้งซ่อม (#/new-rp)
 ******************************************************************************/
import { html, render, useState, useEffect, useMemo, useRef, useCallback }
  from 'https://cdn.jsdelivr.net/npm/htm@3.1.1/preact/standalone.module.js';
import * as api from './api.js';

/* =============================================================== utilities */
const TZ = 'Asia/Bangkok';
const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
function fmtDate(d) {
  if (!d) return '—';
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  return y && m && dd ? `${dd}/${m}/${y}` : String(d);
}
function fmtDT(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('th-TH', { timeZone: TZ, day: '2-digit', month: '2-digit',
    year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function daysSince(d) {
  if (!d) return 0;
  const start = new Date(String(d).slice(0, 10) + 'T00:00:00+07:00');
  const today = new Date(todayISO() + 'T00:00:00+07:00');
  return Math.max(0, Math.round((today - start) / 86400000));
}
const money = v => (v === null || v === undefined || v === '') ? '' :
  Number(v).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const isHttp = u => /^https?:\/\//i.test(String(u || ''));
const uid = () => Math.random().toString(36).slice(2, 10);
function useDebounced(fn, ms) {
  const t = useRef();
  return useCallback((...a) => { clearTimeout(t.current); t.current = setTimeout(() => fn(...a), ms); }, [fn, ms]);
}

/* ==================================================================== icons */
const ICONS = {
  plus: 'M12 5v14M5 12h14', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  x: 'M6 6l12 12M18 6 6 18', back: 'M15 18l-6-6 6-6', file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3', check: 'M5 12l5 5 9-10',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10', refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  chevron: 'M6 9l6 6 6-6', bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0', clip: 'M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7'
};
const Icon = ({ n, s = 18 }) => html`<svg width=${s} height=${s} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[n]} /></svg>`;

const StatusChip = ({ status, type }) =>
  html`<span class=${'chip st-' + api.stageOf(status, type)}>${status || 'ไม่ระบุ'}</span>`;
const TYPE_LABEL = { SQ: 'ขอราคา', QT: 'ขอราคาอะไหล่', RP: 'แจ้งซ่อม' };
const TypeTag = ({ type }) => api.IS_TECH ? html`<span class=${'tag type-' + type}>${TYPE_LABEL[type] || type}</span>` : '';
const docTypeOf = no => String(no || '').toUpperCase().startsWith('RP-') ? 'RP' : String(no || '').toUpperCase().startsWith('QT-') ? 'QT' : 'SQ';

/* ================================================================== routing */
function parseHash() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [view, arg] = h.split('/');
  if (view === 'new') return { view: 'form', mode: 'new', type: api.IS_TECH ? 'QT' : 'SQ', link: arg || '' };
  if (view === 'new-rp' && api.IS_TECH) return { view: 'form', mode: 'new', type: 'RP' };
  if (view === 'edit' && arg) return { view: 'form', mode: 'edit', jobNo: arg, type: docTypeOf(arg) };
  if (view === 'copy' && arg) return { view: 'form', mode: 'copy', jobNo: arg, type: docTypeOf(arg) };
  if (view === 'job' && arg) return { view: 'board', jobNo: arg };
  return { view: 'board' };
}
const go = path => { location.hash = '#/' + path; };

/* =================================================================== toasts */
let pushToast = () => {};
function Toasts() {
  const [list, setList] = useState([]);
  pushToast = (msg, type = 'ok') => {
    const id = uid();
    setList(l => [...l, { id, msg, type }]);
    setTimeout(() => setList(l => l.filter(t => t.id !== id)), type === 'error' ? 7000 : 3500);
  };
  return html`<div class="toasts" role="status" aria-live="polite">
    ${list.map(t => html`<div key=${t.id} class=${'toast ' + t.type}>${t.msg}</div>`)}</div>`;
}
const toast = (m, t) => pushToast(m, t);
const fail = e => { console.error(e); toast(e.message || String(e), 'error'); };

/* ===================================================================== app */
function App() {
  const [auth, setAuth] = useState({ state: 'loading' });
  const [route, setRoute] = useState(parseHash());
  const [rows, setRows] = useState(null);
  const [loadedAt, setLoadedAt] = useState(null);

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    (async () => {
      const session = await api.currentSession();
      if (!session) return setAuth({ state: 'login' });
      const email = (session.user.email || '').toLowerCase();
      try {
        const me = await api.loadMe(email);
        if (!me || !api.ALLOWED_DEPTS.includes(me.dept)) return setAuth({ state: 'denied', email });
        setAuth({ state: 'ok', me });
      } catch (e) { setAuth({ state: 'denied', email, error: e.message }); }
    })();
    const { data } = api.sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') location.reload(); });
    return () => data.subscription.unsubscribe();
  }, []);

  const refresh = useCallback(async () => {
    try { setRows(await api.loadBoard()); setLoadedAt(new Date()); } catch (e) { fail(e); }
  }, []);
  useEffect(() => {
    if (auth.state !== 'ok') return;
    refresh();
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    return () => clearInterval(t);
  }, [auth.state]);

  if (auth.state === 'loading') return html`<div class="gate"><div class="spinner" aria-label="กำลังโหลด"></div></div>`;
  if (auth.state === 'login') return html`<${Gate}>
    <p class="muted">เข้าสู่ระบบด้วยบัญชี Google ที่ได้รับสิทธิ์</p>
    <button class="btn primary lg" onClick=${() => api.login().catch(fail)}>เข้าสู่ระบบด้วย Google</button></${Gate}>`;
  if (auth.state === 'denied') return html`<${Gate}>
    <p class="danger-text">บัญชี <b>${auth.email}</b> ยังไม่มีสิทธิ์ใช้งานระบบ${api.DEPT_NAME}</p>
    <p class="muted small">กรุณาแจ้งผู้ดูแลระบบให้เพิ่มสิทธิ์${auth.error ? ` (${auth.error})` : ''}</p>
    <button class="btn" onClick=${api.logout}>เปลี่ยนบัญชี</button></${Gate}>`;

  const me = auth.me;
  return html`
    <${TopBar} me=${me} view=${route.view} />
    ${route.view === 'form' && route.type === 'RP'
      ? html`<${RepairForm} key=${route.mode + (route.jobNo || '')} mode=${route.mode} jobNo=${route.jobNo} me=${me}
          onSaved=${no => { refresh(); go('job/' + no); }} />`
      : route.view === 'form'
      ? html`<${JobForm} key=${route.mode + (route.jobNo || '') + (route.link || '')} mode=${route.mode} jobNo=${route.jobNo}
          type=${route.type} link=${route.link} me=${me} onSaved=${no => { refresh(); go('job/' + no); }} />`
      : html`<${Board} rows=${rows} me=${me} loadedAt=${loadedAt} onRefresh=${refresh} />`}
    ${route.view === 'board' && route.jobNo && html`<${Drawer} key=${route.jobNo} jobNo=${route.jobNo} me=${me}
        onClose=${() => go('')} onChanged=${refresh} />`}
    <${Toasts} />`;
}

const Gate = ({ children }) => html`<div class="gate"><div class="gate-card">
  <div class="brand-mark lg">75</div><h1>ระบบขอราคา · ${api.DEPT_NAME}</h1>${children}</div></div>`;

function TopBar({ me, view }) {
  const h = location.hash;
  return html`<header class="topbar">
    <a class="brand" href="#/"><span class="brand-mark">75</span><span>ระบบขอราคา</span><span class="pill">${api.DEPT_NAME}</span></a>
    ${api.IS_TECH ? html`<nav class="topnav" aria-label="เมนูหลัก">
      <a href="#/" class=${view === 'board' ? 'active' : ''}>งานทั้งหมด</a>
      <a href="#/new" class=${view === 'form' && !h.startsWith('#/new-rp') ? 'active' : ''}>ขอราคาอะไหล่</a>
      <a href="#/new-rp" class=${h.startsWith('#/new-rp') ? 'active' : ''}>แจ้งซ่อม</a>
    </nav>` : html`<nav class="topnav" aria-label="เมนูหลัก">
      <a href="#/" class=${view === 'board' ? 'active' : ''}>งานขอราคา</a>
      <a href="#/new" class=${view === 'form' ? 'active' : ''}>สร้างเอกสารใหม่</a>
    </nav>`}
    <div class="user">
      <${Bell} />
      <span class="avatar" aria-hidden="true">${(me.display_name || me.email)[0].toUpperCase()}</span>
      <span class="user-name">${me.display_name || me.email}</span>
      <button class="icon-btn" aria-label="ออกจากระบบ" title="ออกจากระบบ"
        onClick=${() => confirm('ออกจากระบบ?') && api.logout()}><${Icon} n="logout" /></button>
    </div>
  </header>`;
}

/* ==================================================================== bell */
function Bell() {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [mail, setMail] = useState(null);   // null = ยังไม่โหลด / ยังไม่ได้รัน 007
  const box = useRef();
  const load = useCallback(() => api.loadInbox().then(setItems).catch(() => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
    const close = e => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('click', close);
    return () => { clearInterval(t); document.removeEventListener('click', close); };
  }, []);
  const unread = items.filter(i => !i.read_at);
  async function openItem(i) {
    setOpen(false);
    if (!i.read_at) { await api.markRead([i.id]).catch(fail); load(); }
    if (i.job_no) go('job/' + i.job_no);
  }
  return html`<div class="bell" ref=${box}>
    <button class="icon-btn" aria-label=${'การแจ้งเตือน' + (unread.length ? ` (${unread.length} ใหม่)` : '')}
      aria-expanded=${open} onClick=${() => { setOpen(!open); if (!open) { load(); api.getEmailNotify().then(setMail).catch(() => {}); } }}>
      <${Icon} n="bell" />${unread.length > 0 && html`<span class="bell-dot">${unread.length > 9 ? '9+' : unread.length}</span>`}</button>
    ${open && html`<div class="bell-panel">
      <div class="bell-head"><b>การแจ้งเตือน</b>
        ${unread.length > 0 && html`<button class="link-btn" onClick=${async () => { await api.markRead(null).catch(fail); load(); }}>อ่านทั้งหมด</button>`}</div>
      ${!items.length && html`<p class="muted small pad">ยังไม่มีการแจ้งเตือน</p>`}
      ${items.map(i => html`<button key=${i.id} class=${'bell-item' + (i.read_at ? '' : ' unread')} onClick=${() => openItem(i)}>
        <div class="small"><b>${i.job_no || ''}</b> ${i.message}</div><div class="muted xsmall">${fmtDT(i.created_at)}</div></button>`)}
      ${mail !== null && html`<label class="bell-mail"><input type="checkbox" checked=${mail}
        onChange=${async e => { const v = e.target.checked; setMail(v); try { await api.setEmailNotify(v); } catch (err) { setMail(!v); fail(err); } }} />
        ส่งการแจ้งเตือนที่ยังไม่ได้อ่านทางอีเมลด้วย</label>`}
    </div>`}
  </div>`;
}

/* =================================================================== board */
const KPI_DEFS = api.IS_TECH ? [
  { key: 'open', label: 'งานที่ยังเปิดอยู่', sub: 'ทุกงานที่ยังไม่ปิด/ยกเลิก', dot: '#7A5232' },
  { key: 'prep', label: 'ยังไม่ส่ง / แจ้งซ่อม', sub: 'ขอราคาที่ยังไม่ส่ง + งานซ่อมใหม่', dot: '#9C948B' },
  { key: 'wait', label: 'รอต่างประเทศ', sub: 'รอราคา / รอคำตอบโรงงาน', dot: '#E08A2E' },
  { key: 'priced', label: 'ได้ราคา / ได้คำตอบ', sub: 'พร้อมทำงานต่อ', dot: '#3B82C4' },
  { key: 'late', label: `ค้างเกิน ${api.LATE_DAYS} วัน`, sub: 'ยังไม่ได้คำตอบ ต้องติดตาม', dot: '#B42318' }
] : [
  { key: 'open', label: 'งานที่ยังเปิดอยู่', sub: 'ทุกงานที่ยังไม่ปิด/ยกเลิก', dot: '#7A5232' },
  { key: 'prep', label: 'เตรียมส่ง RFQ', sub: 'ยังไม่ส่งให้ต่างประเทศ', dot: '#9C948B' },
  { key: 'wait', label: 'รอราคา', sub: 'ต่างประเทศกำลังหาราคา', dot: '#E08A2E' },
  { key: 'priced', label: 'ได้ราคาแล้ว', sub: 'พร้อมเสนอลูกค้า', dot: '#3B82C4' },
  { key: 'late', label: `ค้างเกิน ${api.LATE_DAYS} วัน`, sub: 'ยังไม่ได้ราคา ต้องติดตาม', dot: '#B42318' }
];
// คอลัมน์ "คน" บนตาราง: ขายใช้พนักงานขาย ช่างใช้ผู้จัดทำ/ผู้แจ้ง
const PERSON = api.IS_TECH ? { key: 'created_by', label: 'ผู้แจ้ง' } : { key: 'sales_person', label: 'เซลส์' };

function Board({ rows, me, loadedAt, onRefresh }) {
  const [filter, setFilter] = useState('open');
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [limit, setLimit] = useState(100);
  const [fx, setFx] = useState({ status: '', sales: '', brand: '', from: '', to: '', type: '' });
  const setF1 = (k, v) => { setFx(Object.assign({}, fx, { [k]: v })); setLimit(100); };
  const anyFx = Object.values(fx).some(Boolean);

  const all = useMemo(() => (rows || []).map(r => {
    const stage = api.stageOf(r.status, r.doc_type);
    const age = daysSince(r.request_date || r.created_at);
    const open = stage !== 'closed' && stage !== 'cancel';
    const myName = (me.display_name || '').trim();
    return Object.assign({}, r, { stage, age, open,
      late: open && (stage === 'prep' || stage === 'wait') && age > api.LATE_DAYS,
      mine: r.owner_email === me.email || (myName && (r.sales_person === myName || r.created_by === myName)),
      hay: [r.job_no, r.customer_name, r.customer_code, r.brands, r.project_name, r.sales_person, r.created_by,
        r.machine_brand, r.machine_model].join(' ').toLowerCase() });
  }), [rows, me]);

  // ตัวเลือกของ dropdown มาจากข้อมูลจริง
  const opts = useMemo(() => {
    const uniq = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'th'));
    return { sales: uniq(all.map(r => r[PERSON.key])),
      brands: uniq(all.flatMap(r => [...(r.brands || '').split(', '), r.machine_brand])),
      statuses: uniq([...(api.IS_TECH ? api.RP_STATUSES : []), ...api.SQ_STATUSES, ...all.map(r => r.status)]) };
  }, [all]);
  // ตัวกรองเซลส์/แบรนด์/วันที่ มีผลกับตัวเลขบนการ์ดด้วย
  const scoped = all.filter(r => (!mine || r.mine) &&
    (!fx.type || r.doc_type === fx.type) &&
    (!fx.sales || r[PERSON.key] === fx.sales) &&
    (!fx.brand || (r.brands || '').split(', ').includes(fx.brand) || r.machine_brand === fx.brand) &&
    (!fx.from || (r.request_date || '') >= fx.from) &&
    (!fx.to || (r.request_date || '') <= fx.to));
  const counts = {
    open: scoped.filter(r => r.open).length,
    prep: scoped.filter(r => r.stage === 'prep').length,
    wait: scoped.filter(r => r.stage === 'wait').length,
    priced: scoped.filter(r => r.stage === 'priced').length,
    late: scoped.filter(r => r.late).length
  };
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = scoped.filter(r =>
    (fx.status ? r.status === fx.status :
      filter === 'all' ? true : filter === 'open' ? r.open : filter === 'late' ? r.late : r.stage === filter) &&
    terms.every(t => r.hay.includes(t)));
  const label = fx.status ? 'สถานะ ' + fx.status
    : filter === 'all' ? 'ทั้งหมด (รวมปิด/ยกเลิก)' : KPI_DEFS.find(k => k.key === filter).label;

  return html`<main class="page">
    <div class="page-head">
      <div><h1>${api.IS_TECH ? 'งานแผนกช่าง' : 'งานขอราคา'}</h1>
        <p class="muted">${loadedAt ? 'อัปเดตล่าสุด ' + loadedAt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' · รีเฟรชอัตโนมัติทุก 1 นาที' : 'กำลังโหลด…'}
          <button class="link-btn" onClick=${onRefresh}><${Icon} n="refresh" s=${14} /> รีเฟรช</button></p></div>
      ${api.IS_TECH ? html`<div class="row-gap"><a class="btn" href="#/new-rp"><${Icon} n="plus" s=${16} /> แจ้งซ่อม</a>
        <a class="btn primary" href="#/new"><${Icon} n="plus" s=${16} /> ขอราคาอะไหล่</a></div>`
      : html`<a class="btn primary" href="#/new"><${Icon} n="plus" s=${16} /> สร้างเอกสารใหม่</a>`}
    </div>

    <div class="kpis">
      ${KPI_DEFS.map(k => html`<button key=${k.key} class=${'kpi' + (filter === k.key ? ' on' : '') + (k.key === 'late' ? ' late' : '')}
          aria-pressed=${filter === k.key} onClick=${() => { setFilter(k.key); if (fx.status) setF1('status', ''); }}>
        <span class="kpi-label"><i style=${'background:' + k.dot}></i>${k.label}</span>
        <span class="kpi-num">${rows ? counts[k.key] : '–'}</span>
        <span class="kpi-sub">${k.sub}</span></button>`)}
    </div>

    <section class="card">
      <div class="toolbar">
        <label class="search"><${Icon} n="search" s=${16} />
          <input type="search" placeholder=${api.IS_TECH ? 'ค้นหาเลขที่งาน ลูกค้า ยี่ห้อ/รุ่นเครื่อง หรือผู้แจ้ง' : 'ค้นหาเลขที่งาน ลูกค้า แบรนด์ โครงการ หรือเซลส์'} value=${q}
            onInput=${e => { setQ(e.target.value); setLimit(100); }} aria-label="ค้นหา" /></label>
        ${api.IS_TECH && html`<div class="seg" role="group" aria-label="ประเภทงาน">
          ${[['', 'ทุกประเภท'], ['QT', 'ขอราคาอะไหล่'], ['RP', 'แจ้งซ่อม']].map(([v, l]) => html`<button key=${v}
            class=${fx.type === v ? 'on' : ''} aria-pressed=${fx.type === v} onClick=${() => setF1('type', v)}>${l}</button>`)}</div>`}
        <div class="seg" role="group" aria-label="ขอบเขต">
          <button class=${!mine ? 'on' : ''} aria-pressed=${!mine} onClick=${() => setMine(false)}>ทั้งแผนก</button>
          <button class=${mine ? 'on' : ''} aria-pressed=${mine} onClick=${() => setMine(true)}>งานของฉัน</button>
        </div>
        <button class=${'btn sm' + (filter === 'all' ? ' on' : '')} onClick=${() => setFilter(filter === 'all' ? 'open' : 'all')}>
          ${filter === 'all' ? 'ซ่อนงานที่ปิดแล้ว' : 'แสดงทั้งหมด'}</button>
      </div>
      <div class="toolbar filters">
        <label class="fl">สถานะ<select value=${fx.status} onChange=${e => setF1('status', e.target.value)}>
          <option value="">ตามการ์ดด้านบน</option>${opts.statuses.map(s => html`<option key=${s} value=${s}>${s}</option>`)}</select></label>
        <label class="fl">${PERSON.label}<select value=${fx.sales} onChange=${e => setF1('sales', e.target.value)}>
          <option value="">ทุกคน</option>${opts.sales.map(s => html`<option key=${s} value=${s}>${s}</option>`)}</select></label>
        <label class="fl">${api.IS_TECH ? 'ยี่ห้อ' : 'แบรนด์'}<select value=${fx.brand} onChange=${e => setF1('brand', e.target.value)}>
          <option value="">ทุกแบรนด์</option>${opts.brands.map(s => html`<option key=${s} value=${s}>${s}</option>`)}</select></label>
        <label class="fl">ตั้งแต่วันที่<input type="date" value=${fx.from} onInput=${e => setF1('from', e.target.value)} /></label>
        <label class="fl">ถึงวันที่<input type="date" value=${fx.to} onInput=${e => setF1('to', e.target.value)} /></label>
        ${anyFx && html`<button class="link-btn" onClick=${() => setFx({ status: '', sales: '', brand: '', from: '', to: '', type: '' })}>
          <${Icon} n="x" s=${14} /> ล้างตัวกรอง</button>`}
        <span class="muted small count">แสดง ${list.length} งาน · ${label}</span>
      </div>
      <div class="table-wrap">
        <table class="t board">
          <thead><tr>
            <th scope="col" style="width:13%">เลขที่ / วันที่</th>
            <th scope="col" style="width:31%">ลูกค้า</th>
            <th scope="col" style="width:14%">${api.IS_TECH ? 'เครื่อง / แบรนด์' : 'แบรนด์'}</th>
            <th scope="col" style="width:12%">${api.IS_TECH ? 'ความคืบหน้า' : 'ได้ราคาแล้ว'}</th>
            <th scope="col" style="width:14%">สถานะ</th>
            <th scope="col" style="width:7%">รอมา</th>
            <th scope="col" style="width:9%">${PERSON.label}</th>
          </tr></thead>
          <tbody>
            ${!rows && html`<tr><td colspan="7" class="empty">กำลังโหลดข้อมูล…</td></tr>`}
            ${rows && !list.length && html`<tr><td colspan="7" class="empty">ไม่พบงานตามเงื่อนไข</td></tr>`}
            ${list.slice(0, limit).map(r => html`<tr key=${r.job_no} class="row" tabindex="0"
                onClick=${() => go('job/' + r.job_no)} onKeyDown=${e => e.key === 'Enter' && go('job/' + r.job_no)}>
              <td><div class="strong">${r.job_no}</div><div class="muted small">${fmtDate(r.request_date)} <${TypeTag} type=${r.doc_type} /></div></td>
              <td><div>${r.customer_name || '—'}</div>${r.project_name && html`<div class="muted small">${r.project_name}</div>`}
                ${r.linked_job && html`<div class="muted xsmall">งานซ่อม ${r.linked_job}</div>`}</td>
              <td>${(r.machine_brand || r.machine_model) && html`<div class="small strong">${[r.machine_brand, r.machine_model].filter(Boolean).join(' ')}</div>`}
                ${(r.brands || '').split(', ').filter(b => b && b !== r.machine_brand).slice(0, 2).map(b => html`<span key=${b} class="tag">${b}</span>`)}</td>
              <td>${r.doc_type === 'RP'
                ? html`<span class="small ${r.answered ? 'ok-text' : 'muted'}">${r.answered ? 'โรงงานตอบแล้ว' : '—'}</span>`
                : html`<div class="progress"><div class="bar"><i class=${r.priced_count && r.priced_count === r.item_count ? 'full' : ''}
                style=${'width:' + (r.item_count ? Math.round(r.priced_count / r.item_count * 100) : 0) + '%'}></i></div>
                <span class="small">${r.priced_count}/${r.item_count}</span></div>`}</td>
              <td><${StatusChip} status=${r.status} type=${r.doc_type} /></td>
              <td class=${r.late ? 'late-text' : ''}>${r.open ? r.age + ' วัน' : '—'}</td>
              <td class="small">${r[PERSON.key] || '—'}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>
      ${list.length > limit && html`<div class="more"><button class="btn sm" onClick=${() => setLimit(limit + 200)}>แสดงเพิ่ม (${list.length - limit})</button></div>`}
    </section>
  </main>`;
}

/* ================================================================== drawer */
function Drawer({ jobNo, me, onClose, onChanged }) {
  const [job, setJob] = useState(null);
  const [comments, setComments] = useState([]);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusPanel, setStatusPanel] = useState(false);
  const [newStatus, setNewStatus] = useState('');
  const [remark, setRemark] = useState('');
  const [showHist, setShowHist] = useState(false);
  const [linked, setLinked] = useState([]);
  const chatEnd = useRef();

  const load = useCallback(async () => {
    try {
      const [j, c, h, l] = await Promise.all([api.loadJob(jobNo), api.loadComments(jobNo), api.loadHistory(jobNo),
        docTypeOf(jobNo) === 'RP' ? api.loadLinked(jobNo) : Promise.resolve([])]);
      setJob(j); setComments(c); setHistory(h); setLinked(l);
    } catch (e) { setErr(e.message); }
  }, [jobNo]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    document.body.classList.add('no-scroll');
    return () => { document.removeEventListener('keydown', k); document.body.classList.remove('no-scroll'); };
  }, []);
  useEffect(() => { const c = chatEnd.current; if (c) c.scrollTop = c.scrollHeight; }, [comments.length]);   // เลื่อนเฉพาะกล่องแชต ไม่เลื่อนทั้งแผง

  async function changeStatus(status, rm) {
    setBusy(true);
    try {
      await api.setStatus(jobNo, status, rm);
      toast(`เปลี่ยนสถานะ ${jobNo} เป็น "${status}" แล้ว`);
      setStatusPanel(false); setRemark('');
      await load(); onChanged();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function send(e) {
    e.preventDefault();
    if (!msg.trim()) return;
    setBusy(true);
    try { await api.addComment(jobNo, msg.trim()); setMsg(''); setComments(await api.loadComments(jobNo)); }
    catch (e2) { fail(e2); } finally { setBusy(false); }
  }

  const type = job ? job.doc_type : docTypeOf(jobNo);
  const isRP = type === 'RP';
  const stages = api.stagesFor(type);
  const stage = job ? api.stageOf(job.status, type) : 'prep';
  const stageIdx = stages.findIndex(s => s.key === stage);
  const next = job && api.nextActionFor(type, job.status);
  const isAdmin = me.is_admin || me.dept === 'ADMIN';
  const editable = job && api.EDITABLE_STATUSES.includes(job.status) && !(isRP && job.factory_answer);
  const closedJob = job && ['ปิดงาน', 'ยกเลิก'].includes(job.status);
  const items = job ? job.job_items : [];

  return html`<div class="overlay" onClick=${onClose}></div>
  <aside class="drawer" role="dialog" aria-modal="true" aria-label=${'รายละเอียด ' + jobNo}>
    <div class="drawer-head">
      <div>
        <div class="row-gap"><h2>${jobNo}</h2>${job && html`<${StatusChip} status=${job.status} type=${type} />`}<${TypeTag} type=${type} /></div>
        ${job && html`<div>${job.customer_name}${job.customer_code ? ' · ' + job.customer_code : ''}</div>
          <div class="muted small">เปิดงาน ${fmtDate(job.request_date)} · ${api.IS_TECH
            ? (isRP ? 'ผู้แจ้ง ' : 'ผู้จัดทำ ') + (job.created_by || '—') + (job.sales_person ? ' · เซลส์ ' + job.sales_person : '')
            : (job.sales_person || '—') + ' · ผู้จัดทำ ' + (job.created_by || '—')}</div>`}
      </div>
      <button class="icon-btn" aria-label="ปิด" onClick=${onClose}><${Icon} n="x" /></button>
    </div>

    <div class="drawer-body">
      ${err && html`<p class="danger-text">${err}</p>`}
      ${!job && !err && html`<div class="spinner" aria-label="กำลังโหลด"></div>`}
      ${job && html`
        ${stage === 'cancel'
          ? html`<div class="banner danger">งานนี้ถูกยกเลิกแล้ว</div>`
          : html`<ol class="steps">${stages.map((s, i) => html`<li key=${s.key}
              class=${i < stageIdx ? 'done' : i === stageIdx ? 'current' : ''}><i></i><span>${s.label}</span></li>`)}</ol>`}

        ${api.IS_TECH && html`<${MachineFacts} job=${job} linked=${linked} />`}

        ${!isRP && html`<dl class="facts">
          <div><dt>โครงการ</dt><dd>${job.project_name || '—'}</dd></div>
          <div><dt>ประเภทธุรกิจ</dt><dd>${job.business_type || '—'}</dd></div>
          <div><dt>ขอราคาจาก</dt><dd>${job.quote_from || '—'}</dd></div>
          <div><dt>กำหนดส่งสินค้า</dt><dd>${fmtDate(job.delivery_date)}</dd></div>
          <div><dt>ชำระเงิน</dt><dd>${job.payment_method || '—'}</dd></div>
          <div><dt>ขนส่ง</dt><dd>${job.shipping_method || '—'}</dd></div>
          <div class="wide"><dt>สถานที่จัดส่ง</dt><dd>${job.shipping_address || '—'}</dd></div>
        </dl>`}

        ${!isRP && html`<section>
          <h3>${api.IS_TECH ? 'รายการอะไหล่' : 'รายการสินค้า'} <span class="muted small">ได้ราคาแล้ว ${items.filter(i => i.selling_price !== null).length}/${items.length}</span></h3>
          <div class="table-wrap bordered"><table class="t compact">
            <thead><tr><th scope="col" style="width:38%">รุ่น / ชื่อ</th><th scope="col" style="width:10%">จำนวน</th>
              <th scope="col" style="width:22%">ราคาขาย</th><th scope="col" style="width:30%">Lead time / หมายเหตุ</th></tr></thead>
            <tbody>${items.map(it => html`<tr key=${it.line_no}>
              <td><div class="strong small">${it.model || '—'} ${it.brand && html`<span class="tag">${it.brand}</span>`}</div>
                <div class="muted small">${it.product_name}</div>
                ${(it.item_remark || it.reference_detail) && html`<div class="muted xsmall">${[it.reference_detail, it.item_remark].filter(Boolean).join(' · ')}</div>`}
                ${isHttp(it.image_url) && html`<a class="xsmall" href=${it.image_url} target="_blank" rel="noopener">ดูรูป</a>`}</td>
              <td>${money(it.qty)}</td>
              <td>${it.selling_price !== null ? html`<span class="price">${money(it.selling_price)} ฿</span>`
                : html`<span class=${'chip ' + (stage === 'prep' ? 'st-prep' : 'st-wait')}>${stage === 'prep' ? 'ยังไม่ส่ง' : 'รอราคา'}</span>`}
                ${it.price_date && html`<div class="muted xsmall">${fmtDate(it.price_date)}</div>`}</td>
              <td class="small">${it.lead_time || '—'}${it.pricing_remark && html`<div class="muted xsmall">${it.pricing_remark}</div>`}</td>
            </tr>`)}</tbody></table></div>
        </section>`}

        ${job.request_note && html`<section><h3>หมายเหตุถึงต่างประเทศ</h3><p class="note">${job.request_note}</p></section>`}

        <section><h3>ไฟล์แนบ</h3>
          ${job.job_attachments.length ? html`<div class="files">${job.job_attachments.map(a => isHttp(a.file_url)
            ? html`<a key=${a.id} class="file" href=${a.file_url} target="_blank" rel="noopener"><${Icon} n="file" s=${16} />${a.file_name}</a>`
            : html`<span key=${a.id} class="file">${a.file_name}</span>`)}</div>`
            : html`<p class="muted small">ไม่มีไฟล์แนบ</p>`}
        </section>

        <section><h3>คุยกับฝ่ายต่างประเทศ</h3>
          <div class="chat" ref=${chatEnd}>
            ${!comments.length && html`<p class="muted small">ยังไม่มีข้อความ</p>`}
            ${comments.map(c => {
              const minec = (c.sender || '').toLowerCase() === me.email;
              return html`<div key=${c.id} class=${'bubble' + (minec ? ' me' : '')}>
                <div class="meta">${c.dept_label || ''} · ${minec ? 'คุณ' : c.sender} · ${fmtDT(c.ts)}</div>
                <div class="text">${c.message}</div>
                ${isHttp(c.file_link) && html`<a class="xsmall" href=${c.file_link} target="_blank" rel="noopener">ไฟล์แนบ</a>`}</div>`;
            })}
          </div>
          <form class="chat-form" onSubmit=${send}>
            <input aria-label="พิมพ์ข้อความ" placeholder="พิมพ์ข้อความถึงฝ่ายต่างประเทศ…" value=${msg} onInput=${e => setMsg(e.target.value)} />
            <button class="btn primary" disabled=${busy || !msg.trim()}>ส่ง</button>
          </form>
        </section>

        <section>
          <button class="link-btn" onClick=${() => setShowHist(!showHist)} aria-expanded=${showHist}>
            ประวัติสถานะ (${history.length}) <${Icon} n="chevron" s=${14} /></button>
          ${showHist && html`<ul class="history">${history.map(h => html`<li key=${h.id}>
            <${StatusChip} status=${h.status} /> <span class="muted small">${fmtDT(h.ts)} · ${h.updated_by}</span>
            ${h.remark && html`<div class="small">${h.remark}</div>`}</li>`)}</ul>`}
        </section>
      `}
    </div>

    ${job && html`<div class="drawer-foot">
      ${statusPanel ? html`<form class="status-form" onSubmit=${e => { e.preventDefault(); newStatus && changeStatus(newStatus, remark); }}>
          <label>สถานะใหม่<select value=${newStatus} onChange=${e => setNewStatus(e.target.value)} required>
            <option value="">— เลือกสถานะ —</option>
            ${api.settableFor(type, isAdmin)
              .map(s => html`<option key=${s} value=${s} disabled=${s === job.status}>${s}</option>`)}</select></label>
          ${!isAdmin && !isRP && html`<p class="muted xsmall">สถานะระหว่างขอราคาเปลี่ยนโดยแผนกต่างประเทศ/ต้นทุน</p>`}
          <label>หมายเหตุ<input value=${remark} onInput=${e => setRemark(e.target.value)} placeholder="ไม่บังคับ" /></label>
          <div class="row-gap"><button class="btn primary" disabled=${busy || !newStatus}>บันทึกสถานะ</button>
            <button type="button" class="btn" onClick=${() => setStatusPanel(false)}>ยกเลิก</button></div>
        </form>`
      : html`<div class="row-gap wrap">
          ${next && !closedJob && html`<button class="btn primary" disabled=${busy} onClick=${() => changeStatus(next.to, '')}>${next.label}</button>`}
          ${(!closedJob || isAdmin) && html`<button class=${'btn' + (next && !closedJob ? '' : ' primary')} onClick=${() => { setNewStatus(''); setStatusPanel(true); }}>เปลี่ยนสถานะ</button>`}
          ${isRP && !closedJob && html`<a class="btn" href=${'#/new/' + jobNo}><${Icon} n="plus" s=${16} /> ขอราคาอะไหล่จากงานนี้</a>`}
          ${editable && html`<a class="btn" href=${'#/edit/' + jobNo}><${Icon} n="edit" s=${16} /> แก้ไข${isRP ? 'งานซ่อม' : 'คำขอ'}</a>`}
          <a class="btn" href=${'#/copy/' + jobNo}><${Icon} n="copy" s=${16} /> คัดลอกเป็นงานใหม่</a>
        </div>`}
    </div>`}
  </aside>`;
}

/* ============================================================ autocomplete */
function Autocomplete({ value, onInput, search, onPick, renderItem, placeholder, label, inputClass, onLeave }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  const run = useDebounced(async (q) => {
    const n = ++seq.current;
    try { const r = await search(q); if (n === seq.current) { setItems(r); setActive(-1); setOpen(true); } }
    catch (e) { fail(e); }
  }, 250);
  function pick(it) { setOpen(false); setItems([]); onPick(it); }
  function key(e) {
    if (e.key === 'Enter') e.preventDefault();   // กันไม่ให้ Enter ในช่องค้นหาส่งฟอร์มทั้งใบ
    if (!open || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((active + 1) % items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((active - 1 + items.length) % items.length); }
    else if (e.key === 'Enter' && active >= 0) pick(items[active]);
    else if (e.key === 'Escape') setOpen(false);
  }
  return html`<div class="ac">
    <input class=${inputClass || 'in'} value=${value} placeholder=${placeholder} aria-label=${label} autocomplete="off"
      aria-expanded=${open} onKeyDown=${key} onBlur=${() => setTimeout(() => { setOpen(false); onLeave && onLeave(); }, 150)}
      onInput=${e => { onInput(e.target.value); run(e.target.value); }} />
    ${open && html`<div class="ac-list" role="listbox">
      ${items.length ? items.map((it, i) => html`<button type="button" key=${i} role="option" aria-selected=${i === active}
          class=${'ac-item' + (i === active ? ' active' : '')} onMouseDown=${e => { e.preventDefault(); pick(it); }}>${renderItem(it)}</button>`)
        : html`<div class="ac-empty">ไม่พบข้อมูล</div>`}
    </div>`}
  </div>`;
}

/* ==================================================================== form */
const emptyItem = () => ({ id: uid(), model: '', brand: '', name: '', qty: '1', webPrice: '', stock: '',
  detail: '', remark: '', imageUrl: '', imageFile: null, more: false });
const TECH_BLANK = { machineBrand: '', machineModel: '', serialNo: '', warranty: 'เครื่องหมดประกัน', purchaseDate: '',
  invoiceNo: '', errorCode: '', symptom: '', cause: '', techReason: '', bkrmNo: '', province: '', factoryQuestion: '', linkedJob: '' };
function blankForm(me, type) {
  return Object.assign({ type: type || 'SQ', jobNo: '', date: todayISO(), quoteFrom: 'แผนกต่างประเทศ', createdBy: me.display_name || '',
    salesPerson: api.IS_TECH ? '' : (me.display_name || ''), customerCode: '', customer: '', customerQuery: '', projectName: '',
    businessType: '', shippingAddress: '', paymentMethod: 'เงินสด', shippingMethod: 'ทางเครื่องบิน (By Air)',
    deliveryDate: '', sales2024: '', sales2025: '', sales2026: '', note: '', items: [emptyItem()], files: [] }, TECH_BLANK);
}
// ข้อมูลเครื่องจากงานในฐานข้อมูล → ช่องฟอร์ม
const techFromJob = j => ({ machineBrand: j.machine_brand || '', machineModel: j.machine_model || '', serialNo: j.serial_no || '',
  warranty: j.warranty || TECH_BLANK.warranty, purchaseDate: j.purchase_date || '', invoiceNo: j.invoice_no || '',
  errorCode: j.error_code || '', symptom: j.symptom || '', cause: j.cause || '', techReason: j.tech_reason || '',
  bkrmNo: j.bkrm_no || '', province: j.province || '', factoryQuestion: j.factory_question || '' });
function formFromJob(j, me, copy) {
  const f = blankForm(me, j.doc_type);
  Object.assign(f, techFromJob(j), { linkedJob: copy ? '' : (j.linked_job || '') });
  Object.assign(f, {
    jobNo: copy ? '' : j.job_no, date: copy ? todayISO() : (j.request_date || todayISO()),
    quoteFrom: j.quote_from || f.quoteFrom, createdBy: copy ? f.createdBy : (j.created_by || ''),
    salesPerson: j.sales_person || '', customerCode: j.customer_code || '', customer: j.customer_name || '',
    customerQuery: j.customer_name || '', projectName: j.project_name || '', businessType: j.business_type || '',
    shippingAddress: j.shipping_address || '', paymentMethod: j.payment_method || f.paymentMethod,
    shippingMethod: j.shipping_method || f.shippingMethod, deliveryDate: copy ? '' : (j.delivery_date || ''),
    sales2024: j.sales_2024 ?? '', sales2025: j.sales_2025 ?? '', sales2026: j.sales_2026 ?? '',
    note: j.request_note || '',
    items: j.job_items.length ? j.job_items.map(it => Object.assign(emptyItem(), {
      model: it.model || '', brand: it.brand || '', name: it.product_name || '', qty: String(it.qty ?? 1),
      webPrice: it.web_price ? String(it.web_price) : '', stock: it.stock_snapshot ?? '',
      detail: it.reference_detail || '', remark: it.item_remark || '', imageUrl: it.image_url || '' })) : [emptyItem()]
  });
  return f;
}
const fillFromProduct = (it, p) => Object.assign({}, it, { model: p.model || it.model, brand: p.brand || it.brand,
  name: p.name || it.name, webPrice: p.price ? String(p.price) : it.webPrice, stock: p.stock ?? '' });

function JobForm({ mode, jobNo, type, link, me, onSaved }) {
  const docType = type || 'SQ';
  const draftKey = 'rfq-' + docType.toLowerCase() + '-draft:' + me.email;
  const [f, setF] = useState(null);
  const [nextNo, setNextNo] = useState('');
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState('');
  const [errors, setErrors] = useState([]);
  const [paste, setPaste] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const fileInput = useRef();
  const sent = useRef(false);   // ส่งสำเร็จแล้ว: ห้ามบันทึกร่างซ้ำจากตัวตั้งเวลาที่ค้างอยู่

  useEffect(() => {
    (async () => {
      try {
        if (mode === 'new' && link) {
          // ขอราคาอะไหล่จากงานซ่อม: ดึงลูกค้าและข้อมูลเครื่องมาให้
          const rp = await api.loadJob(link);
          setF(Object.assign(blankForm(me, docType), techFromJob(rp), {
            linkedJob: rp.job_no, customer: rp.customer_name || '', customerQuery: rp.customer_name || '',
            customerCode: rp.customer_code || '', shippingAddress: rp.province || '', factoryQuestion: '',
            note: rp.factory_answer ? 'คำตอบโรงงาน (' + rp.job_no + '): ' + rp.factory_answer : '' }));
        } else if (mode === 'new') {
          setF(blankForm(me, docType));
          const d = localStorage.getItem(draftKey);
          if (d) setDraft(JSON.parse(d));
        } else {
          const j = await api.loadJob(jobNo);
          if (mode === 'edit' && !api.EDITABLE_STATUSES.includes(j.status)) {
            toast('เอกสารอยู่ระหว่างดำเนินการแล้ว แก้ไขไม่ได้', 'error'); go('job/' + jobNo); return;
          }
          setF(formFromJob(j, me, mode === 'copy'));
          if (mode === 'copy') toast('คัดลอกข้อมูลจาก ' + jobNo + ' แล้ว ตรวจและแก้ไขก่อนส่ง');
        }
        if (mode !== 'edit') setNextNo(await api.peekNextNo(docType));
      } catch (e) { fail(e); }
    })();
  }, []);

  // บันทึกร่างอัตโนมัติ (เฉพาะงานใหม่) — ไฟล์แนบเก็บในร่างไม่ได้
  const saveDraft = useDebounced(form => {
    if (mode === 'edit' || !form || sent.current) return;
    const slim = Object.assign({}, form, { files: [], items: form.items.map(i => Object.assign({}, i, { imageFile: null })) });
    localStorage.setItem(draftKey, JSON.stringify(slim));
    setSavedAt(new Date());
  }, 800);
  useEffect(() => {
    const warn = e => { if (dirty && !saving) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  useEffect(() => { if (dirty) saveDraft(f); }, [f]);

  if (!f) return html`<main class="page"><div class="spinner" aria-label="กำลังโหลด"></div></main>`;

  // ทุกการแก้ไขผ่าน updater เดียว เพื่อไม่ให้การแก้ที่เกิดติดกันทับกันเอง
  const mutate = fn => { setF(prev => fn(prev)); setDirty(true); };
  const update = patch => mutate(prev => Object.assign({}, prev, patch));
  const setItem = (id, patch) => mutate(prev => Object.assign({}, prev, {
    items: prev.items.map(i => i.id === id ? Object.assign({}, i, typeof patch === 'function' ? patch(i) : patch) : i) }));
  const removeItem = id => mutate(prev => Object.assign({}, prev, {
    items: prev.items.length > 1 ? prev.items.filter(i => i.id !== id) : [emptyItem()] }));

  // ออกจากช่องรุ่นแล้วยังไม่มีชื่อสินค้า → ค้นรุ่นแบบตรงตัวในฐานสินค้า
  async function lookupModel(id) {
    const it = f.items.find(x => x.id === id);
    if (!it || !it.model.trim() || it.name.trim()) return;
    try {
      const p = (await api.productsByModels([it.model]))[it.model.trim().toLowerCase()];
      if (p) setItem(id, cur => cur.name.trim() ? {} : fillFromProduct(cur, p));
    } catch (e) { fail(e); }
  }

  async function applyPaste() {
    const lines = paste.split(/\r?\n/).map(l => l.split('\t').map(c => c.trim())).filter(c => c[0]);
    if (!lines.length) return setPaste(null);
    try {
      const m = await api.productsByModels(lines.map(c => c[0]));
      const add = lines.map(c => {
        const base = Object.assign(emptyItem(), { model: c[0], qty: (c[1] || '1').replace(/[^\d.]/g, '') || '1', remark: c[2] || '' });
        const p = m[c[0].toLowerCase()];
        return p ? fillFromProduct(base, p) : base;
      });
      const keep = f.items.filter(i => i.model || i.name);
      update({ items: [...keep, ...add] });
      const miss = add.filter(a => !a.name).length;
      toast(`เพิ่ม ${add.length} รายการ` + (miss ? ` · ไม่พบในฐานสินค้า ${miss} รายการ (กรอกชื่อเอง)` : ''), miss ? 'warn' : 'ok');
      setPaste(null);
    } catch (e) { fail(e); }
  }

  function addFiles(list) {
    const files = [...f.files];
    let total = files.reduce((s, x) => s + x.size, 0);
    for (const file of list) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!api.UPLOAD_EXT.includes(ext)) { toast('ไม่รองรับไฟล์ ' + file.name, 'error'); continue; }
      if (file.size > api.MAX_FILE) { toast(file.name + ' ใหญ่เกิน 5 MB', 'error'); continue; }
      if (total + file.size > api.MAX_TOTAL) { toast('ไฟล์รวมเกิน 15 MB', 'error'); break; }
      total += file.size; files.push(file);
    }
    update({ files });
  }

  async function submit(e) {
    e.preventDefault();
    const items = f.items.filter(i => i.model.trim() || i.name.trim());
    const errs = [];
    if (!f.date) errs.push('วันที่ขอราคา');
    if (!f.createdBy.trim()) errs.push('ชื่อผู้จัดทำ');
    if (!api.IS_TECH && !f.salesPerson.trim()) errs.push('ชื่อพนักงานขาย');
    // ช่าง: พิมพ์ชื่อลูกค้าเองได้ถ้าไม่มีในรายการ
    const customer = f.customerCode ? f.customer : (api.IS_TECH ? f.customerQuery.trim() : '');
    if (!customer.trim()) errs.push(api.IS_TECH ? 'ชื่อลูกค้า' : 'ลูกค้า (เลือกจากรายการค้นหา)');
    if (!items.length) errs.push('รายการสินค้าอย่างน้อย 1 รายการ');
    if (items.some(i => !(Number(String(i.qty).replace(/,/g, '')) > 0))) errs.push('จำนวนของทุกรายการต้องมากกว่า 0');
    setErrors(errs);
    if (errs.length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    try {
      setSaving('กำลังบันทึก');
      const no = await api.saveJob(Object.assign({}, f, { items, customer }), setSaving);
      sent.current = true;
      if (mode !== 'edit') localStorage.removeItem(draftKey);
      setDirty(false);
      toast(mode === 'edit' ? `บันทึกการแก้ไข ${no} แล้ว` : `สร้าง ${no} แล้ว แจ้งฝ่ายต่างประเทศแล้ว`);
      onSaved(no);
    } catch (err) { fail(err); } finally { setSaving(''); }
  }

  const title = mode === 'edit' ? 'แก้ไขคำขอ ' + jobNo : api.IS_TECH ? 'ขอราคาอะไหล่' : 'สร้างเอกสารขอราคาใหม่';
  const itemCount = f.items.filter(i => i.model || i.name).length;
  const brands = [...new Set(f.items.map(i => i.brand).filter(Boolean))].join(', ');
  const hasCust = !!f.customerCode;

  return html`<form class="page form-page" onSubmit=${submit} novalidate>
    <div class="page-head">
      <div class="row-gap"><a class="icon-btn" href=${jobNo && mode === 'edit' ? '#/job/' + jobNo : '#/'} aria-label="ย้อนกลับ"><${Icon} n="back" /></a>
        <h1>${title}</h1>${nextNo && html`<span class="pill">เลขที่ถัดไปประมาณ ${nextNo}</span>`}
        ${f.linkedJob && html`<span class="pill">จากงานซ่อม ${f.linkedJob}</span>`}</div>
      ${mode !== 'edit' && savedAt && html`<span class="ok-text small"><${Icon} n="check" s=${14} /> บันทึกร่างแล้ว ${savedAt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</span>`}
    </div>

    ${draft && html`<div class="banner">
      มีร่างที่ยังไม่ได้ส่ง${draft.customer ? ' (' + draft.customer + ')' : ''}
      <button type="button" class="btn sm primary" onClick=${() => { setF(Object.assign(blankForm(me), draft, { files: [] })); setDraft(null); }}>กู้คืนร่าง</button>
      <button type="button" class="btn sm" onClick=${() => { localStorage.removeItem(draftKey); setDraft(null); }}>ทิ้งร่าง</button></div>`}
    ${errors.length > 0 && html`<div class="banner danger" role="alert">กรุณากรอก: ${errors.join(' · ')}</div>`}

    <div class="form-grid">
      <div class="form-main">
        <section class="card pad">
          <h2><span class="num">1</span>ลูกค้า</h2>
          ${api.IS_TECH && html`<p class="muted xsmall">ถ้าไม่พบในรายการ พิมพ์ชื่อลูกค้าเองได้เลย</p>`}
          <label class="lb">ค้นหาลูกค้าด้วยรหัสหรือชื่อ
            <${Autocomplete} value=${f.customerQuery} label="ค้นหาลูกค้า" placeholder="พิมพ์อย่างน้อย 2 ตัวอักษร เช่น อาศา"
              onInput=${v => update({ customerQuery: v })} search=${api.searchCustomers}
              renderItem=${c => html`<span><span class="strong">${c.name}</span><span class="muted small block">${c.code}${c.business_type ? ' · ' + c.business_type : ''}</span></span>
                <span class="muted small">${c.sales_2026 ? 'ยอดปี 69: ' + money(c.sales_2026) : ''}</span>`}
              onPick=${c => update({ customerCode: c.code, customer: c.name, customerQuery: c.name,
                businessType: c.business_type || '', projectName: f.projectName || c.project_name || '',
                shippingAddress: f.shippingAddress || c.address || '',
                sales2024: c.sales_2024 ?? '', sales2025: c.sales_2025 ?? '', sales2026: c.sales_2026 ?? '' })} /></label>
          ${hasCust && html`<div class="cust-card">
            <div class="wide"><span class="muted small">ลูกค้าที่เลือก</span><div class="strong">${f.customer}</div><div class="small">${f.customerCode}${f.businessType ? ' · ' + f.businessType : ''}</div></div>
            <div><span class="muted small">ยอดขาย 2024</span><div class="strong">${money(f.sales2024) || '—'}</div></div>
            <div><span class="muted small">ยอดขาย 2025</span><div class="strong">${money(f.sales2025) || '—'}</div></div>
            <div><span class="muted small">ยอดขาย 2026</span><div class="strong">${money(f.sales2026) || '—'}</div></div>
          </div>`}
          <div class="grid-3">
            <label class="lb">ชื่อโครงการ<input class="in" value=${f.projectName} onInput=${e => update({ projectName: e.target.value })} /></label>
            <label class="lb">ประเภทธุรกิจ<input class="in" value=${f.businessType} onInput=${e => update({ businessType: e.target.value })} /></label>
            <label class="lb">พนักงานขาย${api.IS_TECH ? '' : ' *'}<input class="in" value=${f.salesPerson} onInput=${e => update({ salesPerson: e.target.value })} /></label>
          </div>
        </section>

        ${api.IS_TECH && html`<${MachineFields} f=${f} update=${update} quote />`}

        <section class="card pad">
          <div class="section-head"><h2><span class="num">${api.IS_TECH ? 3 : 2}</span>${api.IS_TECH ? 'อะไหล่ที่ขอราคา' : 'รายการที่ขอราคา'}</h2>
            <button type="button" class="btn sm" onClick=${() => setPaste('')}><${Icon} n="clip" s=${15} /> วางจาก Excel</button></div>
          <div class="table-wrap bordered"><table class="t items">
            <thead><tr><th scope="col" style="width:4%">#</th><th scope="col" style="width:22%">รุ่น (พิมพ์แล้วเติมให้)</th>
              <th scope="col" style="width:30%">ชื่อสินค้า / แบรนด์</th><th scope="col" style="width:9%">สต็อก</th>
              <th scope="col" style="width:13%">ราคาเว็บ</th><th scope="col" style="width:10%">จำนวน</th><th scope="col" style="width:12%"><br /></th></tr></thead>
            <tbody>${f.items.map((it, idx) => html`
              <tr key=${it.id}>
                <td class="muted">${idx + 1}</td>
                <td><${Autocomplete} value=${it.model} label=${'รุ่นสินค้า แถว ' + (idx + 1)} placeholder="รุ่น / Part No" inputClass="in sm"
                    onInput=${v => setItem(it.id, { model: v })} search=${api.searchProducts}
                    renderItem=${p => html`<span><span class="strong">${p.model}</span><span class="muted small block">${p.brand || ''} ${p.name || ''}</span></span>
                      <span class="muted small">สต็อก ${money(p.stock) || 0}</span>`}
                    onPick=${p => setItem(it.id, fillFromProduct(it, p))} onLeave=${() => lookupModel(it.id)} /></td>
                <td><input class="in sm" aria-label="ชื่อสินค้า" value=${it.name} placeholder="ชื่อสินค้า / อะไหล่"
                    onInput=${e => setItem(it.id, { name: e.target.value })} />
                  <input class="in sm brand-in" aria-label="แบรนด์" value=${it.brand} placeholder="แบรนด์"
                    onInput=${e => setItem(it.id, { brand: e.target.value })} /></td>
                <td><span class=${it.stock === '' ? 'muted' : Number(it.stock) > 0 ? 'ok-text' : 'late-text'}>${it.stock === '' ? '—' : money(it.stock)}</span></td>
                <td><input class="in sm" aria-label="ราคาเว็บ" inputmode="decimal" value=${it.webPrice} onInput=${e => setItem(it.id, { webPrice: e.target.value })} /></td>
                <td><input class="in sm" aria-label="จำนวน" inputmode="numeric" value=${it.qty} onInput=${e => setItem(it.id, { qty: e.target.value })} /></td>
                <td class="nowrap"><button type="button" class=${'icon-btn sm' + (it.more || it.detail || it.remark || it.imageUrl || it.imageFile ? ' on' : '')}
                    aria-label="รายละเอียด/รูป" title="รายละเอียด / หมายเหตุ / รูป" aria-expanded=${it.more} onClick=${() => setItem(it.id, { more: !it.more })}><${Icon} n="edit" s=${16} /></button>
                  <button type="button" class="icon-btn sm" aria-label=${'ลบแถว ' + (idx + 1)} onClick=${() => removeItem(it.id)}><${Icon} n="trash" s=${16} /></button></td>
              </tr>
              ${it.more && html`<tr key=${it.id + '-more'} class="more-row"><td><br /></td><td colspan="6"><div class="grid-3">
                <label class="lb">รายละเอียดอ้างอิง<input class="in sm" value=${it.detail} onInput=${e => setItem(it.id, { detail: e.target.value })} placeholder="เช่น Serial No. / สเปก" /></label>
                <label class="lb">หมายเหตุรายการ<input class="in sm" value=${it.remark} onInput=${e => setItem(it.id, { remark: e.target.value })} /></label>
                <label class="lb">รูปประกอบ (ไม่เกิน 5 MB)<input class="in sm file-in" type="file" accept="image/*"
                  onChange=${e => { const file = e.target.files[0]; if (file && file.size > api.MAX_FILE) { toast('รูปใหญ่เกิน 5 MB', 'error'); return; } setItem(it.id, { imageFile: file || null }); }} />
                  ${isHttp(it.imageUrl) && !it.imageFile && html`<a class="xsmall" href=${it.imageUrl} target="_blank" rel="noopener">รูปเดิม</a>`}</label>
              </div></td></tr>`}`)}
            </tbody></table></div>
          <button type="button" class="btn dashed" onClick=${() => update({ items: [...f.items, emptyItem()] })}><${Icon} n="plus" s=${16} /> เพิ่มรายการ</button>
        </section>

        <section class="card pad">
          <h2><span class="num">${api.IS_TECH ? 4 : 3}</span>การจัดส่งและไฟล์แนบ</h2>
          <div class="grid-3">
            <label class="lb">วันที่ขอราคา *<input class="in" type="date" value=${f.date} onInput=${e => update({ date: e.target.value })} /></label>
            <label class="lb">ขอราคาจาก<select class="in" value=${f.quoteFrom} onChange=${e => update({ quoteFrom: e.target.value })}>
              <option value="แผนกต่างประเทศ">แผนกต่างประเทศ</option><option value="แผนกจัดซื้อ">แผนกจัดซื้อ</option></select></label>
            <label class="lb">ชื่อผู้จัดทำ *<input class="in" value=${f.createdBy} onInput=${e => update({ createdBy: e.target.value })} /></label>
            <label class="lb">วิธีชำระเงิน<select class="in" value=${f.paymentMethod} onChange=${e => update({ paymentMethod: e.target.value })}>
              <option value="เงินสด">เงินสด</option><option value="เครดิต 30 วัน">เครดิต 30 วัน</option></select></label>
            <label class="lb">วิธีขนส่ง<select class="in" value=${f.shippingMethod} onChange=${e => update({ shippingMethod: e.target.value })}>
              <option value="ทางเครื่องบิน (By Air)">ทางเครื่องบิน (By Air)</option><option value="ทางเรือตามรอบ (By Sea)">ทางเรือตามรอบ (By Sea)</option></select></label>
            <label class="lb">กำหนดส่งสินค้า<input class="in" type="date" value=${f.deliveryDate} onInput=${e => update({ deliveryDate: e.target.value })} /></label>
          </div>
          <label class="lb">สถานที่จัดส่ง<input class="in" value=${f.shippingAddress} onInput=${e => update({ shippingAddress: e.target.value })} /></label>
          <label class="lb">หมายเหตุถึงฝ่ายต่างประเทศ<textarea class="in" rows="3" value=${f.note} onInput=${e => update({ note: e.target.value })}
            placeholder="ข้อมูลเพิ่มเติมที่ต่างประเทศควรรู้"></textarea></label>
          <div class="drop" onDragOver=${e => e.preventDefault()} onDrop=${e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); }}>
            <${Icon} n="upload" /> ${api.IS_TECH ? 'ลากรูปหรือเอกสารมาวาง หรือ' : 'ลากเอกสารอนุมัติมาวาง หรือ'}
            <button type="button" class="link-btn" onClick=${() => fileInput.current.click()}>เลือกไฟล์</button>
            <span class="muted small">PDF, Word, Excel, รูป · ไฟล์ละไม่เกิน 5 MB · รวมไม่เกิน 15 MB</span>
            <input ref=${fileInput} type="file" multiple hidden accept=${api.UPLOAD_EXT.map(x => '.' + x).join(',')}
              onChange=${e => { addFiles([...e.target.files]); e.target.value = ''; }} />
          </div>
          ${f.files.length > 0 && html`<div class="files">${f.files.map((file, i) => html`<span key=${i} class="file">
            <${Icon} n="file" s=${16} />${file.name} <span class="muted xsmall">${(file.size / 1024 / 1024).toFixed(1)} MB</span>
            <button type="button" class="icon-btn xs" aria-label=${'เอา ' + file.name + ' ออก'}
              onClick=${() => update({ files: f.files.filter((_, j) => j !== i) })}><${Icon} n="x" s=${14} /></button></span>`)}</div>`}
        </section>
      </div>

      <aside class="card pad summary">
        <h2>สรุปก่อนส่ง</h2>
        <dl>
          <div><dt>ลูกค้า</dt><dd>${f.customer || (api.IS_TECH && f.customerQuery) || html`<span class="muted">ยังไม่เลือก</span>`}</dd></div>
          ${api.IS_TECH && html`<div><dt>เครื่อง</dt><dd>${[f.machineBrand, f.machineModel].filter(Boolean).join(' ') || '—'}</dd></div>`}
          <div><dt>จำนวนรายการ</dt><dd>${itemCount} รายการ</dd></div>
          <div><dt>แบรนด์</dt><dd>${brands || '—'}</dd></div>
          <div><dt>ส่งถึง</dt><dd>${f.quoteFrom}</dd></div>
          <div><dt>ไฟล์แนบใหม่</dt><dd>${f.files.length} ไฟล์</dd></div>
        </dl>
        ${mode !== 'edit' && !f.files.length && !api.IS_TECH && html`<div class="banner warn small">ยังไม่ได้แนบเอกสารอนุมัติ ส่งได้ แต่ฝ่ายต่างประเทศอาจขอเพิ่ม</div>`}
        <button class="btn primary lg block" disabled=${!!saving}>${saving || (mode === 'edit' ? 'บันทึกการแก้ไข' : 'ส่งขอราคา')}</button>
        <a class="btn block" href=${mode === 'edit' ? '#/job/' + jobNo : '#/'}>${mode === 'edit' ? 'ยกเลิก' : 'เก็บเป็นร่างไว้ก่อน'}</a>
      </aside>
    </div>

    ${paste !== null && html`<div class="overlay" onClick=${() => setPaste(null)}></div>
      <div class="modal" role="dialog" aria-modal="true" aria-label="วางรายการจาก Excel">
        <h2>วางรายการจาก Excel</h2>
        <p class="muted small">คัดลอกคอลัมน์ <b>รุ่น · จำนวน · หมายเหตุ</b> (หมายเหตุไม่บังคับ) จาก Excel แล้ววางด้านล่าง หนึ่งบรรทัดต่อหนึ่งรายการ</p>
        <textarea class="in mono" rows="10" value=${paste} onInput=${e => setPaste(e.target.value)} placeholder=${'MODEL-A100\t1\nPART-2231\t4\tสีดำ'}></textarea>
        <div class="row-gap end"><button type="button" class="btn" onClick=${() => setPaste(null)}>ยกเลิก</button>
          <button type="button" class="btn primary" onClick=${applyPaste}>เพิ่มรายการ</button></div>
      </div>`}
  </form>`;
}

/* ============================================================ แผนกช่าง */
// ข้อมูลเครื่อง / อาการ / คำตอบโรงงาน ในแผงรายละเอียด
function MachineFacts({ job, linked }) {
  const isRP = job.doc_type === 'RP';
  return html`
    <dl class="facts">
      <div><dt>เครื่อง</dt><dd>${[job.machine_brand, job.machine_model].filter(Boolean).join(' ') || '—'}</dd></div>
      <div><dt>Serial No.</dt><dd>${job.serial_no || '—'}</dd></div>
      <div><dt>ประกัน</dt><dd>${job.warranty || '—'}</dd></div>
      <div><dt>วันที่ซื้อ / บิล</dt><dd>${fmtDate(job.purchase_date)}${job.invoice_no ? ' · ' + job.invoice_no : ''}</dd></div>
      ${isRP && html`<div><dt>BKRM No.</dt><dd>${job.bkrm_no || '—'}</dd></div>
        <div><dt>จังหวัด / พื้นที่</dt><dd>${job.province || '—'}</dd></div>`}
      ${job.linked_job && html`<div class="wide"><dt>งานซ่อมที่เกี่ยวข้อง</dt><dd><a href=${'#/job/' + job.linked_job}>${job.linked_job}</a></dd></div>`}
    </dl>
    <section class="issue">
      ${job.error_code && html`<div class="banner danger small">Error Code: ${job.error_code}</div>`}
      ${job.symptom && html`<div><h3>อาการที่พบ</h3><p class="note">${job.symptom}</p></div>`}
      ${job.cause && html`<div><h3>${isRP ? 'ข้อเสนอแนะของช่าง' : 'สาเหตุ'}</h3><p class="note">${job.cause}</p></div>`}
      ${job.tech_reason && html`<div><h3>เหตุผลการขอราคา</h3><p class="note">${job.tech_reason}</p></div>`}
      ${isRP && html`<div><h3>คำถามถึงโรงงาน</h3><p class="note">${job.factory_question || html`<span class="muted">ไม่มี (ไม่ได้ส่งต่างประเทศ)</span>`}</p></div>`}
      ${isRP && job.factory_question && html`<div class=${'answer' + (job.factory_answer ? ' done' : '')}>
        <h3>คำตอบจากโรงงาน</h3>
        ${job.factory_answer ? html`<p>${job.factory_answer}</p><p class="muted xsmall">ตอบเมื่อ ${fmtDT(job.answered_at)} · ${job.answered_by}</p>`
          : html`<p class="muted small">รอแผนกต่างประเทศสอบถามโรงงาน</p>`}</div>`}
    </section>
    ${isRP && html`<section><h3>ขอราคาอะไหล่จากงานนี้</h3>
      ${linked.length ? html`<ul class="linked">${linked.map(l => html`<li key=${l.job_no}><a href=${'#/job/' + l.job_no}>${l.job_no}</a>
        <${StatusChip} status=${l.status} type="QT" /> <span class="muted xsmall">${fmtDate(l.request_date)}</span></li>`)}</ul>`
        : html`<p class="muted small">ยังไม่มี · เมื่อสั่งอะไหล่แล้ว งานซ่อมนี้จะเปลี่ยนเป็น "รออะไหล่เข้า" ให้เอง</p>`}</section>`}`;
}

// ช่องข้อมูลเครื่อง (ใช้ในฟอร์มขอราคาอะไหล่และฟอร์มแจ้งซ่อม)
function MachineFields({ f, update, quote, num }) {
  const inp = (k, label, props = {}) => html`<label class="lb">${label}<input class="in" value=${f[k]} onInput=${e => update({ [k]: e.target.value })} ...${props} /></label>`;
  const area = (k, label, props = {}) => html`<label class="lb">${label}<textarea class="in" rows="3" value=${f[k]} onInput=${e => update({ [k]: e.target.value })} ...${props}></textarea></label>`;
  return html`<section class="card pad">
    <h2><span class="num">${num || 2}</span>ข้อมูลเครื่อง${quote ? '' : 'และอาการเสีย'}</h2>
    <div class="grid-3">
      ${inp('machineBrand', 'ยี่ห้อ' + (quote ? '' : ' *'))}
      ${inp('machineModel', 'รุ่น' + (quote ? '' : ' *'))}
      ${inp('serialNo', 'Serial Number')}
      <label class="lb">สถานะประกัน<select class="in" value=${f.warranty} onChange=${e => update({ warranty: e.target.value })}>
        ${api.WARRANTY.map(w => html`<option key=${w} value=${w}>${w}</option>`)}</select></label>
      ${inp('purchaseDate', 'วันที่ซื้อเครื่อง', { type: 'date' })}
      ${inp('invoiceNo', 'เลขที่บิล / Invoice (ถ้ามี)')}
      ${!quote && inp('errorCode', 'Error Code ที่แสดงบนหน้าจอ (ถ้ามี)')}
    </div>
    ${area('symptom', quote ? 'อาการที่พบ' : 'อาการเสียของเครื่อง *')}
    ${area('cause', quote ? 'สาเหตุ' : 'ข้อเสนอแนะของช่าง (วิเคราะห์เบื้องต้น)')}
    ${quote && area('techReason', 'เหตุผลการขอราคา', { rows: 2 })}
  </section>`;
}

function RepairForm({ mode, jobNo, me, onSaved }) {
  const [f, setF] = useState(null);
  const [nextNo, setNextNo] = useState('');
  const [saving, setSaving] = useState('');
  const [errors, setErrors] = useState([]);
  const [dirty, setDirty] = useState(false);
  const fileInput = useRef();

  useEffect(() => {
    (async () => {
      try {
        if (mode === 'new') setF(blankForm(me, 'RP'));
        else {
          const j = await api.loadJob(jobNo);
          if (mode === 'edit' && (!api.EDITABLE_STATUSES.includes(j.status) || j.factory_answer)) {
            toast('งานซ่อมนี้อยู่ระหว่างดำเนินการแล้ว แก้ไขไม่ได้', 'error'); go('job/' + jobNo); return;
          }
          const nf = formFromJob(j, me, mode === 'copy');
          if (mode === 'copy') Object.assign(nf, { createdBy: me.display_name || '', symptom: '', cause: '', errorCode: '', factoryQuestion: '' });
          setF(nf);
        }
        if (mode !== 'edit') setNextNo(await api.peekNextNo('RP'));
      } catch (e) { fail(e); }
    })();
  }, []);
  useEffect(() => {
    const warn = e => { if (dirty && !saving) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  if (!f) return html`<main class="page"><div class="spinner" aria-label="กำลังโหลด"></div></main>`;
  const update = patch => { setF(prev => Object.assign({}, prev, patch)); setDirty(true); };

  function addFiles(list) {
    const files = [...f.files];
    let total = files.reduce((s, x) => s + x.size, 0);
    for (const file of list) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!api.UPLOAD_EXT.includes(ext)) { toast('ไม่รองรับไฟล์ ' + file.name, 'error'); continue; }
      if (file.size > api.MAX_FILE) { toast(file.name + ' ใหญ่เกิน 5 MB', 'error'); continue; }
      if (total + file.size > api.MAX_TOTAL) { toast('ไฟล์รวมเกิน 15 MB', 'error'); break; }
      total += file.size; files.push(file);
    }
    update({ files });
  }

  async function submit(e) {
    e.preventDefault();
    const customer = f.customerCode ? f.customer : f.customerQuery.trim();
    const errs = [];
    if (!f.date) errs.push('วันที่แจ้งงาน');
    if (!f.createdBy.trim()) errs.push('ชื่อผู้แจ้ง');
    if (!customer.trim()) errs.push('ชื่อลูกค้า');
    if (!(f.machineBrand.trim() || f.machineModel.trim())) errs.push('ยี่ห้อหรือรุ่นเครื่อง');
    if (!f.symptom.trim()) errs.push('อาการเสีย');
    setErrors(errs);
    if (errs.length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    try {
      setSaving('กำลังบันทึก');
      const no = await api.saveJob(Object.assign({}, f, { type: 'RP', customer, items: [] }), setSaving);
      setDirty(false);
      toast(mode === 'edit' ? `บันทึกการแก้ไข ${no} แล้ว`
        : `เปิดงานซ่อม ${no} แล้ว` + (f.factoryQuestion.trim() ? ' แจ้งฝ่ายต่างประเทศแล้ว' : ''));
      onSaved(no);
    } catch (err) { fail(err); } finally { setSaving(''); }
  }

  const back = mode === 'edit' ? '#/job/' + jobNo : '#/';
  return html`<form class="page form-page" onSubmit=${submit} novalidate>
    <div class="page-head">
      <div class="row-gap"><a class="icon-btn" href=${back} aria-label="ย้อนกลับ"><${Icon} n="back" /></a>
        <h1>${mode === 'edit' ? 'แก้ไขงานซ่อม ' + jobNo : 'แจ้งซ่อม / แจ้งปัญหา'}</h1>
        ${nextNo && html`<span class="pill">เลขที่ถัดไปประมาณ ${nextNo}</span>`}</div>
    </div>
    ${errors.length > 0 && html`<div class="banner danger" role="alert">กรุณากรอก: ${errors.join(' · ')}</div>`}

    <div class="form-grid">
      <div class="form-main">
        <section class="card pad">
          <h2><span class="num">1</span>ผู้แจ้งและลูกค้า</h2>
          <div class="grid-3">
            <label class="lb">วันที่แจ้งงาน *<input class="in" type="date" value=${f.date} onInput=${e => update({ date: e.target.value })} /></label>
            <label class="lb">ชื่อผู้แจ้ง *<input class="in" value=${f.createdBy} onInput=${e => update({ createdBy: e.target.value })} /></label>
            <label class="lb">เลขที่ BKRM No.<input class="in" value=${f.bkrmNo} onInput=${e => update({ bkrmNo: e.target.value })} /></label>
          </div>
          <label class="lb">ลูกค้า (บริษัท / สาขา) * <span class="muted xsmall">ค้นจากรายการ หรือพิมพ์เองได้</span>
            <${Autocomplete} value=${f.customerQuery} label="ค้นหาลูกค้า" placeholder="พิมพ์ชื่อหรือรหัสลูกค้า"
              onInput=${v => update({ customerQuery: v, customerCode: '', customer: '' })} search=${api.searchCustomers}
              renderItem=${c => html`<span><span class="strong">${c.name}</span><span class="muted small block">${c.code}</span></span>`}
              onPick=${c => update({ customerCode: c.code, customer: c.name, customerQuery: c.name,
                province: f.province || c.address || '' })} /></label>
          <label class="lb">จังหวัด / พื้นที่<input class="in" value=${f.province} onInput=${e => update({ province: e.target.value })} /></label>
        </section>

        <${MachineFields} f=${f} update=${update} num=${2} />

        <section class="card pad">
          <h2><span class="num">3</span>คำถามถึงโรงงานและไฟล์แนบ</h2>
          <label class="lb">คำถามที่จะให้สอบถามกับทางโรงงาน
            <textarea class="in" rows="3" value=${f.factoryQuestion} onInput=${e => update({ factoryQuestion: e.target.value })}
              placeholder="ถ้าใส่ ระบบจะส่งงานให้แผนกต่างประเทศสอบถามโรงงาน · เว้นว่างได้ถ้าซ่อมเองได้"></textarea></label>
          <div class="drop" onDragOver=${e => e.preventDefault()} onDrop=${e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); }}>
            <${Icon} n="upload" /> ลากรูปอาการเสีย / วิดีโอสั้น (ไม่เกิน 5 MB) มาวาง หรือ
            <button type="button" class="link-btn" onClick=${() => fileInput.current.click()}>เลือกไฟล์</button>
            <input ref=${fileInput} type="file" multiple hidden accept=${api.UPLOAD_EXT.map(x => '.' + x).join(',')}
              onChange=${e => { addFiles([...e.target.files]); e.target.value = ''; }} />
          </div>
          ${f.files.length > 0 && html`<div class="files">${f.files.map((file, i) => html`<span key=${i} class="file">
            <${Icon} n="file" s=${16} />${file.name}
            <button type="button" class="icon-btn xs" aria-label=${'เอา ' + file.name + ' ออก'}
              onClick=${() => update({ files: f.files.filter((_, j) => j !== i) })}><${Icon} n="x" s=${14} /></button></span>`)}</div>`}
        </section>
      </div>

      <aside class="card pad summary">
        <h2>สรุปก่อนส่ง</h2>
        <dl>
          <div><dt>ลูกค้า</dt><dd>${f.customer || f.customerQuery || html`<span class="muted">ยังไม่ระบุ</span>`}</dd></div>
          <div><dt>เครื่อง</dt><dd>${[f.machineBrand, f.machineModel].filter(Boolean).join(' ') || '—'}</dd></div>
          <div><dt>ประกัน</dt><dd>${f.warranty}</dd></div>
          <div><dt>ส่งต่างประเทศ</dt><dd>${f.factoryQuestion.trim() ? 'ใช่ (มีคำถามถึงโรงงาน)' : 'ไม่ส่ง'}</dd></div>
          <div><dt>ไฟล์แนบใหม่</dt><dd>${f.files.length} ไฟล์</dd></div>
        </dl>
        <button class="btn primary lg block" disabled=${!!saving}>${saving || (mode === 'edit' ? 'บันทึกการแก้ไข' : 'เปิดงานซ่อม')}</button>
        <a class="btn block" href=${back}>ยกเลิก</a>
      </aside>
    </div>
  </form>`;
}

render(html`<${App} />`, document.getElementById('app'));
