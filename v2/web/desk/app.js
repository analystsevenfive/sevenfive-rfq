/*******************************************************************************
 * ระบบขอราคา — แผนกต่างประเทศ / แผนกต้นทุน (Preact + htm, ไม่ต้อง build)
 * หน้า: คิวงาน (#/) · ทำราคา/ราคาขาย (#/job/SQ-…) · รออนุมัติ (#/approve) · อัตราแลกเปลี่ยน (#/rates)
 ******************************************************************************/
import { html, render, useState, useEffect, useMemo, useRef, useCallback }
  from 'https://cdn.jsdelivr.net/npm/htm@3.1.1/preact/standalone.module.js';
import * as api from './api.js';
import { netFc, num } from './calc.js';

/* =============================================================== utilities */
const TZ = 'Asia/Bangkok';
const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
function fmtDate(d) {
  if (!d) return '—';
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  return y && m && dd ? `${dd}/${m}/${y}` : String(d);
}
const fmtDT = ts => ts ? new Date(ts).toLocaleString('th-TH', { timeZone: TZ, day: '2-digit', month: '2-digit',
  year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
function daysSince(d) {
  if (!d) return 0;
  const start = new Date(String(d).slice(0, 10) + 'T00:00:00+07:00');
  const today = new Date(todayISO() + 'T00:00:00+07:00');
  return Math.max(0, Math.round((today - start) / 86400000));
}
const money = (v, d = 2) => (v === null || v === undefined || v === '') ? '—' :
  Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const isHttp = u => /^https?:\/\//i.test(String(u || ''));
const uid = () => Math.random().toString(36).slice(2, 10);
const str = v => (v === null || v === undefined) ? '' : String(v);

/* ==================================================================== icons */
const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', x: 'M6 6l12 12M18 6 6 18', back: 'M15 18l-6-6 6-6',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6', check: 'M5 12l5 5 9-10',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10', refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  chevron: 'M6 9l6 6 6-6', bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  warn: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'
};
const Icon = ({ n, s = 18 }) => html`<svg width=${s} height=${s} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[n]} /></svg>`;

/* =================================================================== toasts */
let pushToast = () => {};
function Toasts() {
  const [list, setList] = useState([]);
  pushToast = (msg, type = 'ok') => {
    const id = uid();
    setList(l => [...l, { id, msg, type }]);
    setTimeout(() => setList(l => l.filter(t => t.id !== id)), type === 'error' ? 8000 : 3500);
  };
  return html`<div class="toasts" role="status" aria-live="polite">
    ${list.map(t => html`<div key=${t.id} class=${'toast ' + t.type}>${t.msg}</div>`)}</div>`;
}
const toast = (m, t) => pushToast(m, t);
const fail = e => { console.error(e); toast(e.message || String(e), 'error'); };

/* ================================================================== routing */
function parseHash() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [view, arg] = h.split('/');
  if (view === 'job' && arg) return { view: 'job', jobNo: arg };
  if (view === 'approve') return { view: 'approve' };
  if (view === 'rates') return { view: 'rates' };
  return { view: 'queue' };
}
const go = path => { location.hash = '#/' + path; };

/* ============================================================ บทบาท / ขั้น */
const DESK_DEPTS = ['INTER75', 'INTERNTS', 'COST', 'ADMIN'];
const isInter = d => d === 'INTER75' || d === 'INTERNTS';
function roleOf(me, adminMode) {
  if (me.dept === 'COST') return 'cost';
  if (isInter(me.dept)) return 'inter';
  return adminMode === 'cost' ? 'cost' : 'inter';
}
const isBoss = me => me.is_manager || me.is_admin;

// ขั้นของงานจากมุมแผนกต่างประเทศ/ต้นทุน
const RP_DONE = ['ปิดงาน', 'ซ่อมเสร็จ', 'ยกเลิก'];
function phaseOf(r) {
  if (r.status === 'ยกเลิก') return 'cancel';
  if (r.doc_type === 'RP') {
    if (r.answered) return 'answered';
    if (RP_DONE.includes(r.status)) return 'done';
    return r.assignee_email ? 'asking' : 'free';
  }
  if (!r.inter_state) return api.DONE_STATUSES.includes(r.status) ? 'done' : 'free';
  if (r.inter_state === 'working') return 'working';
  if (r.inter_state === 'returned') return 'returned';
  if (r.inter_state === 'submitted') return 'review';
  if (r.price_state === 'approved') return 'done';
  if (r.price_state === 'submitted') return 'priceReview';
  if (r.price_state === 'returned') return 'priceReturned';
  return 'pricing';
}
const PHASE = {
  free: ['ยังไม่มีคนรับ', 'ph-free'], working: ['กำลังทำราคา', 'ph-work'], returned: ['ถูกตีกลับ', 'ph-back'],
  review: ['รอหัวหน้าต่างประเทศ', 'ph-review'], pricing: ['รอคำนวณราคาขาย', 'ph-cost'],
  priceReturned: ['ราคาขายถูกตีกลับ', 'ph-back'], priceReview: ['รออนุมัติราคาขาย', 'ph-review'],
  done: ['ส่งราคาให้ขายแล้ว', 'ph-done'], cancel: ['ยกเลิก', 'ph-cancel'],
  asking: ['รอคำตอบโรงงาน', 'ph-work'], answered: ['ตอบช่างแล้ว', 'ph-done']
};
const PhaseChip = ({ phase }) => html`<span class=${'chip ' + PHASE[phase][1]}>${PHASE[phase][0]}</span>`;
const DocTag = ({ type }) => type && type !== 'SQ' ? html`<span class=${'tag doc-' + type}>${api.DOC_LABEL[type]}</span>` : '';

/* ===================================================================== app */
function App() {
  const [auth, setAuth] = useState({ state: 'loading' });
  const [route, setRoute] = useState(parseHash());
  const [rows, setRows] = useState(null);
  const [users, setUsers] = useState([]);
  const [rates, setRates] = useState({ rows: [], map: {} });
  const [loadedAt, setLoadedAt] = useState(null);
  const [adminMode, setAdminMode] = useState(localStorage.getItem('desk-mode') || 'inter');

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
        if (!me || !(DESK_DEPTS.includes(me.dept) || me.is_admin)) return setAuth({ state: 'denied', email });
        me.is_admin = me.is_admin || me.dept === 'ADMIN';   // ตรงกับ rfq.current_is_admin()
        setAuth({ state: 'ok', me });
      } catch (e) { setAuth({ state: 'denied', email, error: e.message }); }
    })();
    const { data } = api.sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') location.reload(); });
    return () => data.subscription.unsubscribe();
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([api.loadBoard(), api.loadRates()]);
      setRows(b); setRates(r); setLoadedAt(new Date());
    } catch (e) { fail(e); }
  }, []);
  useEffect(() => {
    if (auth.state !== 'ok') return;
    refresh();
    api.loadUsers().then(setUsers).catch(fail);
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    return () => clearInterval(t);
  }, [auth.state]);

  if (auth.state === 'loading') return html`<div class="gate"><div class="spinner" aria-label="กำลังโหลด"></div></div>`;
  if (auth.state === 'login') return html`<${Gate}>
    <p class="muted">เข้าสู่ระบบด้วยบัญชี Google ที่ได้รับสิทธิ์</p>
    <button class="btn primary lg" onClick=${() => api.login().catch(fail)}>เข้าสู่ระบบด้วย Google</button></${Gate}>`;
  if (auth.state === 'denied') return html`<${Gate}>
    <p class="danger-text">บัญชี <b>${auth.email}</b> ยังไม่มีสิทธิ์ใช้งานส่วนของแผนกต่างประเทศ/ต้นทุน</p>
    <p class="muted small">ฝ่ายขายใช้งานที่ <a href="../sales/">หน้าแผนกขาย</a> · หากควรมีสิทธิ์ กรุณาแจ้งผู้ดูแลระบบ${auth.error ? ` (${auth.error})` : ''}</p>
    <button class="btn" onClick=${api.logout}>เปลี่ยนบัญชี</button></${Gate}>`;

  const me = auth.me;
  const role = roleOf(me, adminMode);
  const switchMode = m => { localStorage.setItem('desk-mode', m); setAdminMode(m); go(''); };
  const nameOf = email => (users.find(u => u.email === email) || {}).display_name || email || '—';
  const ctx = { me, role, users, nameOf, rates, refresh };

  return html`
    <${TopBar} ctx=${ctx} view=${route.view} rows=${rows} switchMode=${me.is_admin && !isInter(me.dept) && me.dept !== 'COST' ? switchMode : null} />
    ${route.view === 'job' && /^RP-/i.test(route.jobNo) ? html`<${RepairPage} key=${route.jobNo} jobNo=${route.jobNo} ctx=${ctx} />`
      : route.view === 'job' ? html`<${JobPage} key=${route.jobNo + role} jobNo=${route.jobNo} ctx=${ctx} />`
      : route.view === 'approve' ? html`<${Queue} ctx=${ctx} rows=${rows} loadedAt=${loadedAt} approveOnly=${true} />`
      : route.view === 'rates' ? html`<${Rates} ctx=${ctx} />`
      : html`<${Queue} ctx=${ctx} rows=${rows} loadedAt=${loadedAt} />`}
    <${Toasts} />`;
}

