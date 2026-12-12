/*******************************************************************************
 * ชั้นข้อมูลของหน้าแผนกขาย — คุยกับ Supabase (schema rfq) และ Apps Script bridge
 ******************************************************************************/
const CFG = window.APP_CONFIG;
// หน้าเดียวกันใช้ได้สองแผนก: /sales/ (ขาย, งาน SQ) และ /tech/ (ช่าง, งาน QT + RP)
export const MODE = window.APP_MODE === 'tech' ? 'tech' : 'sales';
export const IS_TECH = MODE === 'tech';
export const DEPT_NAME = IS_TECH ? 'แผนกช่าง' : 'แผนกขาย';
export const ALLOWED_DEPTS = IS_TECH ? ['TECH', 'ADMIN'] : ['SALES', 'ADMIN'];

export const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, {
  db: { schema: CFG.SUPABASE_SCHEMA || 'rfq' },
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

/* ------------------------------------------------------------------ สถานะ */
export const SQ_STATUSES = ['เตรียมส่ง RFQ', 'รอราคาโรงงาน', 'รอ Freight', 'รอคำนวณราคาขาย',
  'รออนุมัติราคาขาย', 'แจ้งราคาขายแล้ว', 'ลูกค้าตอบรับ', 'สั่งซื้อแล้ว', 'ปิดงาน', 'ยกเลิก'];

// สถานะจริงมี 10 ค่า จัดกลุ่มเป็น 5 ขั้นสำหรับแดชบอร์ด/ไทม์ไลน์
export const STAGES = [
  { key: 'prep',   label: 'เตรียมส่ง RFQ', statuses: ['เตรียมส่ง RFQ', 'เปิดงาน', 'รอดำเนินการ', 'รอยืนยัน'] },
  { key: 'wait',   label: 'รอราคา',       statuses: ['รอราคาโรงงาน', 'รอ Freight', 'รอคำนวณราคาขาย', 'รออนุมัติราคาขาย',
    // สถานะที่แอปเดิมของแผนกต่างประเทศเขียนลงชีต
    'รอต่างประเทศ', 'ต่างประเทศกำลังทำราคา', 'รอหัวหน้าต่างประเทศอนุมัติ', 'รอแผนกต้นทุน'] },
  { key: 'priced', label: 'ได้ราคาแล้ว',   statuses: ['แจ้งราคาขายแล้ว'] },
  { key: 'won',    label: 'ลูกค้าตอบรับ',  statuses: ['ลูกค้าตอบรับ', 'สั่งซื้อแล้ว'] },
  { key: 'closed', label: 'ปิดงาน',       statuses: ['ปิดงาน'] }
];
// ค่าที่มีคนพิมพ์ลงชีตเดิมเองโดยตรง (ไม่ได้มาจากแอป) เช่น "Completed"
const STATUS_ALIASES = {
  completed: 'closed', complete: 'closed', done: 'closed', closed: 'closed', 'เสร็จสิ้น': 'closed', 'เสร็จแล้ว': 'closed',
  cancel: 'cancel', cancelled: 'cancel', canceled: 'cancel'
};
// งานซ่อม (RP) ใช้ชุดสถานะของแอปเดิมของช่าง จัดเป็น 5 ขั้นด้วย key เดียวกัน (สีชิปเดียวกัน)
export const RP_STATUSES = ['เปิดงาน', 'รอวิเคราะห์สาเหตุ', 'รอคำตอบโรงงาน', 'ได้รับคำตอบโรงงาน', 'รอสั่งอะไหล่',
  'รออะไหล่เข้า', 'รอซ่อม', 'ซ่อมเสร็จ', 'ปิดงาน', 'ยกเลิก'];
export const RP_STAGES = [
  { key: 'prep',   label: 'แจ้งซ่อม',     statuses: ['เปิดงาน', 'รอวิเคราะห์สาเหตุ'] },
  { key: 'wait',   label: 'รอโรงงาน',     statuses: ['รอคำตอบโรงงาน', 'รอต่างประเทศ'] },
  { key: 'priced', label: 'ได้คำตอบ',      statuses: ['ได้รับคำตอบโรงงาน', 'ตอบกลับแล้ว'] },
  { key: 'won',    label: 'อะไหล่ / ซ่อม', statuses: ['รอสั่งอะไหล่', 'รออะไหล่เข้า', 'รอซ่อม', 'ซ่อมเสร็จ'] },
  { key: 'closed', label: 'ปิดงาน',       statuses: ['ปิดงาน'] }
];
export const stagesFor = docType => docType === 'RP' ? RP_STAGES : STAGES;
export function stageOf(status, docType) {
  const raw = String(status || '').trim();
  if (raw === 'ยกเลิก') return 'cancel';
  const s = stagesFor(docType).find(x => x.statuses.includes(raw));
  if (s) return s.key;
  return STATUS_ALIASES[raw.toLowerCase()] || 'prep';
}
export const EDITABLE_STATUSES = ['เตรียมส่ง RFQ', 'เปิดงาน', 'รอดำเนินการ', 'รอวิเคราะห์สาเหตุ'];
// สถานะที่ฝ่ายขายเปลี่ยนเองได้ (ขั้นระหว่างทางเป็นของต่างประเทศ/ต้นทุน) — ตรงกับ rfq.sales_settable_statuses()
export const SALES_SETTABLE = ['ลูกค้าตอบรับ', 'สั่งซื้อแล้ว', 'ปิดงาน', 'ยกเลิก'];
// ปุ่มลัดของฝ่ายขาย: สถานะถัดไปที่ฝ่ายขายเป็นคนเปลี่ยน
export const NEXT_ACTION = {
  'แจ้งราคาขายแล้ว': { to: 'ลูกค้าตอบรับ', label: 'ลูกค้าตอบรับแล้ว' },
  'ลูกค้าตอบรับ': { to: 'สั่งซื้อแล้ว', label: 'บันทึกว่าสั่งซื้อแล้ว' },
  'สั่งซื้อแล้ว': { to: 'ปิดงาน', label: 'ปิดงาน' }
};
export const NEXT_ACTION_RP = {
  'เปิดงาน': { to: 'รอวิเคราะห์สาเหตุ', label: 'เริ่มวิเคราะห์สาเหตุ' },
  'ได้รับคำตอบโรงงาน': { to: 'รอซ่อม', label: 'พร้อมซ่อม (ไม่ต้องสั่งอะไหล่)' },
  'รออะไหล่เข้า': { to: 'รอซ่อม', label: 'อะไหล่เข้าแล้ว รอซ่อม' },
  'รอซ่อม': { to: 'ซ่อมเสร็จ', label: 'ซ่อมเสร็จแล้ว' },
  'ซ่อมเสร็จ': { to: 'ปิดงาน', label: 'ปิดงาน' }
};
export const nextActionFor = (docType, status) => (docType === 'RP' ? NEXT_ACTION_RP : NEXT_ACTION)[status];
export const settableFor = (docType, isAdmin) => docType === 'RP' ? RP_STATUSES : isAdmin ? SQ_STATUSES : SALES_SETTABLE;
export const WARRANTY = ['เครื่องหมดประกัน', 'เครื่องในประกัน', 'เครื่องในประกันซ่อม'];
export const LATE_DAYS = 7;

/* ----------------------------------------------------------------- helpers */
function must({ data, error }) {
  if (error) throw new Error(error.message || 'เกิดข้อผิดพลาดจากฐานข้อมูล');
  return data;
}
// ตัดอักขระที่มีความหมายพิเศษใน filter ของ PostgREST
const safeTerm = q => String(q || '').replace(/[,()*%\\"']/g, ' ').trim();

/* -------------------------------------------------------------------- auth */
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
        ? { hd: CFG.GOOGLE_HOSTED_DOMAIN, prompt: 'select_account' }
        : { prompt: 'select_account' }
    }
  });
}
export async function logout() { await sb.auth.signOut(); location.hash = ''; location.reload(); }

