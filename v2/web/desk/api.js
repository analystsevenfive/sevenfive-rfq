/*******************************************************************************
 * ชั้นข้อมูลของหน้าแผนกต่างประเทศ / แผนกต้นทุน (schema rfq)
 ******************************************************************************/
const CFG = window.APP_CONFIG;

export const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, {
  db: { schema: CFG.SUPABASE_SCHEMA || 'rfq' },
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

function must({ data, error }) {
  if (error) throw new Error(error.message || 'เกิดข้อผิดพลาดจากฐานข้อมูล');
  return data;
}
const rpc = async (fn, args) => must(await sb.rpc(fn, args));

/* ------------------------------------------------------------------ ค่าคงที่ */
export const DEPT_LABEL = { SALES: 'แผนกขาย', INTER75: 'ต่างประเทศ 75', INTERNTS: 'ต่างประเทศ NTS',
  COST: 'แผนกต้นทุน', TECH: 'ช่าง', ADMIN: 'ผู้ดูแลระบบ' };
export const CURRENCIES = ['EUR', 'USD', 'GBP', 'JPY', 'CNY', 'CHF', 'AUD', 'SGD', 'THB'];
export const CONFIRM = ['รอยืนยัน', 'ยืนยันแล้ว', 'ขอไม่ได้'];
export const SHIP_MODES = ['ทางเรือ LCL', 'ทางเรือ FCL', 'ทางอากาศ', 'ทางรถ', 'Courier', 'รับเองที่โรงงาน'];
export const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'DAP', 'DDP'];
// สถานะที่ถือว่าปิดแล้ว (ไม่อยู่ในคิว)
export const DONE_STATUSES = ['แจ้งราคาขายแล้ว', 'ลูกค้าตอบรับ', 'สั่งซื้อแล้ว', 'ปิดงาน', 'ยกเลิก'];
export const LATE_DAYS = 3;

/* ------------------------------------------------------------------- auth */
export async function currentSession() {
  const { data: { session } } = await sb.auth.getSession();
  return session;
}
export function login() {
  return sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: location.origin + location.pathname,
      queryParams: CFG.GOOGLE_HOSTED_DOMAIN
        ? { hd: CFG.GOOGLE_HOSTED_DOMAIN, prompt: 'select_account' } : { prompt: 'select_account' }
    }
  });
}
export async function logout() { await sb.auth.signOut(); location.hash = ''; location.reload(); }
export async function loadMe(email) {
  return must(await sb.from('app_users').select('email,display_name,dept,is_admin,is_manager')
    .eq('email', email).eq('active', true).maybeSingle());
}
export async function loadUsers() {
  return must(await sb.from('app_users').select('email,display_name,dept,is_manager').eq('active', true));
}

/* ------------------------------------------------------------------ board */
export async function loadBoard() {
  const rows = must(await sb.from('v_desk_board').select('*')
    .order('request_date', { ascending: false }).order('job_no', { ascending: false }).limit(3000));
  // งานซ่อมที่ไม่มีคำถามถึงโรงงาน ช่างทำเองได้ ไม่ต้องขึ้นคิวต่างประเทศ
  return rows.filter(r => r.doc_type !== 'RP' || r.has_question || r.assignee_email);
}
export const answer = (jobNo, text) => rpc('inter_answer', { p_job_no: jobNo, p_answer: text });
export const DOC_LABEL = { SQ: 'ขาย', QT: 'ช่าง · อะไหล่', RP: 'ช่าง · ซ่อม' };

export async function loadJob(jobNo) {
  const [j, costing, lines, att] = await Promise.all([
    sb.from('jobs').select('*, job_items(*)').eq('job_no', jobNo).maybeSingle(),
    sb.from('job_costing').select('*').eq('job_no', jobNo).maybeSingle(),
    sb.from('job_item_costing').select('*').eq('job_no', jobNo),
    sb.from('job_attachments').select('id,file_name,file_url').eq('job_no', jobNo)
  ]);
  const job = must(j);
  if (!job) throw new Error('ไม่พบเอกสาร ' + jobNo);
  job.job_items.sort((a, b) => a.line_no - b.line_no);
  job.costing = must(costing);
  job.lines = must(lines);
  job.attachments = must(att);
  return job;
}
export async function loadComments(jobNo) {
  return must(await sb.from('job_comments').select('id,ts,sender,dept_label,message,file_link')
    .eq('job_no', jobNo).order('ts'));
}
export async function loadHistory(jobNo) {
  return must(await sb.from('job_status_log').select('id,ts,status,remark,updated_by')
    .eq('job_no', jobNo).order('ts', { ascending: false }));
}
export const addComment = (jobNo, message) =>
  rpc('add_job_comment', { p_job_no: jobNo, p_message: message, p_dept_label: '', p_file_link: '' });

/* ------------------------------------------------------- ต่างประเทศ / ต้นทุน */
export const take = jobNo => rpc('inter_take', { p_job_no: jobNo });
export const assign = (jobNo, email) => rpc('inter_assign', { p_job_no: jobNo, p_email: email });
export const interSave = (jobNo, p, submit) => rpc('inter_save', { p_job_no: jobNo, p, p_submit: !!submit });
export const interReview = (jobNo, approve, note) => rpc('inter_review', { p_job_no: jobNo, p_approve: approve, p_note: note || '' });
export const costSave = (jobNo, p, submit) => rpc('cost_save', { p_job_no: jobNo, p, p_submit: !!submit });
export const costReview = (jobNo, approve, note) => rpc('cost_review', { p_job_no: jobNo, p_approve: approve, p_note: note || '' });

export async function loadRates() {
  const rows = must(await sb.from('fx_rates').select('*').order('cur'));
  return { rows, map: Object.fromEntries(rows.map(r => [r.cur, Number(r.rate_thb)])) };
}
export const setRate = (cur, rate) => rpc('set_fx_rate', { p_cur: cur, p_rate: rate });

/* ------------------------------------------------------------------ กระดิ่ง */
export async function loadInbox() {
  return must(await sb.from('inbox').select('id,job_no,kind,message,created_at,read_at')
    .order('created_at', { ascending: false }).limit(40));
}
export const markRead = ids => rpc('inbox_mark_read', { p_ids: ids || null });
export const getEmailNotify = () => rpc('get_email_notify');
export const setEmailNotify = on => rpc('set_email_notify', { p_on: on });