const Gate = ({ children }) => html`<div class="gate"><div class="gate-card">
  <div class="brand-mark lg">75</div><h1>ระบบขอราคา · ต่างประเทศ / ต้นทุน</h1>${children}</div></div>`;

function approvalsFor(ctx, rows) {
  const { me, role } = ctx;
  if (!isBoss(me) || !rows) return [];
  return rows.filter(r => role === 'inter'
    ? r.inter_state === 'submitted' && (me.is_admin || r.team === me.dept)
    : r.price_state === 'submitted');
}

function TopBar({ ctx, view, rows, switchMode }) {
  const { me, role } = ctx;
  const pending = approvalsFor(ctx, rows).length;
  return html`<header class="topbar">
    <a class="brand" href="#/"><span class="brand-mark">75</span><span>ระบบขอราคา</span>
      <span class="pill">${role === 'cost' ? 'แผนกต้นทุน' : api.DEPT_LABEL[me.dept] && isInter(me.dept) ? api.DEPT_LABEL[me.dept] : 'แผนกต่างประเทศ'}</span></a>
    <nav class="topnav" aria-label="เมนูหลัก">
      <a href="#/" class=${view === 'queue' || view === 'job' ? 'active' : ''}>คิวงาน</a>
      ${isBoss(me) && html`<a href="#/approve" class=${view === 'approve' ? 'active' : ''}>รออนุมัติ${pending ? html` <span class="count-badge">${pending}</span>` : ''}</a>`}
      ${isBoss(me) && html`<a href="../report/">รายงาน</a>`}
    </nav>
    <div class="user">
      ${switchMode && html`<div class="seg" role="group" aria-label="มุมมอง">
        <button class=${role === 'inter' ? 'on' : ''} aria-pressed=${role === 'inter'} onClick=${() => switchMode('inter')}>ต่างประเทศ</button>
        <button class=${role === 'cost' ? 'on' : ''} aria-pressed=${role === 'cost'} onClick=${() => switchMode('cost')}>ต้นทุน</button></div>`}
      <${Bell} />
      <span class="avatar" aria-hidden="true">${(me.display_name || me.email)[0].toUpperCase()}</span>
      <span class="user-name">${me.display_name || me.email}</span>
      <button class="icon-btn" aria-label="ออกจากระบบ" title="ออกจากระบบ"
        onClick=${() => confirm('ออกจากระบบ?') && api.logout()}><${Icon} n="logout" /></button>
    </div>
  </header>`;
}

/* =================================================================== bell */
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