export async function loadMe(email) {
  return must(await sb.from('app_users').select('email,display_name,dept,is_admin')
    .eq('email', email).eq('active', true).maybeSingle());
}

/* ------------------------------------------------------------------- board */
export async function loadBoard() {
  return must(await sb.from('v_job_board')
    .select('job_no,doc_type,request_date,status,customer_code,customer_name,project_name,sales_person,created_by,owner_email,created_at,updated_at,updated_by,item_count,priced_count,brands' +
      (IS_TECH ? ',machine_brand,machine_model,linked_job,answered' : ''))
    .in('doc_type', IS_TECH ? ['QT', 'RP'] : ['SQ'])
    // ช่างมีเลขสองชุด (QT/RP) จึงเรียงตามวันที่เปิดงานก่อน
    .order(IS_TECH ? 'request_date' : 'job_no', { ascending: false })
    .order('job_no', { ascending: false }).limit(3000));
}
// งานที่ผูกกัน: QT ที่เปิดจากงานซ่อมนี้
export async function loadLinked(jobNo) {
  return must(await sb.from('jobs').select('job_no,status,request_date').eq('linked_job', jobNo).order('job_no'));
}

export async function loadJob(jobNo) {
  const j = must(await sb.from('jobs').select('*, job_items(*), job_attachments(*)')
    .eq('job_no', jobNo).maybeSingle());
  if (!j) throw new Error('ไม่พบเอกสาร ' + jobNo);
  j.job_items.sort((a, b) => a.line_no - b.line_no);
  return j;
}
export async function loadComments(jobNo) {
  return must(await sb.from('job_comments').select('id,ts,sender,dept_label,message,file_link')
    .eq('job_no', jobNo).order('ts'));
}
export async function loadHistory(jobNo) {
  return must(await sb.from('job_status_log').select('id,ts,status,remark,updated_by')
    .eq('job_no', jobNo).order('ts', { ascending: false }));
}

