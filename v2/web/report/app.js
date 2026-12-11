/*******************************************************************************
 * ระบบขอราคา — รายงานผู้บริหาร (Preact + htm, ไม่ต้อง build)
 * ข้อมูลจาก rfq.report_jobs(from, to): หนึ่งแถวต่องาน แล้วสรุปในหน้านี้
 * ดูได้: ADMIN, หัวหน้าทุกแผนก (is_manager), ผู้บริหาร (dept = EXEC)
 ******************************************************************************/
import { html, render, useState, useEffect, useMemo, useCallback, useRef }
  from 'https://cdn.jsdelivr.net/npm/htm@3.1.1/preact/standalone.module.js';

const CFG = window.APP_CONFIG;
const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, {
  db: { schema: CFG.SUPABASE_SCHEMA || 'rfq' },
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
function must({ data, error }) {
  if (error) throw new Error(error.message || 'เกิดข้อผิดพลาดจากฐานข้อมูล');
  return data;
}

/* =============================================================== utilities */
const TZ = 'Asia/Bangkok';
const DAY = 86400000;
const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const monLabel = ym => { const [y, m] = ym.split('-').map(Number); return `${TH_MON[m - 1]} ${String((y + 543) % 100).padStart(2, '0')}`; };
const fmtDate = d => { if (!d) return '—'; const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${dd}/${m}/${y}`; };
const int = n => Number(n || 0).toLocaleString('en-US');
const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '—';
const days1 = d => d === null || d === undefined ? '—' : (d < 10 ? d.toFixed(1) : Math.round(d)) + ' วัน';
function compact(v) {
  const n = Number(v || 0);
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + ' ล้าน';
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}
const ageDays = d => Math.max(0, Math.round((new Date(todayISO() + 'T00:00:00+07:00') - new Date(String(d).slice(0, 10) + 'T00:00:00+07:00')) / DAY));
const span = (a, b) => { if (!a || !b) return null; const d = (new Date(b) - new Date(a)) / DAY; return d >= 0 ? d : null; };
function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const groupBy = (arr, fn) => arr.reduce((m, x) => { const k = fn(x); (m[k] = m[k] || []).push(x); return m; }, {});

/* ======================================================== นิยามสถานะ/ตัวชี้วัด */
const TYPES = { SQ: 'ขาย · ขอราคา', QT: 'ช่าง · อะไหล่', RP: 'ช่าง · ซ่อม' };
const PRICED = ['แจ้งราคาขายแล้ว', 'ลูกค้าตอบรับ', 'สั่งซื้อแล้ว'];
const WON = ['ลูกค้าตอบรับ', 'สั่งซื้อแล้ว'];
const RP_DONE = ['ซ่อมเสร็จ', 'ปิดงาน', 'ยกเลิก'];
const STUCK_DAYS = 7;
const isQuote = r => r.doc_type !== 'RP';
const isCancel = r => r.status === 'ยกเลิก';
// งานจากชีตเดิม: ต่างประเทศ/ต้นทุนอาจกรอกราคาขายในชีตครบแล้วแต่ไม่ได้เปลี่ยนสถานะ → นับว่าได้ราคา
const isPriced = r => !!r.t_priced || PRICED.includes(r.status) || (r.item_count > 0 && r.priced_items >= r.item_count);
const isWon = r => !!r.t_won || WON.includes(r.status);
const isTaken = r => !!r.t_taken || !!r.assignee_email || isPriced(r);
// งานที่ยังรอฝั่งบริษัท (ยังไม่ได้ราคา / ซ่อมยังไม่เสร็จ)
const isOpen = r => isQuote(r) ? !isPriced(r) && !['ปิดงาน', 'ยกเลิก'].includes(r.status) : !RP_DONE.includes(r.status);

/* ================================================================ periods */
const PERIODS = [['3m', '3 เดือน'], ['6m', '6 เดือน'], ['12m', '12 เดือน'], ['ytd', 'ปีนี้'], ['all', 'ทั้งหมด']];
function periodRange(key) {
  const t = todayISO(), [y, m] = t.split('-').map(Number);
  const back = n => { const d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 10); };
  if (key === '3m') return [back(2), t];
  if (key === '6m') return [back(5), t];
  if (key === '12m') return [back(11), t];
  if (key === 'ytd') return [`${y}-01-01`, t];
  return ['', ''];
}
function monthsBetween(from, to) {
  const out = []; let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } if (out.length > 60) break; }
  return out;
}

/* ================================================================= tooltip */
let showTip = () => {};
function Tip() {
  const [t, setT] = useState(null);
  showTip = setT;
  if (!t) return null;
  const left = Math.min(t.x + 14, window.innerWidth - 220), top = Math.max(8, t.y - 10);
  return html`<div class="tip" style=${{ left: left + 'px', top: top + 'px' }} role="tooltip">
    <div class="tip-title">${t.title}</div>
    ${t.rows.map(r => html`<div class="tip-row"><span>${r.color ? html`<i class="key" style=${{ background: r.color }}></i>` : ''}${r.label}</span><b>${r.value}</b></div>`)}
  </div>`;
}
const tipFrom = (e, title, rows) => {
  const b = e.currentTarget.getBoundingClientRect();
  showTip({ x: e.clientX || b.right, y: e.clientY || b.top, title, rows });
};
const hideTip = () => showTip(null);

/* ================================================================== charts */
const SERIES_COLOR = { SQ: '#257de0', QT: '#f47230', RP: '#00b894' };
// แกน Y เป็นจำนวนเต็มเสมอ: เลือกระยะห่าง 1/2/5/10… ให้ได้ราว 4–5 เส้น
function niceAxis(peak) {
  const raw = Math.max(1, peak) / 4, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = Math.max(1, [1, 2, 5, 10].map(x => x * p).find(x => x >= raw));
  const max = Math.max(step, Math.ceil(peak / step) * step);
  const ticks = []; for (let t = 0; t <= max; t += step) ticks.push(t);
  return { max, ticks };
}
function topRounded(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// คอลัมน์ซ้อนรายเดือน แยกตามประเภทเอกสาร
function useWidth(fallback) {
  const ref = useRef();
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function MonthColumns({ months, keys }) {
  const [box, W] = useWidth(760);
  return html`<div ref=${box}><${Columns} months=${months} keys=${keys} W=${W} /></div>`;
}
function Columns({ months, keys, W }) {
  const H = 260, L = 40, R = 8, T = 22, B = 30;
  const totals = months.map(m => keys.reduce((s, k) => s + (m[k] || 0), 0));
  const { max, ticks } = niceAxis(Math.max(1, ...totals));
  const band = (W - L - R) / Math.max(1, months.length);
  const bw = Math.min(24, band * 0.62);
  const y = v => T + (H - T - B) * (1 - v / max);
  const every = Math.max(1, Math.ceil(56 / band));   // เว้นป้ายเดือนเมื่อแท่งแคบ
  const labelCaps = months.length <= 12 && band >= 26;
  const peak = Math.max(...totals);
  return html`<svg class="cols" viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="จำนวนงานรายเดือนแยกตามประเภท">
    ${ticks.map(t => html`<g><line class="gridline" x1=${L} x2=${W - R} y1=${y(t)} y2=${y(t)} />
      <text x=${L - 8} y=${y(t) + 4} text-anchor="end">${int(t)}</text></g>`)}
    ${months.map((m, i) => {
      const cx = L + band * i + band / 2;
      let acc = 0;
      const present = keys.filter(k => m[k]);
      const segs = present.map((k, j) => {
        const v = m[k], y0 = y(acc), y1 = y(acc + v); acc += v;
        const isTop = j === present.length - 1;
        const h = Math.max(0, y0 - y1 - (j > 0 ? 2 : 0));
        const yy = y1;
        return isTop
          ? html`<path d=${topRounded(cx - bw / 2, yy, bw, h, 4)} fill=${SERIES_COLOR[k]} />`
          : html`<rect x=${cx - bw / 2} y=${yy} width=${bw} height=${h} fill=${SERIES_COLOR[k]} />`;
      });
      const tot = totals[i];
      const tipRows = keys.map(k => ({ label: TYPES[k], value: int(m[k] || 0), color: SERIES_COLOR[k] }))
        .concat([{ label: 'รวม', value: int(tot) }]);
      return html`<g>
        ${segs}
        ${tot > 0 && (labelCaps || tot === peak) && html`<text class="cap" x=${cx} y=${y(tot) - 6} text-anchor="middle">${int(tot)}</text>`}
        ${i % every === 0 && html`<text x=${cx} y=${H - 10} text-anchor="middle">${monLabel(m.ym)}</text>`}
        <rect class="hit" x=${L + band * i} y=${T} width=${band} height=${H - T - B} tabindex="0"
          aria-label=${`${monLabel(m.ym)} รวม ${tot} งาน`}
          onPointerMove=${e => tipFrom(e, monLabel(m.ym), tipRows)} onPointerLeave=${hideTip}
          onFocus=${e => tipFrom(e, monLabel(m.ym), tipRows)} onBlur=${hideTip} />
      </g>`;
    })}
    <line x1=${L} x2=${W - R} y1=${y(0)} y2=${y(0)} stroke="#D6CEC5" />
  </svg>`;
}

// แท่งแนวนอน (ชุดเดียว) — rows: [{label, sub, value, text, tip:[...]}]
function HBars({ rows, empty = 'ยังไม่มีข้อมูลในช่วงนี้', soft }) {
  if (!rows.length) return html`<p class="muted small">${empty}</p>`;
  const max = Math.max(...rows.map(r => r.value || 0), 0.0001);
  return html`<div class="hbars">${rows.map(r => html`
    <div class="hbar" tabindex=${r.tip ? 0 : -1}
      onPointerMove=${r.tip ? e => tipFrom(e, r.label, r.tip) : null} onPointerLeave=${hideTip}
      onFocus=${r.tip ? e => tipFrom(e, r.label, r.tip) : null} onBlur=${hideTip}>
      <div class="hbar-label">${r.label}${r.sub && html`<small>${r.sub}</small>`}</div>
      <div class="hbar-track">
        <div class=${'hbar-fill' + (soft || r.soft ? ' soft' : '')} style=${{ width: `calc(${(r.value || 0) / max * 100}% - ${(r.value || 0) / max * 70}px)` }}></div>
        <span class="hbar-val">${r.text}</span>
      </div>
    </div>`)}</div>`;
}

/* ===================================================================== app */
function App() {
  const [auth, setAuth] = useState({ state: 'loading' });
  const [period, setPeriod] = useState(localStorage.getItem('report-period') || '12m');
  const [custom, setCustom] = useState(() => periodRange('12m'));
  const [type, setType] = useState('ALL');
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [users, setUsers] = useState({});

  useEffect(() => {
    (async () => {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return setAuth({ state: 'login' });
      const email = (session.user.email || '').toLowerCase();
      try {
        const allowed = must(await sb.rpc('current_can_report'));
        if (!allowed) return setAuth({ state: 'denied', email });
        const list = must(await sb.from('app_users').select('email,display_name,dept').eq('active', true));
        setUsers(Object.fromEntries(list.map(u => [u.email, u])));
        setAuth({ state: 'ok', email, me: list.find(u => u.email === email) || { email } });
      } catch (e) { setAuth({ state: 'denied', email, error: e.message }); }
    })();
  }, []);

  const [from, to] = period === 'custom' ? custom : periodRange(period);
  const load = useCallback(async () => {
    setBusy(true); setErr('');
    try {
      setRows(must(await sb.rpc('report_jobs', { p_from: from || null, p_to: to || null })));
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }, [from, to]);
  useEffect(() => { if (auth.state === 'ok') load(); }, [auth.state, load]);

  if (auth.state === 'loading') return html`<div class="gate"><div class="spinner" aria-label="กำลังโหลด"></div></div>`;
  if (auth.state === 'login') return html`<${Gate}>
    <p class="muted">เข้าสู่ระบบด้วยบัญชี Google ที่ได้รับสิทธิ์ดูรายงาน</p>
    <button class="btn primary lg" onClick=${login}>เข้าสู่ระบบด้วย Google</button></${Gate}>`;
  if (auth.state === 'denied') return html`<${Gate}>
    <p class="danger-text">บัญชี <b>${auth.email}</b> ไม่มีสิทธิ์ดูรายงานผู้บริหาร</p>
    <p class="muted small">รายงานนี้สำหรับผู้บริหาร หัวหน้าแผนก และผู้ดูแลระบบ${auth.error ? ` (${auth.error})` : ''}</p>
    <button class="btn" onClick=${logout}>เปลี่ยนบัญชี</button></${Gate}>`;

  const pickPeriod = p => { setPeriod(p); if (p !== 'custom') localStorage.setItem('report-period', p); };
  const view = rows ? (type === 'ALL' ? rows : rows.filter(r => r.doc_type === type)) : null;

  return html`<div class="viz">
    <header class="topbar">
      <a class="brand" href="#"><span class="brand-mark">75</span><span>ระบบขอราคา</span><span class="pill">รายงานผู้บริหาร</span></a>
      <nav class="topnav"></nav>
      <div class="user">
        <span class="avatar" aria-hidden="true">${(auth.me.display_name || auth.email)[0].toUpperCase()}</span>
        <span class="user-name">${auth.me.display_name || auth.email}</span>
        <button class="icon-btn" aria-label="ออกจากระบบ" title="ออกจากระบบ" onClick=${() => confirm('ออกจากระบบ?') && logout()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></svg></button>
      </div>
    </header>
    <main class="page">
      <div class="page-head">
        <div><h1>รายงานผู้บริหาร</h1>
          <p class="muted">${from ? `งานที่ขอเข้ามา ${fmtDate(from)} – ${fmtDate(to)}` : 'งานทั้งหมดในระบบ'} · นับตามวันที่เปิดงาน</p></div>
        <div class="row-gap no-print">
          <button class="btn sm" onClick=${() => view && downloadCsv(view, users)} disabled=${!view}>ดาวน์โหลด CSV</button>
          <button class="btn sm" onClick=${() => window.print()}>พิมพ์</button>
        </div>
      </div>

      <div class="filters" role="group" aria-label="ตัวกรอง">
        <div class="seg" role="group" aria-label="ช่วงเวลา">
          ${PERIODS.map(([k, l]) => html`<button class=${period === k ? 'on' : ''} aria-pressed=${period === k} onClick=${() => pickPeriod(k)}>${l}</button>`)}
          <button class=${period === 'custom' ? 'on' : ''} aria-pressed=${period === 'custom'} onClick=${() => pickPeriod('custom')}>กำหนดเอง</button>
        </div>
        ${period === 'custom' && html`<div class="dates">
          <input type="date" aria-label="ตั้งแต่วันที่" value=${custom[0]} onChange=${e => setCustom([e.target.value, custom[1]])} />
          <span class="muted">ถึง</span>
          <input type="date" aria-label="ถึงวันที่" value=${custom[1]} onChange=${e => setCustom([custom[0], e.target.value])} /></div>`}
        <div class="seg" role="group" aria-label="ประเภทงาน">
          ${[['ALL', 'ทุกประเภท'], ['SQ', 'ขาย'], ['QT', 'ช่าง · อะไหล่'], ['RP', 'ช่าง · ซ่อม']].map(([k, l]) =>
            html`<button class=${type === k ? 'on' : ''} aria-pressed=${type === k} onClick=${() => setType(k)}>${l}</button>`)}
        </div>
      </div>

      ${err && html`<div class="banner danger">${err} <button class="btn sm" onClick=${load}>ลองใหม่</button></div>`}
      ${!view ? html`<div class="spinner" aria-label="กำลังโหลด"></div>` :
        html`<div class=${busy ? 'loading-dim' : ''} style="display:flex;flex-direction:column;gap:20px">
          <${Report} rows=${view} all=${rows} type=${type} from=${from} to=${to} users=${users} /></div>`}
    </main>
    <${Tip} />
  </div>`;
}

const Gate = ({ children }) => html`<div class="gate"><div class="gate-card">
  <div class="brand-mark lg">75</div><h1>ระบบขอราคา · รายงานผู้บริหาร</h1>${children}</div></div>`;
function login() {
  return sb.auth.signInWithOAuth({ provider: 'google', options: {
    redirectTo: location.origin + location.pathname,
    queryParams: CFG.GOOGLE_HOSTED_DOMAIN ? { hd: CFG.GOOGLE_HOSTED_DOMAIN, prompt: 'select_account' } : { prompt: 'select_account' } } });
}
async function logout() { await sb.auth.signOut(); location.reload(); }

/* ================================================================== report */
function Report({ rows, type, from, to, users }) {
  const name = e => (users[e] && users[e].display_name) || e || '—';
  const s = useMemo(() => summarize(rows), [rows]);

  const monthKeys = type === 'ALL' ? ['SQ', 'QT', 'RP'] : [type];
  const months = useMemo(() => {
    const dates = rows.map(r => r.request_date).sort();
    const a = from || dates[0] || todayISO(), b = to || dates[dates.length - 1] || todayISO();
    const by = groupBy(rows, r => r.request_date.slice(0, 7));
    return monthsBetween(a, b).map(ym => {
      const g = groupBy(by[ym] || [], r => r.doc_type);
      return { ym, SQ: (g.SQ || []).length, QT: (g.QT || []).length, RP: (g.RP || []).length };
    });
  }, [rows, from, to]);
  const [asTable, setAsTable] = useState(false);
  const showQuote = type !== 'RP', showRepair = type === 'ALL' || type === 'RP';

  return html`
    <section class="tiles" aria-label="ตัวเลขสรุป">
      <${Tile} label="งานทั้งหมด" value=${int(rows.length)} sub=${type === 'ALL' ? `ขาย ${s.n.SQ} · อะไหล่ ${s.n.QT} · ซ่อม ${s.n.RP}` : TYPES[type]} />
      ${showQuote && html`
        <${Tile} label="แจ้งราคาแล้ว" value=${pct(s.priced, s.quoteLive)} sub=${`${int(s.priced)} จาก ${int(s.quoteLive)} งานขอราคา (ไม่นับยกเลิก)`} />
        <${Tile} label="ลูกค้าตอบรับ / สั่งซื้อ" value=${pct(s.won, s.priced)} sub=${`${int(s.won)} จาก ${int(s.priced)} งานที่แจ้งราคา`} />
        <${Tile} label="มูลค่าราคาขายที่เสนอ (บาท)" value=${compact(s.value)} sub=${`ตอบรับแล้ว ${compact(s.wonValue)} บาท`} />
        <${Tile} label="เวลาขอจนได้ราคา (มัธยฐาน)" value=${days1(s.stage.total.med)} sub=${s.stage.total.n ? `จาก ${s.stage.total.n} งาน · เฉลี่ย ${days1(s.stage.total.avg)}` : 'ยังไม่มีงานที่ได้ราคาในช่วงนี้'} />`}
      ${showRepair && type === 'RP' && html`
        <${Tile} label="งานซ่อมเสร็จ / ปิดแล้ว" value=${int(s.rpDone)} sub=${`จาก ${int(s.n.RP)} งานซ่อม`} />
        <${Tile} label="ถามโรงงาน" value=${int(s.rpAsked)} sub=${`ตอบแล้ว ${s.rpAnswered} · มัธยฐาน ${days1(s.stage.answer.med)}`} />`}
      <${Tile} label=${`ค้างเกิน ${STUCK_DAYS} วัน`} value=${int(s.stuck.length)} alert=${s.stuck.length > 0}
        sub=${`จากงานที่ยังรอฝั่งบริษัท ${int(s.open)} งาน`} />
    </section>

    <section class="card pad">
      <div class="card-head">
        <div><h2>จำนวนงานรายเดือน</h2><p>นับตามวันที่เปิดงาน · ชี้ที่แท่งเพื่อดูตัวเลขแยกประเภท</p></div>
        <div class="row-gap">
          ${monthKeys.length > 1 && html`<div class="legend">${monthKeys.map(k => html`<span><i style=${{ background: SERIES_COLOR[k] }}></i>${TYPES[k]}</span>`)}</div>`}
          <button class="link-btn no-print" onClick=${() => setAsTable(!asTable)}>${asTable ? 'ดูเป็นกราฟ' : 'ดูเป็นตาราง'}</button>
        </div>
      </div>
      ${asTable ? html`<div class="table-wrap bordered"><table class="t compact">
          <thead><tr><th>เดือน</th>${monthKeys.map(k => html`<th class="rnum">${TYPES[k]}</th>`)}<th class="rnum">รวม</th></tr></thead>
          <tbody>${months.map(m => html`<tr><td>${monLabel(m.ym)}</td>${monthKeys.map(k => html`<td class="rnum">${int(m[k])}</td>`)}
            <td class="rnum strong">${int(monthKeys.reduce((a, k) => a + m[k], 0))}</td></tr>`)}</tbody></table></div>`
        : html`<${MonthColumns} months=${months} keys=${monthKeys} />`}
    </section>

    <div class="grid-2">
      ${showQuote && html`<section class="card pad">
        <div class="card-head"><div><h2>ขั้นตอนงานขอราคา</h2><p>จำนวนงานที่ผ่านแต่ละขั้น (ขาย + อะไหล่ช่าง ไม่นับยกเลิก)</p></div></div>
        <${HBars} rows=${[
          ['ขอราคาเข้ามา', s.quoteLive], ['ต่างประเทศรับงานแล้ว', s.taken], ['แจ้งราคาขายแล้ว', s.priced], ['ลูกค้าตอบรับ / สั่งซื้อ', s.won]
        ].map(([l, v]) => ({ label: l, value: v, text: `${int(v)} · ${pct(v, s.quoteLive)}` }))} />
        ${s.cancelled > 0 && html`<p class="note-foot">ยกเลิก ${int(s.cancelled)} งาน (ไม่นับในขั้นตอนด้านบน)</p>`}
      </section>`}

      <section class="card pad">
        <div class="card-head"><div><h2>เวลาที่ใช้แต่ละขั้น</h2><p>มัธยฐาน (วันปฏิทิน) · ชี้เพื่อดูค่าเฉลี่ยและจำนวนงาน</p></div></div>
        <${HBars} rows=${[
          showQuote && ['รอคนรับงาน', 'เปิดงาน → ต่างประเทศรับ', s.stage.wait],
          showQuote && ['ต่างประเทศหาราคาโรงงาน', 'รวมหัวหน้าอนุมัติ', s.stage.inter],
          showQuote && ['ต้นทุนทำราคาขาย', 'รวมหัวหน้าอนุมัติ', s.stage.cost],
          showQuote && ['รวมทั้งหมด', 'เปิดงาน → แจ้งราคาขาย', s.stage.total],
          showRepair && ['ตอบคำถามงานซ่อม', 'รับงาน → ตอบช่าง', s.stage.answer]
        ].filter(x => x && x[2].n).map(([l, sub, st]) => ({ label: l, sub, value: st.med, text: days1(st.med),
          soft: l === 'รวมทั้งหมด',
          tip: [{ label: 'มัธยฐาน', value: days1(st.med) }, { label: 'เฉลี่ย', value: days1(st.avg) },
                { label: 'นานสุด', value: days1(st.max) }, { label: 'จำนวนงาน', value: int(st.n) }] }))}
          empty="ยังไม่มีงานที่ผ่านขั้นตอนครบในช่วงนี้" />
        ${s.returns > 0 && html`<p class="note-foot">หัวหน้าตีกลับให้แก้ ${int(s.returns)} ครั้ง ใน ${int(s.returnedJobs)} งาน</p>`}
      </section>
    </div>

    <div class="grid-2">
      <section class="card pad">
        <div class="card-head"><div><h2>${type === 'SQ' ? 'ตามพนักงานขาย' : type === 'ALL' ? 'ตามผู้ขอ (เซลส์ / ช่าง)' : 'ตามช่างผู้แจ้ง'}</h2>
          <p>เรียงตามจำนวนงาน</p></div></div>
        <${PeopleTable} rows=${rows} showQuote=${showQuote} />
      </section>
      <section class="card pad">
        <div class="card-head"><div><h2>ผู้รับงานแผนกต่างประเทศ</h2><p>งานที่รับในช่วงนี้</p></div></div>
        <${InterTable} rows=${rows} name=${name} />
      </section>
    </div>

    ${showQuote && html`<section class="card pad">
      <div class="card-head"><div><h2>ยี่ห้อที่ขอราคามากที่สุด</h2><p>10 อันดับแรก · นับงาน (งานหนึ่งมีได้หลายยี่ห้อ) · ชี้เพื่อดูมูลค่า</p></div></div>
      <${HBars} rows=${s.brands.slice(0, 10).map(b => ({ label: b.brand, value: b.n, text: int(b.n) + ' งาน',
        tip: [{ label: 'จำนวนงาน', value: int(b.n) }, { label: 'แจ้งราคาแล้ว', value: int(b.priced) },
              { label: 'ตอบรับ', value: int(b.won) }, { label: 'มูลค่าเสนอ (บาท)', value: compact(b.value) }] }))} />
    </section>`}

    <section class="card pad">
      <div class="card-head"><div><h2>งานค้างเกิน ${STUCK_DAYS} วัน</h2>
        <p>ยังไม่ได้ราคา หรือ งานซ่อมยังไม่เสร็จ · เรียงจากค้างนานสุด</p></div></div>
      ${s.stuck.length ? html`<div class="table-wrap bordered"><table class="t compact">
        <thead><tr><th>เลขที่</th><th>ลูกค้า</th><th>ผู้ขอ</th><th>สถานะ</th><th>ผู้รับงาน</th><th class="rnum">ค้าง</th></tr></thead>
        <tbody>${s.stuck.slice(0, 30).map(r => html`<tr>
          <td class="nowrap strong">${r.job_no}</td><td>${r.customer_name || '—'}</td><td>${r.person}</td>
          <td><span class="chip st-wait">${r.status}</span></td><td>${r.assignee_email ? name(r.assignee_email) : html`<span class="late-text">ยังไม่มีคนรับ</span>`}</td>
          <td class="rnum late-text">${int(ageDays(r.request_date))} วัน</td></tr>`)}</tbody></table></div>
        ${s.stuck.length > 30 && html`<p class="note-foot">แสดง 30 จาก ${s.stuck.length} งาน · ดาวน์โหลด CSV เพื่อดูทั้งหมด</p>`}`
        : html`<p class="muted small">ไม่มีงานค้างเกิน ${STUCK_DAYS} วัน</p>`}
    </section>`;
}

const Tile = ({ label, value, sub, alert }) => html`<div class=${'tile' + (alert ? ' alert' : '')}>
  <div class="tile-label">${label}</div><div class="tile-num">${value}</div><div class="tile-sub">${sub}</div></div>`;

function stat(list) {
  const v = list.filter(x => x !== null);
  return { n: v.length, med: median(v), avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, max: v.length ? Math.max(...v) : null };
}
function summarize(rows) {
  const q = rows.filter(isQuote), live = q.filter(r => !isCancel(r));
  const priced = live.filter(isPriced), won = live.filter(isWon);
  const rp = rows.filter(r => r.doc_type === 'RP');
  const brands = {};
  live.forEach(r => (r.brands || '').split(',').map(x => x.trim()).filter(Boolean).forEach(b => {
    const o = brands[b] = brands[b] || { brand: b, n: 0, priced: 0, won: 0, value: 0 };
    o.n++; if (isPriced(r)) o.priced++; if (isWon(r)) o.won++; o.value += Number(r.quote_value || 0);
  }));
  const open = rows.filter(isOpen);
  return {
    n: { SQ: rows.filter(r => r.doc_type === 'SQ').length, QT: rows.filter(r => r.doc_type === 'QT').length, RP: rp.length },
    quoteLive: live.length, cancelled: q.length - live.length,
    taken: live.filter(isTaken).length, priced: priced.length, won: won.length,
    value: priced.reduce((a, r) => a + Number(r.quote_value || 0), 0),
    wonValue: won.reduce((a, r) => a + Number(r.quote_value || 0), 0),
    returns: rows.reduce((a, r) => a + (r.return_count || 0), 0), returnedJobs: rows.filter(r => r.return_count > 0).length,
    rpDone: rp.filter(r => RP_DONE.includes(r.status) && !isCancel(r)).length,
    rpAsked: rp.filter(r => r.has_question).length, rpAnswered: rp.filter(r => r.answered_at).length,
    stage: {
      wait: stat(q.map(r => span(r.created_at, r.t_taken))),
      inter: stat(q.map(r => span(r.t_taken, r.t_inter_ok))),
      cost: stat(q.map(r => span(r.t_inter_ok, r.t_priced))),
      total: stat(q.map(r => span(r.created_at, r.t_priced))),
      answer: stat(rp.map(r => span(r.t_taken, r.answered_at)))
    },
    open: open.length,
    stuck: open.filter(r => ageDays(r.request_date) > STUCK_DAYS).sort((a, b) => a.request_date.localeCompare(b.request_date)),
    brands: Object.values(brands).sort((a, b) => b.n - a.n || b.value - a.value)
  };
}

function PeopleTable({ rows, showQuote }) {
  const list = Object.entries(groupBy(rows, r => r.person)).map(([p, g]) => {
    const live = g.filter(r => isQuote(r) && !isCancel(r));
    const pr = live.filter(isPriced), wn = live.filter(isWon);
    return { p, n: g.length, priced: pr.length, won: wn.length, value: pr.reduce((a, r) => a + Number(r.quote_value || 0), 0) };
  }).sort((a, b) => b.n - a.n);
  if (!list.length) return html`<p class="muted small">ยังไม่มีข้อมูลในช่วงนี้</p>`;
  return html`<div class="table-wrap bordered"><table class="t compact">
    <thead><tr><th>ชื่อ</th><th class="rnum">งาน</th>${showQuote && html`<th class="rnum">แจ้งราคา</th><th class="rnum">ตอบรับ</th><th class="rnum">มูลค่าเสนอ</th>`}</tr></thead>
    <tbody>${list.map(x => html`<tr><td>${x.p}</td><td class="rnum">${int(x.n)}</td>
      ${showQuote && html`<td class="rnum">${int(x.priced)}</td><td class="rnum">${int(x.won)} <span class="muted xsmall">${x.priced ? pct(x.won, x.priced) : ''}</span></td>
      <td class="rnum">${compact(x.value)}</td>`}</tr>`)}</tbody></table></div>`;
}

function InterTable({ rows, name }) {
  const list = Object.entries(groupBy(rows.filter(r => r.assignee_email), r => r.assignee_email)).map(([e, g]) => {
    const done = g.filter(r => r.doc_type === 'RP' ? r.answered_at : r.t_inter_ok);
    return { e, team: g[0].team, n: g.length, done: done.length,
      med: median(g.map(r => span(r.t_taken, r.doc_type === 'RP' ? r.answered_at : r.t_inter_ok)).filter(x => x !== null)),
      ret: g.reduce((a, r) => a + (r.return_count || 0), 0) };
  }).sort((a, b) => b.n - a.n);
  if (!list.length) return html`<p class="muted small">ยังไม่มีงานที่รับในช่วงนี้</p>`;
  return html`<div class="table-wrap bordered"><table class="t compact">
    <thead><tr><th>ผู้รับงาน</th><th>ทีม</th><th class="rnum">รับ</th><th class="rnum">ส่งราคา/ตอบแล้ว</th><th class="rnum">เวลา (มัธยฐาน)</th><th class="rnum">ถูกตีกลับ</th></tr></thead>
    <tbody>${list.map(x => html`<tr><td>${name(x.e)}</td><td class="muted">${x.team === 'INTERNTS' ? 'NTS' : '75'}</td>
      <td class="rnum">${int(x.n)}</td><td class="rnum">${int(x.done)}</td><td class="rnum">${days1(x.med)}</td><td class="rnum">${int(x.ret)}</td></tr>`)}</tbody>
  </table></div>`;
}

/* ===================================================================== CSV */
function downloadCsv(rows, users) {
  const cols = [['เลขที่', r => r.job_no], ['ประเภท', r => r.doc_type], ['วันที่เปิดงาน', r => r.request_date], ['สถานะ', r => r.status],
    ['ลูกค้า', r => r.customer_name], ['ผู้ขอ', r => r.person], ['ยี่ห้อ', r => r.brands], ['จำนวนรายการ', r => r.item_count],
    ['รายการที่ได้ราคา', r => r.priced_items], ['มูลค่าเสนอ (บาท)', r => r.quote_value ?? ''],
    ['ทีม', r => r.team], ['ผู้รับงาน', r => (users[r.assignee_email] || {}).display_name || r.assignee_email],
    ['รับงาน', r => r.t_taken], ['ต่างประเทศอนุมัติ', r => r.t_inter_ok], ['แจ้งราคาขาย', r => r.t_priced],
    ['ลูกค้าตอบรับ', r => r.t_won], ['ตอบงานซ่อม', r => r.answered_at], ['ถูกตีกลับ (ครั้ง)', r => r.return_count],
    ['วันจนได้ราคา', r => { const d = span(r.created_at, r.t_priced); return d === null ? '' : d.toFixed(1); }]];
  const esc = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const fmtTs = v => typeof v === 'string' && /T\d\d:/.test(v) ? new Date(v).toLocaleString('sv-SE', { timeZone: TZ }) : v;
  const csv = [cols.map(c => c[0]).join(',')].concat(rows.map(r => cols.map(c => esc(fmtTs(c[1](r)))).join(','))).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `rfq-report-${todayISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

render(html`<${App} />`, document.getElementById('app'));