/* ================================================================== queue */
function Queue({ ctx, rows, loadedAt, approveOnly }) {
  const { me, role, nameOf, refresh } = ctx;
  const [filter, setFilter] = useState('todo');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(100);
  const [busy, setBusy] = useState('');

  const all = useMemo(() => (rows || []).map(r => {
    const phase = phaseOf(r);
    const age = daysSince(r.request_date || r.created_at);
    return Object.assign({}, r, { phase, age, mine: r.assignee_email === me.email,
      late: ['free', 'working', 'returned', 'asking'].includes(phase) && age > api.LATE_DAYS,
      hay: [r.job_no, r.customer_name, r.project_name, r.brands, r.sales_person, r.created_by, r.machine_brand, r.machine_model,
        nameOf(r.assignee_email)].join(' ').toLowerCase() });
  }), [rows, me, nameOf]);

  const defs = role === 'inter' ? [
    { key: 'todo', label: 'งานที่ต้องทำ', sub: 'ยังไม่ส่งต้นทุน / ยังไม่ตอบช่าง', dot: '#7A5232', f: r => ['free', 'working', 'returned', 'review', 'asking'].includes(r.phase) },
    { key: 'free', label: 'ยังไม่มีคนรับ', sub: 'กดรับงานได้เลย', dot: '#9C948B', f: r => r.phase === 'free' },
    { key: 'mine', label: 'งานของฉัน', sub: 'ที่ฉันรับผิดชอบ', dot: '#3B82C4', f: r => r.mine && ['working', 'returned', 'review', 'asking'].includes(r.phase) },
    { key: 'returned', label: 'ถูกตีกลับ', sub: 'หัวหน้าให้แก้ไข', dot: '#B42318', f: r => r.phase === 'returned' },
    { key: 'late', label: `ค้างเกิน ${api.LATE_DAYS} วัน`, sub: 'ต้องเร่ง', dot: '#B42318', f: r => r.late }
  ] : [
    { key: 'todo', label: 'รอคำนวณราคาขาย', sub: 'หัวหน้าต่างประเทศอนุมัติแล้ว', dot: '#7A5232', f: r => ['pricing', 'priceReturned'].includes(r.phase) },
    { key: 'returned', label: 'ถูกตีกลับ', sub: 'หัวหน้าต้นทุนให้แก้ไข', dot: '#B42318', f: r => r.phase === 'priceReturned' },
    { key: 'review', label: 'รออนุมัติราคาขาย', sub: 'ส่งหัวหน้าต้นทุนแล้ว', dot: '#8B5CC4', f: r => r.phase === 'priceReview' },
    { key: 'inter', label: 'อยู่ที่ต่างประเทศ', sub: 'กำลังจะมาถึงต้นทุน', dot: '#9C948B', f: r => ['working', 'returned', 'review'].includes(r.phase) }
  ];
  const approvals = approvalsFor(ctx, rows);
  const cur = defs.find(d => d.key === filter) || defs[0];
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const base = approveOnly ? all.filter(r => approvals.some(a => a.job_no === r.job_no))
    : filter === 'all' ? all : all.filter(cur.f);
  const list = base.filter(r => terms.every(t => r.hay.includes(t)));

  async function doTake(e, r) {
    e.stopPropagation();
    setBusy(r.job_no);
    try { await api.take(r.job_no); toast(`รับงาน ${r.job_no} แล้ว`); await refresh(); go('job/' + r.job_no); }
    catch (err) { fail(err); await refresh(); } finally { setBusy(''); }
  }

  return html`<main class="page">
    <div class="page-head">
      <div><h1>${approveOnly ? 'รออนุมัติ' : role === 'inter' ? 'คิวงานขอราคา' : 'งานคำนวณราคาขาย'}</h1>
        <p class="muted">${approveOnly ? (role === 'inter' ? 'ราคาโรงงานที่ทีมส่งให้ตรวจ' : 'ราคาขายที่แผนกต้นทุนส่งให้ตรวจ') + ' · ' : ''}${loadedAt ? 'อัปเดตล่าสุด ' + loadedAt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : 'กำลังโหลด…'}
          <button class="link-btn" onClick=${refresh}><${Icon} n="refresh" s=${14} /> รีเฟรช</button></p></div>
    </div>

    ${!approveOnly && html`<div class="kpis">
      ${defs.map(k => html`<button key=${k.key} class=${'kpi' + (filter === k.key ? ' on' : '') + (k.key === 'late' || k.key === 'returned' ? ' late' : '')}
          aria-pressed=${filter === k.key} onClick=${() => { setFilter(k.key); setLimit(100); }}>
        <span class="kpi-label"><i style=${'background:' + k.dot}></i>${k.label}</span>
        <span class="kpi-num">${rows ? all.filter(k.f).length : '–'}</span>
        <span class="kpi-sub">${k.sub}</span></button>`)}
    </div>`}

    <section class="card">
      <div class="toolbar">
        <label class="search"><${Icon} n="search" s=${16} />
          <input type="search" placeholder="ค้นหาเลขที่งาน ลูกค้า แบรนด์/เครื่อง ผู้ขอ หรือผู้รับผิดชอบ" value=${q}
            onInput=${e => { setQ(e.target.value); setLimit(100); }} aria-label="ค้นหา" /></label>
        ${!approveOnly && html`<button class=${'btn sm' + (filter === 'all' ? ' on' : '')} onClick=${() => setFilter(filter === 'all' ? 'todo' : 'all')}>
          ${filter === 'all' ? 'เฉพาะงานที่ต้องทำ' : 'แสดงทุกงาน'}</button>`}
        <span class="muted small count">แสดง ${list.length} งาน${approveOnly ? '' : ' · ' + (filter === 'all' ? 'ทุกงาน' : cur.label)}</span>
      </div>
      <div class="table-wrap">
        <table class="t board">
          <thead><tr>
            <th scope="col" style="width:13%">เลขที่ / วันที่</th>
            <th scope="col" style="width:29%">ลูกค้า · ผู้ขอ</th>
            <th scope="col" style="width:14%">แบรนด์</th>
            <th scope="col" style="width:7%">รายการ</th>
            <th scope="col" style="width:15%">ขั้นตอน</th>
            <th scope="col" style="width:14%">ผู้รับผิดชอบ</th>
            <th scope="col" style="width:8%">รอมา</th>
          </tr></thead>
          <tbody>
            ${!rows && html`<tr><td colspan="7" class="empty">กำลังโหลดข้อมูล…</td></tr>`}
            ${rows && !list.length && html`<tr><td colspan="7" class="empty">${approveOnly ? 'ไม่มีงานรออนุมัติ' : 'ไม่พบงานตามเงื่อนไข'}</td></tr>`}
            ${list.slice(0, limit).map(r => html`<tr key=${r.job_no} class="row" tabindex="0"
                onClick=${() => go('job/' + r.job_no)} onKeyDown=${e => e.key === 'Enter' && e.target === e.currentTarget && go('job/' + r.job_no)}>
              <td><div class="strong">${r.job_no}</div><div class="muted small">${fmtDate(r.request_date)} <${DocTag} type=${r.doc_type} /></div></td>
              <td><div>${r.customer_name || '—'}</div><div class="muted small">${[r.project_name, r.dept === 'TECH' ? 'ช่าง ' + (r.created_by || '—') : r.sales_person].filter(Boolean).join(' · ') || '—'}</div></td>
              <td>${(r.machine_brand || r.machine_model) && html`<div class="small strong">${[r.machine_brand, r.machine_model].filter(Boolean).join(' ')}</div>`}
                ${(r.brands || '').split(', ').filter(b => b && b !== r.machine_brand).slice(0, 2).map(b => html`<span key=${b} class="tag">${b}</span>`)}</td>
              <td class="small">${r.doc_type === 'RP' ? '—' : r.item_count}</td>
              <td><${PhaseChip} phase=${r.phase} /><div class="muted xsmall">${r.status}</div></td>
              <td>${r.phase === 'free' && role === 'inter'
                ? html`<button class="btn sm outline" disabled=${busy === r.job_no} onClick=${e => doTake(e, r)}>รับงานนี้</button>`
                : html`<span class="small">${r.assignee_email ? nameOf(r.assignee_email) : '—'}</span>${r.team && html`<div class="muted xsmall">${api.DEPT_LABEL[r.team]}</div>`}`}</td>
              <td class=${r.late ? 'late-text' : ''}>${['done', 'cancel', 'answered'].includes(r.phase) ? '—' : r.age + ' วัน'}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>
      ${list.length > limit && html`<div class="more"><button class="btn sm" onClick=${() => setLimit(limit + 200)}>แสดงเพิ่ม (${list.length - limit})</button></div>`}
    </section>
  </main>`;
}

/* ================================================================ job page */
function interForm(job) {
  const c = job.costing || {};
  const byLine = Object.fromEntries(job.lines.map(l => [l.line_no, l]));
  return {
    ship: { ship_mode: c.ship_mode || '', incoterm: c.incoterm || '', origin_country: c.origin_country || '',
      packages: c.packages || '', gross_kg: str(c.gross_kg), inland: str(c.inland), inland_cur: c.inland_cur || 'EUR',
      freight: str(c.freight), freight_cur: c.freight_cur || 'USD', local_thb: str(c.local_thb), crate_thb: str(c.crate_thb),
      other: str(c.other), other_cur: c.other_cur || 'THB', ship_days: str(c.ship_days), inter_note: c.inter_note || '' },
    lines: job.job_items.map(it => {
      const l = byLine[it.line_no] || {};
      return { line_no: it.line_no, qty: it.qty, factory: l.factory || '', currency: l.currency || 'EUR',
        price_list: str(l.price_list), d1: str(l.d1), d2: str(l.d2), d3: str(l.d3), d4: str(l.d4), d5: str(l.d5),
        confirm: l.confirm || 'รอยืนยัน', prod_days: str(l.prod_days), hs_code: l.hs_code || '',
        duty_pct: str(l.duty_pct), form_pct: str(l.form_pct), remark: l.remark || '' };
    })
  };
}
function costForm(job) {
  const byLine = Object.fromEntries(job.lines.map(l => [l.line_no, l]));
  return { note: (job.costing || {}).cost_note || '',
    lines: job.job_items.map(it => {
      const l = byLine[it.line_no] || {};
      return { line_no: it.line_no, qty: it.qty, confirm: l.confirm, currency: l.currency, net_fc: l.net_fc,
        sell: str(l.selling_unit), lead: l.lead_time || '' };
    }) };
}
const interPayload = f => ({
  shipMode: f.ship.ship_mode, incoterm: f.ship.incoterm, originCountry: f.ship.origin_country, packages: f.ship.packages,
  grossKg: f.ship.gross_kg, inland: f.ship.inland, inlandCur: f.ship.inland_cur, freight: f.ship.freight,
  freightCur: f.ship.freight_cur, localThb: f.ship.local_thb, crateThb: f.ship.crate_thb, other: f.ship.other,
  otherCur: f.ship.other_cur, shipDays: f.ship.ship_days, interNote: f.ship.inter_note,
  items: f.lines.map(l => ({ lineNo: l.line_no, factory: l.factory, currency: l.currency, priceList: l.price_list,
    d1: l.d1, d2: l.d2, d3: l.d3, d4: l.d4, d5: l.d5, confirm: l.confirm, prodDays: l.prod_days, hsCode: l.hs_code,
    dutyPct: l.duty_pct, formPct: l.form_pct, remark: l.remark }))
});

function checklist(f) {
  const conf = f.lines.filter(l => l.confirm === 'ยืนยันแล้ว');
  return [
    [f.lines.every(l => l.confirm !== 'รอยืนยัน'), 'ทุกรายการระบุผลจาก Supplier (ยืนยัน / ขอไม่ได้)'],
    [conf.every(l => (num(l.price_list) || 0) > 0), 'รายการที่ยืนยันแล้วมี Price List'],
    [conf.every(l => (num(l.prod_days) || 0) > 0), 'รายการที่ยืนยันแล้วมีระยะเวลาผลิต'],
    [f.ship.freight !== '', 'ใส่ค่า Freight แล้ว (ไม่มีค่าใช้จ่ายให้ใส่ 0)']
  ];
}

const DESK_STEPS = ['รับงาน', 'ราคาโรงงาน', 'Freight', 'หัวหน้าต่างประเทศ', 'คำนวณราคาขาย', 'อนุมัติราคาขาย', 'แจ้งขายแล้ว'];
function stepOf(job) {
  const c = job.costing;
  if (!c) return api.DONE_STATUSES.includes(job.status) ? 7 : 0;
  if (c.inter_state === 'working' || c.inter_state === 'returned') return job.status === 'รอ Freight' ? 2 : 1;
  if (c.inter_state === 'submitted') return 3;
  if (c.price_state === 'submitted') return 5;
  if (c.price_state === 'approved') return 7;
  return 4;
}

function JobPage({ jobNo, ctx }) {
  const { me, role, users, nameOf, refresh } = ctx;
  const [job, setJob] = useState(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState(null);           // ฟอร์มต่างประเทศ
  const [cf, setCf] = useState(null);         // ฟอร์มต้นทุน
  const [base, setBase] = useState('');       // สำหรับตรวจว่ายังไม่บันทึก
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [moreDisc, setMoreDisc] = useState(false);
  const [moreTax, setMoreTax] = useState(false);

  const load = useCallback(async () => {
    try {
      const j = await api.loadJob(jobNo);
      const nf = interForm(j), ncf = costForm(j);
      setJob(j); setF(nf); setCf(ncf); setBase(JSON.stringify([nf, ncf]));
      setMoreDisc(j.lines.some(l => l.d3 || l.d4 || l.d5));
      setMoreTax(j.lines.some(l => l.hs_code || l.form_pct));
    } catch (e) { setErr(e.message); }
  }, [jobNo]);
  useEffect(() => { load(); }, [load]);

  const dirty = f && base && JSON.stringify([f, cf]) !== base;
  useEffect(() => {
    const h = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (err) return html`<main class="page"><a class="btn sm" href="#/"><${Icon} n="back" s=${16} /> กลับไปคิวงาน</a><p class="danger-text">${err}</p></main>`;
  if (!job || !f) return html`<main class="page"><div class="spinner" aria-label="กำลังโหลด"></div></main>`;

  const c = job.costing;
  const closed = ['ยกเลิก', 'ปิดงาน'].includes(job.status);
  const canTake = role === 'inter' && !c && !api.DONE_STATUSES.includes(job.status);
  const canEditInter = role === 'inter' && c && ['working', 'returned'].includes(c.inter_state) && !closed &&
    (c.assignee_email === me.email || isBoss(me));
  const canReviewInter = role === 'inter' && c && c.inter_state === 'submitted' && (me.is_admin || (me.is_manager && c.team === me.dept));
  const canEditCost = role === 'cost' && c && c.inter_state === 'approved' && ['pending', 'returned'].includes(c.price_state) && !closed;
  const canReviewCost = role === 'cost' && c && c.price_state === 'submitted' && isBoss(me);
  const showCost = c && c.inter_state === 'approved';
  const step = stepOf(job);

  const checks = checklist(f);
  const ready = checks.every(x => x[0]);
  const setShip = (k, v) => setF(Object.assign({}, f, { ship: Object.assign({}, f.ship, { [k]: v }) }));
  const setLine = (i, k, v) => { const lines = f.lines.slice(); lines[i] = Object.assign({}, lines[i], { [k]: v }); setF(Object.assign({}, f, { lines })); };
  const setCostLine = (i, k, v) => {
    const lines = cf.lines.slice();
    lines[i] = Object.assign({}, lines[i], { [k]: v }); setCf(Object.assign({}, cf, { lines }));
  };

  async function run(fn, okMsg, after) {
    setBusy(true);
    try { await fn(); toast(okMsg); setNote(''); await load(); refresh(); if (after) after(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  const saveInter = submit => {
    if (submit && !confirm('ส่งราคาให้หัวหน้าแผนกต่างประเทศตรวจ? หลังส่งจะแก้ไม่ได้จนกว่าหัวหน้าจะตีกลับ')) return;
    run(() => api.interSave(jobNo, interPayload(f), submit), submit ? 'ส่งให้หัวหน้าแล้ว' : 'บันทึกแล้ว');
  };
  const saveCost = submit => {
    if (submit && !confirm('ส่งราคาขายให้หัวหน้าแผนกต้นทุนอนุมัติ?')) return;
    run(() => api.costSave(jobNo, { costNote: cf.note, items: cf.lines.map(l => ({ lineNo: l.line_no, sellingUnit: l.sell, leadTime: l.lead })) }, submit),
      submit ? 'ส่งให้หัวหน้าแผนกต้นทุนแล้ว' : 'บันทึกแล้ว');
  };
  const review = (fn, approve) => {
    if (approve && !confirm(role === 'inter' ? 'อนุมัติและส่งต่อแผนกต้นทุน?' : 'อนุมัติราคาขายและแจ้งฝ่ายขาย?')) return;
    run(() => fn(jobNo, approve, note), approve ? 'อนุมัติแล้ว' : 'ตีกลับแล้ว');
  };

  const items = job.job_items;
  const lineIdx = Object.fromEntries(items.map((it, i) => [it.line_no, i]));
  const sellTotal = cf.lines.reduce((a, l) => a + (num(l.sell) || 0) * (num(l.qty) || 0), 0);
  const In = (val, on, props = {}) => html`<input class="in sm" value=${val} onInput=${e => on(e.target.value)} ...${props} />`;

  return html`<main class="page job-page">
    <div class="page-head">
      <div>
        <a class="link-btn" href="#/"><${Icon} n="back" s=${14} /> กลับไปคิวงาน</a>
        <div class="row-gap"><h1>${job.job_no}</h1><${PhaseChip} phase=${phaseOf(Object.assign({ status: job.status }, c || {}))} />
          <span class="muted small">${job.status}</span></div>
        <p class="muted">${job.customer_name || '—'} · ${job.dept === 'TECH' ? 'ช่าง ' + (job.created_by || '—') : 'เซลส์ ' + (job.sales_person || '—')} · เปิดงาน ${fmtDate(job.request_date)}
          ${c && html` · ผู้รับผิดชอบ <b>${nameOf(c.assignee_email)}</b> (${api.DEPT_LABEL[c.team]})`}</p>
      </div>
    </div>

    ${job.status === 'ยกเลิก' ? html`<div class="banner danger">${job.dept === 'TECH' ? 'แผนกช่าง' : 'ฝ่ายขาย'}ยกเลิกงานนี้แล้ว</div>`
      : html`<ol class="steps wide-steps">${DESK_STEPS.map((s, i) => html`<li key=${s} class=${i < step ? 'done' : i === step ? 'current' : ''}><i></i><span>${s}</span></li>`)}</ol>`}
    ${c && c.inter_state === 'returned' && html`<div class="banner danger"><b>หัวหน้าตีกลับ:</b> ${c.inter_review_note} <span class="muted small">· ${nameOf(c.inter_reviewed_by)} ${fmtDT(c.inter_reviewed_at)}</span></div>`}
    ${c && c.price_state === 'returned' && role === 'cost' && html`<div class="banner danger"><b>หัวหน้าต้นทุนตีกลับ:</b> ${c.price_review_note} <span class="muted small">· ${fmtDT(c.price_reviewed_at)}</span></div>`}

    <div class="job-grid">
      <div class="job-main">
        <section class="card">
          <div class="section-head"><h2>1 · ราคาโรงงาน</h2>
            <div class="row-gap">
              <button class="link-btn" onClick=${() => setMoreDisc(!moreDisc)}>${moreDisc ? 'ซ่อน' : 'แสดง'} ส่วนลด D.3–D.5</button>
              <button class="link-btn" onClick=${() => setMoreTax(!moreTax)}>${moreTax ? 'ซ่อน' : 'แสดง'} HS Code / Form%</button></div></div>
          <p class="muted small">NET FC = Price List หักส่วนลดแบบทบ ${!canEditInter ? '· อ่านอย่างเดียว' : ''}</p>
          <div class="table-wrap bordered"><table class="t compact costing">
            <thead><tr>
              <th scope="col" style="min-width:190px">รายการที่ขอ</th><th scope="col">จำนวน</th><th scope="col">โรงงาน</th>
              <th scope="col">สกุล</th><th scope="col">Price List</th><th scope="col">D.1%</th><th scope="col">D.2%</th>
              ${moreDisc && html`<th scope="col">D.3%</th><th scope="col">D.4%</th><th scope="col">D.5%</th>`}
              <th scope="col">NET FC</th><th scope="col">Supplier</th><th scope="col">ผลิต (วัน)</th><th scope="col">Duty%</th>
              ${moreTax && html`<th scope="col">HS Code</th><th scope="col">Form%</th>`}
              <th scope="col" style="min-width:140px">หมายเหตุ</th>
            </tr></thead>
            <tbody>${f.lines.map((l, i) => {
              const it = items[i];
              const nf = netFc(l);
              const missPrice = l.confirm === 'ยืนยันแล้ว' && !(num(l.price_list) > 0);
              return html`<tr key=${l.line_no} class=${l.confirm === 'ขอไม่ได้' ? 'dim' : ''}>
                <td><div class="strong small">${it.model || '—'} ${it.brand && html`<span class="tag">${it.brand}</span>`}</div>
                  <div class="muted xsmall">${it.product_name}</div>
                  ${(it.item_remark || it.reference_detail) && html`<div class="muted xsmall">เซลส์: ${[it.reference_detail, it.item_remark].filter(Boolean).join(' · ')}</div>`}
                  ${isHttp(it.image_url) && html`<a class="xsmall" href=${it.image_url} target="_blank" rel="noopener">ดูรูป</a>`}</td>
                <td>${money(it.qty, 0)}</td>
                ${canEditInter ? html`
                  <td>${In(l.factory, v => setLine(i, 'factory', v), { 'aria-label': 'โรงงาน', style: 'min-width:110px' })}</td>
                  <td><select class="in sm cur-in" aria-label="สกุลเงิน" value=${l.currency} onChange=${e => setLine(i, 'currency', e.target.value)}>
                    ${api.CURRENCIES.map(x => html`<option key=${x} value=${x}>${x}</option>`)}</select></td>
                  <td>${In(l.price_list, v => setLine(i, 'price_list', v), { 'aria-label': 'Price List', inputmode: 'decimal', class: 'in sm amt price-in' + (missPrice ? ' need' : '') })}</td>
                  ${['d1', 'd2'].concat(moreDisc ? ['d3', 'd4', 'd5'] : []).map(k => html`<td key=${k}>${In(l[k], v => setLine(i, k, v), { 'aria-label': 'ส่วนลด ' + k.toUpperCase(), inputmode: 'decimal', class: 'in sm amt pct' })}</td>`)}
                  <td class="strong nowrap">${nf === null ? '—' : money(nf)}</td>
                  <td><select class=${'in sm confirm-in' + (l.confirm === 'รอยืนยัน' ? ' need' : '')} aria-label="ผลจาก Supplier" value=${l.confirm} onChange=${e => setLine(i, 'confirm', e.target.value)}>
                    ${api.CONFIRM.map(x => html`<option key=${x} value=${x}>${x}</option>`)}</select></td>
                  <td>${In(l.prod_days, v => setLine(i, 'prod_days', v), { 'aria-label': 'ระยะผลิต', inputmode: 'numeric', class: 'in sm amt pct' })}</td>
                  <td>${In(l.duty_pct, v => setLine(i, 'duty_pct', v), { 'aria-label': 'Duty%', inputmode: 'decimal', class: 'in sm amt pct' })}</td>
                  ${moreTax && html`<td>${In(l.hs_code, v => setLine(i, 'hs_code', v), { 'aria-label': 'HS Code', style: 'min-width:90px' })}</td>
                    <td>${In(l.form_pct, v => setLine(i, 'form_pct', v), { 'aria-label': 'Form%', inputmode: 'decimal', class: 'in sm amt pct' })}</td>`}
                  <td>${In(l.remark, v => setLine(i, 'remark', v), { 'aria-label': 'หมายเหตุ' })}</td>`
                : html`
                  <td class="small">${l.factory || '—'}</td><td class="small">${l.currency}</td>
                  <td class="small amt">${money(num(l.price_list))}</td>
                  ${['d1', 'd2'].concat(moreDisc ? ['d3', 'd4', 'd5'] : []).map(k => html`<td key=${k} class="small">${l[k] || '—'}</td>`)}
                  <td class="strong nowrap">${nf === null ? '—' : money(nf)}</td>
                  <td><span class=${'chip ' + (l.confirm === 'ยืนยันแล้ว' ? 'ph-done' : l.confirm === 'ขอไม่ได้' ? 'ph-back' : 'ph-free')}>${l.confirm}</span></td>
                  <td class="small">${l.prod_days || '—'}</td><td class="small">${l.duty_pct || '—'}</td>
                  ${moreTax && html`<td class="small">${l.hs_code || '—'}</td><td class="small">${l.form_pct || '—'}</td>`}
                  <td class="small">${l.remark || '—'}</td>`}
              </tr>`;
            })}</tbody></table></div>
        </section>

        <section class="card">
          <h2>2 · ขนส่งและหีบห่อ</h2>
          <p class="muted small">ใส่ครั้งเดียวต่องาน</p>
          <fieldset class="ship-grid" disabled=${!canEditInter}>
            <label><span class="lb">วิธีขนส่ง</span><select class="in" value=${f.ship.ship_mode} onChange=${e => setShip('ship_mode', e.target.value)}>
              <option value="">— เลือก —</option>${api.SHIP_MODES.map(x => html`<option key=${x} value=${x}>${x}</option>`)}</select></label>
            <label><span class="lb">Incoterm</span><select class="in" value=${f.ship.incoterm} onChange=${e => setShip('incoterm', e.target.value)}>
              <option value="">— เลือก —</option>${api.INCOTERMS.map(x => html`<option key=${x} value=${x}>${x}</option>`)}</select></label>
            <label><span class="lb">ประเทศต้นทาง</span><input class="in" value=${f.ship.origin_country} onInput=${e => setShip('origin_country', e.target.value)} /></label>
            <label><span class="lb">หีบห่อ · ขนาด (ซม.)</span><input class="in" placeholder="เช่น 2 ลัง · 80×60×70" value=${f.ship.packages} onInput=${e => setShip('packages', e.target.value)} /></label>
            <label><span class="lb">น้ำหนักรวม (กก.)</span><input class="in" inputmode="decimal" value=${f.ship.gross_kg} onInput=${e => setShip('gross_kg', e.target.value)} /></label>
            <${Money} label="Inland ค่ารถต้นทาง" v=${f.ship.inland} cur=${f.ship.inland_cur} on=${v => setShip('inland', v)} onCur=${v => setShip('inland_cur', v)} />
            <${Money} label="Freight ค่าระวาง" v=${f.ship.freight} cur=${f.ship.freight_cur} on=${v => setShip('freight', v)} onCur=${v => setShip('freight_cur', v)} need=${f.ship.freight === ''} placeholder="รอ Forwarder" />
            <${Money} label="ค่าใช้จ่ายอื่น" v=${f.ship.other} cur=${f.ship.other_cur} on=${v => setShip('other', v)} onCur=${v => setShip('other_cur', v)} />
            <label><span class="lb">Local Charge ปลายทาง (บาท)</span><input class="in" inputmode="decimal" value=${f.ship.local_thb} onInput=${e => setShip('local_thb', e.target.value)} /></label>
            <label><span class="lb">ค่าตอกลังไม้ (บาท)</span><input class="in" inputmode="decimal" value=${f.ship.crate_thb} onInput=${e => setShip('crate_thb', e.target.value)} /></label>
            <label><span class="lb">ขนส่งถึงไทย (วัน)</span><input class="in" inputmode="numeric" value=${f.ship.ship_days} onInput=${e => setShip('ship_days', e.target.value)} /></label>
            <label class="span-2"><span class="lb">หมายเหตุถึงแผนกต้นทุน</span><input class="in" value=${f.ship.inter_note} onInput=${e => setShip('inter_note', e.target.value)} /></label>
          </fieldset>
        </section>

        ${showCost && (role === 'cost' || c.price_state === 'approved') && html`<section class="card">
          <h2>3 · ราคาขาย</h2>
          <p class="muted small">แผนกต้นทุนใส่ราคาขายต่อหน่วย (บาท) และระยะส่งของที่จะแจ้งฝ่ายขาย</p>
          <div class="table-wrap bordered"><table class="t compact">
            <thead><tr><th scope="col">รายการ</th><th scope="col">จำนวน</th><th scope="col" class="amt">NET FC</th>
              <th scope="col">ราคาขาย/หน่วย</th><th scope="col">ระยะส่งของ</th><th scope="col" class="amt">รวม</th></tr></thead>
            <tbody>${cf.lines.map((l, i) => html`<tr key=${l.line_no} class=${l.confirm === 'ขอไม่ได้' ? 'dim' : ''}>
              <td class="small strong">${items[lineIdx[l.line_no]].model || '—'}</td>
              <td class="small">${money(l.qty, 0)}</td>
              ${l.confirm === 'ขอไม่ได้' ? html`<td colspan="4" class="muted small">โรงงานไม่สามารถเสนอราคาได้ (แจ้งฝ่ายขายอัตโนมัติ)</td>` : html`
                <td class="amt small nowrap">${l.net_fc === null || l.net_fc === undefined ? '—' : money(l.net_fc) + ' ' + (l.currency || '')}</td>
                <td>${canEditCost ? In(l.sell, v => setCostLine(i, 'sell', v), { 'aria-label': 'ราคาขายต่อหน่วย', inputmode: 'decimal', class: 'in sm amt price-in' + (!(num(l.sell) > 0) ? ' need' : '') }) : html`<span class="strong">${money(num(l.sell), 0)}</span>`}</td>
                <td>${canEditCost ? In(l.lead, v => setCostLine(i, 'lead', v), { 'aria-label': 'ระยะส่งของ', placeholder: 'เช่น 60-75 วัน', style: 'min-width:120px' }) : html`<span class="small">${l.lead || '—'}</span>`}</td>
                <td class="amt strong">${money((num(l.sell) || 0) * (num(l.qty) || 0), 0)}</td>`}
            </tr>`)}
            <tr class="total"><td colspan="5">รวม</td>
              <td class="amt strong">${money(sellTotal, 0)}</td></tr></tbody></table></div>
          <label class="block-label"><span class="lb">หมายเหตุถึงฝ่ายขาย (แสดงในรายการสินค้า เช่น ราคายืนถึงวันที่)</span>
            <input class="in" disabled=${!canEditCost} value=${cf.note} onInput=${e => setCf(Object.assign({}, cf, { note: e.target.value }))} /></label>
        </section>`}
      </div>

      <aside class="job-side">
        ${canTake && html`<section class="card pad"><h2>งานนี้ยังไม่มีคนรับ</h2>
          <p class="muted small">กดรับงานแล้วสถานะจะเป็น "รอราคาโรงงาน" และเซลส์จะได้รับแจ้งเตือน</p>
          <button class="btn primary block" disabled=${busy} onClick=${() => run(() => api.take(jobNo), 'รับงานแล้ว')}>รับงานนี้</button></section>`}

        ${canEditInter && html`<section class="card pad"><h2>ก่อนส่งหัวหน้า</h2>
          <ul class="checks">${checks.map(([okk, label]) => html`<li key=${label} class=${okk ? 'ok' : ''}><i>${okk && html`<${Icon} n="check" s=${12} />`}</i>${label}</li>`)}</ul>
          <button class="btn primary block" disabled=${busy || !ready} onClick=${() => saveInter(true)}>ส่งให้หัวหน้าอนุมัติ</button>
          <button class="btn block" disabled=${busy || !dirty} onClick=${() => saveInter(false)}>${dirty ? 'บันทึกร่าง' : 'บันทึกแล้ว'}</button>
          <p class="muted xsmall">บันทึกร่างแล้วสถานะจะเปลี่ยนเป็น "รอราคาโรงงาน" หรือ "รอ Freight" ตามข้อมูลที่ใส่ เซลส์เห็นความคืบหน้าได้ทันที</p></section>`}

        ${canReviewInter && html`<${ReviewCard} title="ตรวจราคาโรงงาน" busy=${busy} note=${note} setNote=${setNote}
          flags=${f.lines.filter(l => l.confirm === 'ขอไม่ได้').map(l => `${items[lineIdx[l.line_no]].model}: Supplier ขอไม่ได้ (เซลส์จะได้รับแจ้ง)`)}
          meta=${`ส่งโดย ${nameOf(c.inter_submitted_by)} · ${fmtDT(c.inter_submitted_at)}`}
          approveLabel="อนุมัติ → ส่งแผนกต้นทุน" onApprove=${() => review(api.interReview, true)} onReturn=${() => review(api.interReview, false)} />`}

        ${canEditCost && html`<section class="card pad"><h2>ส่งราคาขาย</h2>
          <p class="muted small">ใส่ราคาขายทุกรายการที่โรงงานเสนอราคาได้ แล้วส่งหัวหน้าแผนกต้นทุนอนุมัติ</p>
          <button class="btn primary block" disabled=${busy || cf.lines.some(l => l.confirm !== 'ขอไม่ได้' && !(num(l.sell) > 0))} onClick=${() => saveCost(true)}>ส่งให้หัวหน้าอนุมัติ</button>
          <button class="btn block" disabled=${busy || !dirty} onClick=${() => saveCost(false)}>${dirty ? 'บันทึกร่าง' : 'บันทึกแล้ว'}</button></section>`}

        ${canReviewCost && html`<${ReviewCard} title="อนุมัติราคาขาย" busy=${busy} note=${note} setNote=${setNote}
          flags=${[]}
          meta=${`ส่งโดย ${nameOf(c.price_submitted_by)} · ${fmtDT(c.price_submitted_at)} · รวม ${money(sellTotal, 0)} บาท`}
          approveLabel="อนุมัติ → แจ้งฝ่ายขาย" onApprove=${() => review(api.costReview, true)} onReturn=${() => review(api.costReview, false)} />`}

        ${role === 'inter' && c && isBoss(me) && ['working', 'returned'].includes(c.inter_state) && html`<${Reassign}
          users=${users.filter(u => isInter(u.dept))} current=${c.assignee_email} busy=${busy}
          onAssign=${email => run(() => api.assign(jobNo, email), 'โอนงานแล้ว')} />`}

        <section class="card pad"><h2>${job.dept === 'TECH' ? 'คำขอจากแผนกช่าง' : 'คำขอจากเซลส์'}</h2>
          ${job.dept === 'TECH' && html`<${MachineCard} job=${job} />`}
          <dl class="facts one">
            <div><dt>ลูกค้า</dt><dd>${job.customer_name || '—'} ${job.customer_code ? '· ' + job.customer_code : ''}</dd></div>
            <div><dt>โครงการ</dt><dd>${job.project_name || '—'}</dd></div>
            <div><dt>ขอราคาจาก</dt><dd>${job.quote_from || '—'}</dd></div>
            <div><dt>ขนส่งที่ลูกค้าต้องการ</dt><dd>${job.shipping_method || '—'}</dd></div>
            <div><dt>กำหนดส่งสินค้า</dt><dd>${fmtDate(job.delivery_date)}</dd></div>
            <div><dt>ชำระเงิน</dt><dd>${job.payment_method || '—'}</dd></div>
          </dl>
          ${job.request_note && html`<p class="note">${job.request_note}</p>`}
          ${job.attachments.length > 0 && html`<div class="files">${job.attachments.map(a => isHttp(a.file_url)
            ? html`<a key=${a.id} class="file" href=${a.file_url} target="_blank" rel="noopener"><${Icon} n="file" s=${16} />${a.file_name}</a>`
            : html`<span key=${a.id} class="file">${a.file_name}</span>`)}</div>`}
        </section>

        <${Chat} jobNo=${jobNo} me=${me} who=${job.dept === 'TECH' ? 'แผนกช่าง' : 'ฝ่ายขาย'} />
        <${History} jobNo=${jobNo} stamp=${job.updated_at} />
      </aside>
    </div>
  </main>`;
}

/* ============================================================ งานซ่อม (RP) */
// ข้อมูลเครื่องและอาการจากช่าง
function MachineCard({ job, wide }) {
  return html`<dl class=${'facts' + (wide ? '' : ' one')}>
      <div><dt>เครื่อง</dt><dd>${[job.machine_brand, job.machine_model].filter(Boolean).join(' ') || '—'}</dd></div>
      <div><dt>Serial No.</dt><dd>${job.serial_no || '—'}</dd></div>
      <div><dt>ประกัน</dt><dd>${job.warranty || '—'}${job.purchase_date ? ' · ซื้อ ' + fmtDate(job.purchase_date) : ''}</dd></div>
      ${job.error_code && html`<div><dt>Error Code</dt><dd>${job.error_code}</dd></div>`}
      ${job.symptom && html`<div><dt>อาการ</dt><dd>${job.symptom}</dd></div>`}
      ${job.cause && html`<div><dt>${job.doc_type === 'RP' ? 'ข้อเสนอแนะช่าง' : 'สาเหตุ'}</dt><dd>${job.cause}</dd></div>`}
      ${job.tech_reason && html`<div><dt>เหตุผลขอราคา</dt><dd>${job.tech_reason}</dd></div>`}
      ${job.linked_job && html`<div><dt>งานซ่อม</dt><dd><a href=${'#/job/' + job.linked_job}>${job.linked_job}</a></dd></div>`}
    </dl>`;
}

function RepairPage({ jobNo, ctx }) {
  const { me, role, users, nameOf, refresh } = ctx;
  const [job, setJob] = useState(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const j = await api.loadJob(jobNo); setJob(j); setText(j.factory_answer || ''); setEditing(!j.factory_answer); }
    catch (e) { setErr(e.message); }
  }, [jobNo]);
  useEffect(() => { load(); }, [load]);
  if (err) return html`<main class="page"><a class="btn sm" href="#/"><${Icon} n="back" s=${16} /> กลับไปคิวงาน</a><p class="danger-text">${err}</p></main>`;
  if (!job) return html`<main class="page"><div class="spinner" aria-label="กำลังโหลด"></div></main>`;

  const c = job.costing;
  const closed = ['ปิดงาน', 'ยกเลิก'].includes(job.status);
  const canTake = role === 'inter' && !c && !RP_DONE.includes(job.status);
  const canAnswer = role === 'inter' && c && !closed && (c.assignee_email === me.email || isBoss(me));
  async function run(fn, okMsg) {
    setBusy(true);
    try { await fn(); toast(okMsg); await load(); refresh(); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  const phase = phaseOf(Object.assign({ doc_type: 'RP', status: job.status, answered: !!job.factory_answer }, c || {}));

  return html`<main class="page job-page">
    <div class="page-head"><div>
      <a class="link-btn" href="#/"><${Icon} n="back" s=${14} /> กลับไปคิวงาน</a>
      <div class="row-gap"><h1>${job.job_no}</h1><${PhaseChip} phase=${phase} /><span class="tag doc-RP">แจ้งซ่อม</span>
        <span class="muted small">${job.status}</span></div>
      <p class="muted">${job.customer_name || '—'}${job.province ? ' · ' + job.province : ''} · ผู้แจ้ง ${job.created_by || '—'} · เปิดงาน ${fmtDate(job.request_date)}
        ${c && html` · ผู้รับผิดชอบ <b>${nameOf(c.assignee_email)}</b> (${api.DEPT_LABEL[c.team]})`}</p>
    </div></div>
    ${job.status === 'ยกเลิก' && html`<div class="banner danger">แผนกช่างยกเลิกงานนี้แล้ว</div>`}

    <div class="job-grid">
      <div class="job-main">
        <section class="card pad">
          <h2>คำถามจากช่าง</h2>
          <p class="note big">${job.factory_question || html`<span class="muted">ไม่มีคำถามถึงโรงงาน</span>`}</p>
          <${MachineCard} job=${job} wide />
        </section>

        <section class="card pad">
          <div class="section-head"><h2>คำตอบจากโรงงาน</h2>
            ${job.factory_answer && !editing && canAnswer && html`<button class="link-btn" onClick=${() => setEditing(true)}><${Icon} n="edit" s=${14} /> แก้ไข / เพิ่มเติม</button>`}</div>
          ${job.factory_answer && !editing && html`<p class="note big">${job.factory_answer}</p>
            <p class="muted xsmall">ตอบเมื่อ ${fmtDT(job.answered_at)} · ${nameOf(job.answered_by)}</p>`}
          ${editing && canAnswer && html`
            <textarea class="in" rows="6" aria-label="คำตอบจากโรงงาน" value=${text} onInput=${e => setText(e.target.value)}
              placeholder="สรุปคำตอบจากโรงงาน เช่น สาเหตุ อะไหล่ที่ต้องเปลี่ยน (Part No.) ระยะเวลา"></textarea>
            <div class="row-gap"><button class="btn primary" disabled=${busy || !text.trim()}
                onClick=${() => run(() => api.answer(jobNo, text), 'ส่งคำตอบให้ช่างแล้ว')}>ส่งคำตอบให้ช่าง</button>
              ${job.factory_answer && html`<button class="btn" onClick=${() => { setText(job.factory_answer); setEditing(false); }}>ยกเลิก</button>`}</div>
            <p class="muted xsmall">ช่างจะได้รับแจ้งเตือน และสถานะงานซ่อมจะเป็น "ได้รับคำตอบโรงงาน" ถ้าต้องสั่งอะไหล่ ช่างจะเปิดขอราคาอะไหล่ต่อเอง</p>`}
          ${!job.factory_answer && !canAnswer && html`<p class="muted small">${c ? 'รอ ' + nameOf(c.assignee_email) + ' สอบถามโรงงาน' : 'ยังไม่มีคนรับงานนี้'}</p>`}
        </section>
      </div>

      <aside class="job-side">
        ${canTake && html`<section class="card pad"><h2>งานนี้ยังไม่มีคนรับ</h2>
          <p class="muted small">กดรับงานแล้วสถานะจะเป็น "รอคำตอบโรงงาน" และช่างจะได้รับแจ้งเตือน</p>
          <button class="btn primary block" disabled=${busy} onClick=${() => run(() => api.take(jobNo), 'รับงานแล้ว')}>รับงานนี้</button></section>`}
        ${role === 'inter' && c && isBoss(me) && !job.factory_answer && html`<${Reassign}
          users=${users.filter(u => isInter(u.dept))} current=${c.assignee_email} busy=${busy}
          onAssign=${email => run(() => api.assign(jobNo, email), 'โอนงานแล้ว')} />`}
        ${job.attachments.length > 0 && html`<section class="card pad"><h2>ไฟล์จากช่าง</h2><div class="files">${job.attachments.map(a => isHttp(a.file_url)
          ? html`<a key=${a.id} class="file" href=${a.file_url} target="_blank" rel="noopener"><${Icon} n="file" s=${16} />${a.file_name}</a>`
          : html`<span key=${a.id} class="file">${a.file_name}</span>`)}</div></section>`}
        <${Chat} jobNo=${jobNo} me=${me} who="แผนกช่าง" />
        <${History} jobNo=${jobNo} stamp=${job.updated_at} />
      </aside>
    </div>
  </main>`;
}

function Money({ label, v, cur, on, onCur, need, placeholder }) {
  return html`<div class="money-field"><span class="lb">${label}</span><div class="row-gap tight">
    <select class="in cur" aria-label=${label + ' สกุลเงิน'} value=${cur} onChange=${e => onCur(e.target.value)}>
      ${api.CURRENCIES.map(x => html`<option key=${x} value=${x}>${x}</option>`)}</select>
    <input class=${'in' + (need ? ' need' : '')} aria-label=${label} inputmode="decimal" placeholder=${placeholder || ''} value=${v} onInput=${e => on(e.target.value)} /></div></div>`;
}

function ReviewCard({ title, meta, flags, note, setNote, busy, approveLabel, onApprove, onReturn }) {
  return html`<section class="card pad review-card"><h2>${title}</h2>
    <p class="muted small">${meta}</p>
    ${flags.length > 0 && html`<ul class="flags">${flags.map(x => html`<li key=${x}><${Icon} n="warn" s=${14} />${x}</li>`)}</ul>`}
    <label class="block-label"><span class="lb">หมายเหตุ (ต้องใส่เมื่อตีกลับ)</span>
      <textarea class="in" rows="3" value=${note} onInput=${e => setNote(e.target.value)}></textarea></label>
    <button class="btn primary block" disabled=${busy} onClick=${onApprove}>${approveLabel}</button>
    <button class="btn block danger-outline" disabled=${busy || !note.trim()} onClick=${onReturn}>ตีกลับให้แก้ไข</button>
  </section>`;
}

function Reassign({ users, current, busy, onAssign }) {
  const [to, setTo] = useState('');
  return html`<section class="card pad"><h2>โอนงาน <span class="muted small">(หัวหน้า)</span></h2>
    <div class="row-gap tight"><select class="in" aria-label="โอนงานให้" value=${to} onChange=${e => setTo(e.target.value)}>
      <option value="">— เลือกคนในทีม —</option>
      ${users.filter(u => u.email !== current).map(u => html`<option key=${u.email} value=${u.email}>${u.display_name || u.email} · ${api.DEPT_LABEL[u.dept]}</option>`)}</select>
      <button class="btn" disabled=${busy || !to} onClick=${() => onAssign(to)}>โอน</button></div></section>`;
}

function Chat({ jobNo, me, who }) {
  const [list, setList] = useState([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef();
  const load = useCallback(() => api.loadComments(jobNo).then(setList).catch(fail), [jobNo]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [list.length]);
  async function send(e) {
    e.preventDefault();
    if (!msg.trim()) return;
    setBusy(true);
    try { await api.addComment(jobNo, msg.trim()); setMsg(''); await load(); } catch (e2) { fail(e2); } finally { setBusy(false); }
  }
  return html`<section class="card pad"><h2>แชทกับ${who || 'ฝ่ายขาย'}</h2>
    <div class="chat" ref=${box}>
      ${!list.length && html`<p class="muted small">ยังไม่มีข้อความ</p>`}
      ${list.map(c => {
        const mine = (c.sender || '').toLowerCase() === me.email;
        return html`<div key=${c.id} class=${'bubble' + (mine ? ' me' : '')}>
          <div class="meta">${c.dept_label || ''} · ${mine ? 'คุณ' : c.sender} · ${fmtDT(c.ts)}</div>
          <div class="text">${c.message}</div>
          ${isHttp(c.file_link) && html`<a class="xsmall" href=${c.file_link} target="_blank" rel="noopener">ไฟล์แนบ</a>`}</div>`;
      })}
    </div>
    <form class="chat-form" onSubmit=${send}>
      <input aria-label="พิมพ์ข้อความ" placeholder="พิมพ์ข้อความ…" value=${msg} onInput=${e => setMsg(e.target.value)} />
      <button class="btn primary" disabled=${busy || !msg.trim()}>ส่ง</button>
    </form></section>`;
}

function History({ jobNo, stamp }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState([]);
  useEffect(() => { if (open) api.loadHistory(jobNo).then(setList).catch(fail); }, [open, stamp]);
  return html`<section class="card pad">
    <button class="link-btn" onClick=${() => setOpen(!open)} aria-expanded=${open}>ประวัติสถานะ <${Icon} n="chevron" s=${14} /></button>
    ${open && html`<ul class="history">${list.map(h => html`<li key=${h.id}><b class="small">${h.status}</b>
      <span class="muted small"> · ${fmtDT(h.ts)} · ${h.updated_by}</span>${h.remark && html`<div class="small">${h.remark}</div>`}</li>`)}</ul>`}
  </section>`;
}

/* =================================================================== rates */
function Rates({ ctx }) {
  const { me, role, rates, refresh, nameOf } = ctx;
  const canEdit = role === 'cost' || me.is_admin;
  const [edit, setEdit] = useState({});
  const [cur, setCur] = useState('');
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(c, v) {
    setBusy(true);
    try { await api.setRate(c, num(v)); toast(`บันทึกอัตรา ${c.toUpperCase()} แล้ว`); setEdit({}); setCur(''); setRate(''); await refresh(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  return html`<main class="page narrow">
    <div class="page-head"><div><h1>อัตราแลกเปลี่ยน</h1>
      <p class="muted">บาทต่อ 1 หน่วยเงิน · ใช้คิดต้นทุนถึงคลัง ${canEdit ? '' : '· แผนกต้นทุนเป็นผู้ดูแล'}</p></div></div>
    <section class="card">
      <div class="table-wrap"><table class="t">
        <thead><tr><th scope="col">สกุลเงิน</th><th scope="col">บาทต่อหน่วย</th><th scope="col">แก้ไขล่าสุด</th>${canEdit && html`<th scope="col"></th>`}</tr></thead>
        <tbody>${rates.rows.map(r => html`<tr key=${r.cur}>
          <td class="strong">${r.cur}</td>
          <td>${edit.cur === r.cur ? html`<input class="in sm amt" aria-label=${'อัตรา ' + r.cur} value=${edit.v} onInput=${e => setEdit({ cur: r.cur, v: e.target.value })} />` : money(r.rate_thb, 4)}</td>
          <td class="muted small">${fmtDT(r.updated_at)} · ${r.updated_by === 'system' ? 'ระบบ' : nameOf(r.updated_by)}</td>
          ${canEdit && html`<td>${r.cur === 'THB' ? '' : edit.cur === r.cur
            ? html`<div class="row-gap tight"><button class="btn sm primary" disabled=${busy} onClick=${() => save(r.cur, edit.v)}>บันทึก</button><button class="btn sm" onClick=${() => setEdit({})}>ยกเลิก</button></div>`
            : html`<button class="btn sm" onClick=${() => setEdit({ cur: r.cur, v: String(r.rate_thb) })}>แก้ไข</button>`}</td>`}
        </tr>`)}</tbody></table></div>
      ${canEdit && html`<form class="toolbar" onSubmit=${e => { e.preventDefault(); save(cur, rate); }}>
        <label class="fl">สกุลเงินใหม่<input class="in sm" maxlength="3" placeholder="เช่น EUR" value=${cur} onInput=${e => setCur(e.target.value.toUpperCase())} /></label>
        <label class="fl">บาทต่อหน่วย<input class="in sm amt" inputmode="decimal" value=${rate} onInput=${e => setRate(e.target.value)} /></label>
        <button class="btn primary sm" disabled=${busy || cur.length !== 3 || !(num(rate) > 0)}>เพิ่ม / อัปเดต</button></form>`}
    </section>
  </main>`;
}

render(html`<${App} />`, document.getElementById('app'));