export async function setStatus(jobNo, status, remark) {
  return must(await sb.rpc(IS_TECH ? 'set_tech_status' : 'set_job_status', { p_job_no: jobNo, p_status: status, p_remark: remark || '' }));
}
export async function addComment(jobNo, message) {
  return must(await sb.rpc('add_job_comment', { p_job_no: jobNo, p_message: message, p_dept_label: DEPT_NAME, p_file_link: '' }));
}
/* ------------------------------------------------------------------ กระดิ่ง */
export async function loadInbox() {
  return must(await sb.from('inbox').select('id,job_no,kind,message,created_at,read_at')
    .order('created_at', { ascending: false }).limit(40));
}
export async function markRead(ids) {
  return must(await sb.rpc('inbox_mark_read', { p_ids: ids || null }));
}
export async function getEmailNotify() { return must(await sb.rpc('get_email_notify')); }
export async function setEmailNotify(on) { return must(await sb.rpc('set_email_notify', { p_on: on })); }

export async function peekNextNo(prefix) {
  return must(await sb.rpc('peek_next_job_no', { p_prefix: prefix || 'SQ' }));
}

/* -------------------------------------------------------- ลูกค้า / สินค้า */
export async function searchCustomers(q) {
  const t = safeTerm(q);
  if (t.length < 2) return [];
  return must(await sb.from('ref_customers').select('*')
    .or(`code.ilike."*${t}*",name.ilike."*${t}*"`).order('name').limit(8));
}
export async function searchProducts(q) {
  const t = safeTerm(q).toLowerCase();
  if (t.length < 2) return [];
  return must(await sb.from('ref_products').select('*')
    .or(`model_key.ilike."${t}*",name.ilike."*${t}*"`).order('model_key').limit(8));
}
export async function productsByModels(models) {
  const keys = [...new Set(models.map(m => String(m || '').trim().toLowerCase()).filter(Boolean))];
  if (!keys.length) return {};
  const rows = must(await sb.from('ref_products').select('*').in('model_key', keys));
  return Object.fromEntries(rows.map(r => [r.model_key, r]));
}

/* ---------------------------------------------------------- ไฟล์ (bridge) */
export const UPLOAD_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png', 'gif', 'webp'];
export const MAX_FILE = 5 * 1024 * 1024;
export const MAX_TOTAL = 15 * 1024 * 1024;

async function bridge(body) {
  const session = await currentSession();
  if (!session) throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  const res = await fetch(CFG.BRIDGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // simple request: ไม่ต้อง CORS preflight
    body: JSON.stringify(Object.assign({ token: session.access_token }, body))
  });
  const out = await res.json();
  if (!out.ok) throw new Error(out.error || 'อัปโหลดไฟล์ไม่สำเร็จ');
  return out.data;
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('อ่านไฟล์ ' + file.name + ' ไม่ได้'));
    r.readAsDataURL(file);
  });
}
async function upload(file, kind, nameOverride) {
  return bridge({ action: 'upload', kind, name: nameOverride || file.name,
    mimeType: file.type || 'application/octet-stream', data: await fileToBase64(file) });
}

/**
 * บันทึกเอกสาร: อัปโหลดไฟล์ก่อน แล้วเรียก RPC ถ้าล้มเหลวจะลบไฟล์ที่เพิ่งอัปโหลดทิ้ง
 * form = { jobNo?, ...fields, items:[{model,brand,name,qty,webPrice,stock,detail,remark,imageUrl,imageFile}], files:[File] }
 */
export async function saveJob(form, onProgress) {
  const uploaded = [];
  const step = msg => onProgress && onProgress(msg);
  try {
    const items = [];
    for (const it of form.items || []) {
      let imageUrl = it.imageUrl || '';
      if (it.imageFile) {
        step('กำลังอัปโหลดรูป ' + (it.model || it.imageFile.name));
        const ext = (it.imageFile.name.split('.').pop() || 'png').toLowerCase();
        const f = await upload(it.imageFile, 'image', `${it.model || 'item'}.${ext}`);
        uploaded.push(f.driveFileId);
        imageUrl = f.fileUrl;
      }
      items.push({ partNo: it.model, brand: it.brand, partName: it.name, qty: it.qty,
        oldPrice: it.webPrice, stock: it.stock, detail: it.detail, remark: it.remark, imageUrl });
    }
    const attachments = [];
    for (const file of form.files || []) {
      step('กำลังอัปโหลด ' + file.name);
      const f = await upload(file, 'approval');
      uploaded.push(f.driveFileId);
      attachments.push(f);
    }
    step('กำลังบันทึก');
    const p = {
      type: form.type || 'SQ', jobNo: form.jobNo || '', date: form.date, quoteFrom: form.quoteFrom, createdBy: form.createdBy,
      salesPerson: form.salesPerson, customerCode: form.customerCode, customer: form.customer,
      projectName: form.projectName, businessType: form.businessType, shippingAddress: form.shippingAddress,
      paymentMethod: form.paymentMethod, shippingMethod: form.shippingMethod, deliveryDate: form.deliveryDate,
      sales2024: form.sales2024, sales2025: form.sales2025, sales2026: form.sales2026,
      additionalNote: form.note, items, attachments
    };
    if (IS_TECH) Object.assign(p, {
      machineBrand: form.machineBrand, machineModel: form.machineModel, serialNo: form.serialNo,
      warranty: form.warranty, purchaseDate: form.purchaseDate, invoiceNo: form.invoiceNo,
      errorCode: form.errorCode, symptom: form.symptom, cause: form.cause, techReason: form.techReason,
      bkrmNo: form.bkrmNo, province: form.province, factoryQuestion: form.factoryQuestion,
      linkedJob: form.linkedJob || ''
    });
    const fn = IS_TECH ? (form.jobNo ? 'update_tech_job' : 'create_tech_job')
                       : (form.jobNo ? 'update_sales_job' : 'create_sales_job');
    const { data, error } = await sb.rpc(fn, { p });
    if (error) throw new Error(error.message);
    return data;
  } catch (err) {
    if (uploaded.length) bridge({ action: 'trash', fileIds: uploaded }).catch(() => {});
    throw err;
  }
}
