/*******************************************************************************
 * INTER-COORDINATION SYSTEM v2 — APPS SCRIPT BRIDGE (เฟส 1: แผนกขาย)
 *
 * เป็นโปรเจกต์ Apps Script "แยกใหม่" (standalone) ไม่ใช่โปรเจกต์เดิม
 * หน้าที่:
 *   1) doPost      : รับไฟล์แนบ/รูปสินค้าจากเว็บใหม่ → เก็บใน Google Drive
 *   2) pushTick    : (ทุก 1 นาที) ส่งอีเมลแจ้งเตือน + เขียนงานจาก Supabase ลงชีตเดิม
 *   3) pullTick    : (ทุก 5 นาที) ดึงสถานะ/ราคา/คอมเมนต์ที่แผนกต่างประเทศแก้ในชีตเดิม → Supabase
 *   4) refSync     : (ทุก 1 ชม.) sync ข้อมูลลูกค้า/สินค้าจากชีตเดิม → Supabase
 *
 * ตั้งค่าใน Project Settings > Script Properties:
 *   SUPABASE_URL          https://xxxx.supabase.co
 *   SUPABASE_SECRET_KEY   sb_secret_... (หรือ service_role key แบบเก่า) — ห้ามใส่ในหน้าเว็บ
 *   SALES_DB_ID           ID ไฟล์ฐานข้อมูลแผนกขายเดิม (1CEcSkuNa2rKGAo5hc1WVzIDPmwuTBMC5aKU2ZItDcn0)
 *   CUSTOMER_FILE_ID      ค่าเดียวกับใน รหัส.gs เดิม
 *   SALES_FILE_ID         ค่าเดียวกับใน รหัส.gs เดิม
 *   PRODUCT_FILE_ID       ค่าเดียวกับใน รหัส.gs เดิม
 *   ATTACHMENT_FOLDER_ID  ค่าเดียวกับใน รหัส.gs เดิม
 *   APPROVAL_EMAIL        analyst.sevenfive@gmail.com
 *   APP_URL               URL เว็บใหม่ (ใส่ในอีเมลแจ้งเตือน) เช่น https://sevenfive-rfq.pages.dev
 *   TECH_DB_ID            ID ชีตเดิมของแผนกช่าง (MASTER_JOB) — ไม่ตั้ง = ไม่ sync งานช่าง
 *   TECH_SYNC             'on' = เปิด sync งานช่าง (ตรวจหัวคอลัมน์ด้วย checkTechSheet ก่อน)
 *   EMAIL_DIGEST          'on' = ส่งอีเมลสรุปการแจ้งเตือนจากกระดิ่ง (ทดสอบด้วย testInboxDigest)
 *   EMAIL_EVERY_MIN       ส่งอีเมลสรุปทุกกี่นาที (ค่าเริ่มต้น 10)
 *******************************************************************************/

const TZ = 'Asia/Bangkok';
const SHEETS = Object.freeze({
  MASTER: 'sales_Master_Job',
  DETAIL: 'sales_Price_Request_Detail',
  STATUS: 'sales_Job_Status_Log',
  COMMENTS: 'sales_Job_Comments',
  ATTACH: 'sales_Approval_Attachments'
});
const MASTER_COLS = 22;
const DETAIL_COLS = 17;
const ATTACH_COLS = 10;
const SQ_RE = /^SQ-\d{4}-\d{4}$/;
// ชีตเดิมของแผนกช่าง (คอลัมน์ตาม technician/code.js: createQuoteJob / createServiceJob)
const TECH = Object.freeze({
  MASTER: 'MASTER_JOB', DETAIL: 'PRICE_REQUEST_DETAIL', SERVICE: 'SERVICE_DETAIL', STATUS: 'JOB_STATUS_LOG'
});
const TECH_MASTER_COLS = 40;   // A–AN (AK คำตอบโรงงาน, AL Created At, AM Updated At, AN Updated By)
const TECH_DETAIL_COLS = 15;   // A–O
const TECH_SERVICE_COLS = 20;  // A–T
const TECH_RE = /^(QT|RP)-\d{4}-\d{4}$/;
const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png', 'gif', 'webp'];

/*******************************************************************************
 * SETUP — รันครั้งเดียวหลังตั้ง Script Properties
 *******************************************************************************/

/**
 * ใส่ Script Properties ที่ไม่ใช่ความลับ (ค่าจากระบบเดิม) ให้ในครั้งเดียว
 * ไม่ทับค่าที่ตั้งไว้แล้ว — SUPABASE_SECRET_KEY ต้องใส่เองในหน้า Project Settings เท่านั้น
 */
function setupDefaultProperties() {
  const defaults = {
    SUPABASE_URL: 'https://nznzayuznqcfvvwydthk.supabase.co',
    SALES_DB_ID: '1CEcSkuNa2rKGAo5hc1WVzIDPmwuTBMC5aKU2ZItDcn0',
    CUSTOMER_FILE_ID: '1tdyPm-xPqWsELgnWk-O7FGcGTgEtoxQNodHRrEkbG-w',  // EMCust
    SALES_FILE_ID: '1cL50nCszmQkYrhRIdDQw9O7a4oIMTeYupLQRXOjrxEc',     // BaseAll
    PRODUCT_FILE_ID: '1Z48qT3LXYozhlh_ZBHzn9e4x1kfX_bOLHQtaksj-ZXU',   // Main Product
    APPROVAL_EMAIL: 'analyst.sevenfive@gmail.com',
    APP_URL: 'https://snowy-unit-5e0d.mktteamsevenfive.workers.dev',
    TECH_DB_ID: '1QG4ehTH9pj4v1bYNJTI9AKW8aOOCm56y2jFNcqshKZM'   // ชีตแผนกช่าง (SPREADSHEET_ID ใน technician/code.js)
  };
  const props = PropertiesService.getScriptProperties();
  Object.keys(defaults).forEach(function (k) {
    if (!props.getProperty(k)) { props.setProperty(k, defaults[k]); Logger.log('ตั้ง ' + k); }
    else Logger.log('มีอยู่แล้ว ' + k);
  });
  ['SUPABASE_SECRET_KEY', 'ATTACHMENT_FOLDER_ID'].forEach(function (k) {
    if (!props.getProperty(k)) Logger.log('⚠ ยังขาด ' + k + ' — ใส่เองใน Project Settings > Script Properties');
  });
}

function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('pushTick').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('pullTick').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('refSync').timeBased().everyHours(1).create();
  return 'ตั้ง trigger เรียบร้อย: pushTick(1 นาที), pullTick(5 นาที), refSync(1 ชม.)';
}

/** ทดสอบการเชื่อมต่อ Supabase และสิทธิ์เปิดไฟล์ทั้งหมด */
function checkConfig() {
  const out = [];
  ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SALES_DB_ID', 'CUSTOMER_FILE_ID', 'SALES_FILE_ID',
    'PRODUCT_FILE_ID', 'ATTACHMENT_FOLDER_ID', 'APPROVAL_EMAIL', 'APP_URL'].forEach(function (k) {
    out.push(k + ': ' + (prop_(k, true) ? 'OK' : 'ยังไม่ได้ตั้งค่า'));
  });
  out.push('Supabase: ' + (sbGet_('app_users?select=email&limit=1') ? 'เชื่อมต่อได้' : '?'));
  out.push('Sales DB: ' + SpreadsheetApp.openById(prop_('SALES_DB_ID')).getName());
  out.push('Drive folder: ' + DriveApp.getFolderById(prop_('ATTACHMENT_FOLDER_ID')).getName());
  console.log(out.join('\n'));
  return out.join('\n');
}

/**
 * นำเข้าข้อมูลทั้งหมดจากชีตเดิมครั้งแรก (รันซ้ำได้ ไม่สร้างข้อมูลซ้ำ)
 * ถ้าข้อมูลเยอะจนเกิน 6 นาที ให้กดรันซ้ำจนขึ้นว่าเสร็จ
 */
function initialImport() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('LAST_STATUS_ROW', '1');
  props.setProperty('LAST_COMMENT_ROW', '1');
  refSync();
  pullTick();
  return 'นำเข้าเสร็จ ตรวจจำนวนงานได้ที่ Supabase > Table Editor > jobs';
}

/*******************************************************************************
 * 1) UPLOAD ENDPOINT
 * Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone"
 * (ปลอดภัยเพราะทุกคำขอต้องแนบ access token ของ Supabase ที่ล็อกอินแล้ว
 *  และอีเมลต้องอยู่ในตาราง app_users)
 *******************************************************************************/
function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const user = authUser_(req.token);
    let result;
    if (req.action === 'upload') result = handleUpload_(req, user);
    else if (req.action === 'trash') result = handleTrash_(req, user);
    else if (req.action === 'ping') result = { email: user.email, dept: user.dept };
    else throw new Error('ไม่รู้จักคำสั่ง ' + req.action);
    return json_({ ok: true, data: result });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doGet() {
  return json_({ ok: true, service: 'sevenfive-rfq-bridge' });
}

function authUser_(token) {
  if (!token) throw new Error('กรุณาเข้าสู่ระบบใหม่');
  const cache = CacheService.getScriptCache();
  const key = 'tok_' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const res = UrlFetchApp.fetch(prop_('SUPABASE_URL') + '/auth/v1/user', {
    headers: { apikey: prop_('SUPABASE_SECRET_KEY'), Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  const email = String(JSON.parse(res.getContentText()).email || '').toLowerCase();
  const rows = sbGet_('app_users?select=email,dept&active=is.true&email=eq.' + encodeURIComponent(email));
  if (!rows.length) throw new Error('บัญชี ' + email + ' ไม่มีสิทธิ์ใช้งาน');
  const user = { email: email, dept: rows[0].dept };
  cache.put(key, JSON.stringify(user), 300);
  return user;
}

function handleUpload_(req, user) {
  if (['SALES', 'TECH', 'ADMIN'].indexOf(user.dept) === -1) throw new Error('ไม่มีสิทธิ์อัปโหลดไฟล์');
  const name = String(req.name || '').replace(/[\u0000-\u001F\u007F]/g, '').replace(/^.*[\\\/]/, '').trim();
  const ext = name.indexOf('.') > -1 ? name.split('.').pop().toLowerCase() : '';
  if (!name || !req.data) throw new Error('ข้อมูลไฟล์ไม่สมบูรณ์');
  if (UPLOAD_EXT.indexOf(ext) === -1) throw new Error('ไม่รองรับไฟล์ ' + name + ' กรุณาใช้ PDF, Word, Excel หรือรูปภาพ');
  const bytes = Utilities.base64Decode(req.data);
  if (bytes.length > UPLOAD_MAX_BYTES) throw new Error('ไฟล์ ' + name + ' มีขนาดเกิน 5 MB');

  const prefix = (user.dept === 'TECH' ? 'TECH_' : '') + (req.kind === 'image' ? 'SQ_ITEM_' : 'SQ_APPROVAL_') +
    Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '_';
  const blob = Utilities.newBlob(bytes, req.mimeType || 'application/octet-stream', prefix + name);
  const file = DriveApp.getFolderById(prop_('ATTACHMENT_FOLDER_ID')).createFile(blob);
  file.setDescription('uploaded_by:' + user.email);
  return { driveFileId: file.getId(), fileUrl: file.getUrl(), name: name,
    mimeType: blob.getContentType(), size: bytes.length };
}

/** ลบไฟล์ที่อัปโหลดแล้วแต่บันทึกงานไม่สำเร็จ (เฉพาะไฟล์ที่ผู้ใช้คนนั้นอัปโหลดเอง) */
function handleTrash_(req, user) {
  (req.fileIds || []).forEach(function (id) {
    try {
      const f = DriveApp.getFileById(id);
      if (f.getDescription() === 'uploaded_by:' + user.email) f.setTrashed(true);
    } catch (err) { console.log('trash', id, err); }
  });
  return true;
}

/*******************************************************************************
 * 2) PUSH: Supabase → อีเมล + ชีตเดิม
 *******************************************************************************/
function pushTick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    sendPendingNotifications_();
    try { sendInboxDigests_(); } catch (err) { console.log('digest', err); }
    pushDirtyJobsToSheet_();
    if (techOn_()) pushDirtyTechJobs_();
  } finally {
    lock.releaseLock();
  }
}

function sendPendingNotifications_() {
  const pending = sbGet_('notifications?select=*&sent_at=is.null&attempts=lt.5&order=created_at&limit=20');
  pending.forEach(function (n) {
    try {
      const job = sbGet_('jobs?select=*,job_items(count)&job_no=eq.' + enc_(n.job_no))[0];
      const atts = n.attachment_ids.length
        ? sbGet_('job_attachments?select=*&id=in.(' + n.attachment_ids.join(',') + ')') : [];
      const isUpdate = n.kind === 'update';
      const itemCount = job.job_items && job.job_items[0] ? job.job_items[0].count : 0;
      const body = [
        isUpdate ? 'มีการแก้ไขงานขอราคาจากแผนกขาย' : 'มีงานขอราคาใหม่จากแผนกขาย', '',
        'Job No: ' + job.job_no,
        'ขอราคาจาก: ' + (job.quote_from || '-'),
        'ลูกค้า: ' + (job.customer_name || '-'),
        'พนักงานขาย: ' + (job.sales_person || '-'),
        'จำนวนรายการ: ' + itemCount,
        'จำนวนเอกสารอนุมัติที่แนบ: ' + atts.length, '',
        'ผู้จัดทำ: ' + (job.created_by || '-'),
        'เปิดดูในระบบ: ' + (prop_('APP_URL', true) || '-')
      ].join('\n');
      const msg = {
        to: prop_('APPROVAL_EMAIL'),
        subject: (isUpdate ? '[Sales Quotation Request - Updated] ' : '[Sales Quotation Request] ') +
          job.job_no + ' - ' + (job.customer_name || 'ไม่ระบุลูกค้า'),
        body: body,
        name: 'Inter-Coordination System'
      };
      if (atts.length) {
        msg.attachments = atts.map(function (a) {
          return DriveApp.getFileById(a.drive_file_id).getBlob().setName(a.file_name);
        });
      }
      MailApp.sendEmail(msg);
      const now = new Date().toISOString();
      sbPatch_('notifications?id=eq.' + n.id, { sent_at: now, attempts: n.attempts + 1 });
      if (atts.length) {
        sbPatch_('job_attachments?id=in.(' + n.attachment_ids.join(',') + ')',
          { email_sent_at: now, email_recipient: prop_('APPROVAL_EMAIL') });
      }
    } catch (err) {
      console.log('notify', n.job_no, err);
      sbPatch_('notifications?id=eq.' + n.id, { attempts: n.attempts + 1, last_error: String(err).slice(0, 500) });
    }
  });
}

/*******************************************************************************
 * 2.5) อีเมลสรุปการแจ้งเตือน (จากกระดิ่งในเว็บ)
 *   EMAIL_DIGEST = on เพื่อเปิด · ส่งทุก EMAIL_EVERY_MIN นาที (ค่าเริ่มต้น 10)
 *   ส่งเฉพาะรายการที่ยังไม่ได้อ่านบนเว็บ และเกิดมาแล้วเกิน 3 นาที (ให้โอกาสเห็นบนเว็บก่อน)
 *   คนละหนึ่งฉบับต่อรอบ · ผู้ใช้ปิดรับเองได้จากกระดิ่ง (app_users.email_notify)
 *******************************************************************************/
const DIGEST_DELAY_MIN = 3;
const DIGEST_MIN_QUOTA = 10;   // เหลือโควตาส่งอีเมลของวันน้อยกว่านี้ = หยุด เก็บไว้ให้อีเมลงานใหม่ของแผนกขาย

function digestOn_() { return String(prop_('EMAIL_DIGEST', true) || '').toLowerCase() === 'on'; }

function sendInboxDigests_(force) {
  if (!digestOn_()) return 0;
  const props = PropertiesService.getScriptProperties();
  const every = Math.max(1, Number(prop_('EMAIL_EVERY_MIN', true)) || 10);
  const last = Number(props.getProperty('LAST_DIGEST_AT') || 0);
  if (!force && Date.now() - last < every * 60000) return 0;
  props.setProperty('LAST_DIGEST_AT', String(Date.now()));

  const cutoff = new Date(Date.now() - DIGEST_DELAY_MIN * 60000).toISOString();
  const items = sbGet_('inbox?select=id,recipient_email,job_no,kind,message,created_at' +
    '&emailed_at=is.null&read_at=is.null&created_at=lt.' + enc_(cutoff) + '&order=created_at&limit=500');
  if (!items.length) return 0;

  const byUser = {};
  items.forEach(function (i) { (byUser[i.recipient_email] = byUser[i.recipient_email] || []).push(i); });
  const emails = Object.keys(byUser);
  const users = {};
  sbGet_('app_users?select=email,display_name,dept,active,email_notify&email=in.(' +
    emails.map(function (e) { return enc_('"' + e.replace(/"/g, '') + '"'); }).join(',') + ')')
    .forEach(function (u) { users[u.email] = u; });

  let sent = 0;
  emails.forEach(function (email) {
    const list = byUser[email], u = users[email];
    const ids = list.map(function (i) { return i.id; });
    // ปิดรับ / ไม่ใช้งานแล้ว / ไม่พบผู้ใช้ → ถือว่าจัดการแล้ว ไม่ต้องวนมาดูอีก
    if (!u || !u.active || !u.email_notify) {
      sbPatch_('inbox?id=in.(' + ids.join(',') + ')', { emailed_at: new Date().toISOString() });
      return;
    }
    if (MailApp.getRemainingDailyQuota() < DIGEST_MIN_QUOTA) {
      console.log('digest: โควตาอีเมลวันนี้ใกล้หมด เลื่อนไปรอบหน้า');
      return;
    }
    try {
      const msg = digestMessage_(u, list);
      MailApp.sendEmail({ to: email, subject: msg.subject, body: msg.text, htmlBody: msg.html,
        name: 'ระบบขอราคา Seven Five' });
      sbPatch_('inbox?id=in.(' + ids.join(',') + ')', { emailed_at: new Date().toISOString() });
      sent++;
    } catch (err) {
      console.log('digest', email, err);
    }
  });
  return sent;
}

// ลิงก์เปิดงานตามแผนกของผู้รับ
function jobLink_(dept, jobNo) {
  const base = String(prop_('APP_URL', true) || '').replace(/\/+$/, '');
  if (!base) return '';
  const page = dept === 'SALES' ? '/sales/' : dept === 'TECH' ? '/tech/' : '/desk/';
  return base + page + (jobNo ? '#/job/' + encodeURIComponent(jobNo) : '');
}

function digestMessage_(u, list) {
  const esc = function (s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };
  const when = function (iso) { return Utilities.formatDate(new Date(iso), TZ, 'd/M HH:mm'); };
  const jobs = {};
  list.forEach(function (i) { if (i.job_no) jobs[i.job_no] = true; });
  const jobNos = Object.keys(jobs);
  const subject = '[ระบบขอราคา] แจ้งเตือน ' + list.length + ' รายการ' +
    (jobNos.length ? ' · ' + jobNos.slice(0, 3).join(', ') + (jobNos.length > 3 ? ' …' : '') : '');
  const home = jobLink_(u.dept, '');
  const text = ['เรียน ' + (u.display_name || u.email), '', 'มีการแจ้งเตือนที่ยังไม่ได้อ่าน ' + list.length + ' รายการ:', '']
    .concat(list.map(function (i) {
      return '• ' + when(i.created_at) + '  ' + (i.job_no ? i.job_no + ' — ' : '') + i.message +
        (i.job_no && home ? '\n  ' + jobLink_(u.dept, i.job_no) : '');
    }))
    .concat(['', home ? 'เปิดระบบ: ' + home : '', 'ปิดการรับอีเมลได้ที่กระดิ่งแจ้งเตือนในเว็บ']).join('\n');
  const rows = list.map(function (i) {
    const link = i.job_no ? jobLink_(u.dept, i.job_no) : '';
    const job = i.job_no ? (link ? '<a href="' + esc(link) + '" style="color:#1d4ed8;font-weight:600">' + esc(i.job_no) + '</a>' : '<b>' + esc(i.job_no) + '</b>') : '';
    return '<tr><td style="padding:8px 10px;border-bottom:1px solid #eee;color:#666;white-space:nowrap;vertical-align:top">' + esc(when(i.created_at)) +
      '</td><td style="padding:8px 10px;border-bottom:1px solid #eee;white-space:nowrap;vertical-align:top">' + job +
      '</td><td style="padding:8px 10px;border-bottom:1px solid #eee">' + esc(i.message) + '</td></tr>';
  }).join('');
  const html = '<div style="font-family:Tahoma,sans-serif;font-size:14px;color:#222;max-width:640px">' +
    '<p>เรียน ' + esc(u.display_name || u.email) + '</p>' +
    '<p>มีการแจ้งเตือนที่ยังไม่ได้อ่าน <b>' + list.length + '</b> รายการ</p>' +
    '<table style="border-collapse:collapse;width:100%">' + rows + '</table>' +
    (home ? '<p style="margin-top:18px"><a href="' + esc(home) + '" style="background:#1d4ed8;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none">เปิดระบบ</a></p>' : '') +
    '<p style="color:#888;font-size:12px;margin-top:18px">อีเมลนี้ส่งอัตโนมัติ · ปิดการรับอีเมลได้ที่กระดิ่งแจ้งเตือนในเว็บ</p></div>';
  return { subject: subject, text: text, html: html };
}

/** รันเองเพื่อทดสอบ: ส่งอีเมลสรุปทันที (ไม่รอรอบ) และบอกจำนวนที่ส่ง */
function testInboxDigest() {
  if (!digestOn_()) return log_('ยังไม่ได้ตั้ง EMAIL_DIGEST = on ใน Script Properties');
  const n = sendInboxDigests_(true);
  return log_('ส่งอีเมลสรุป ' + n + ' ฉบับ · โควตาอีเมลที่เหลือวันนี้ ' + MailApp.getRemainingDailyQuota() +
    (n ? '' : '\n(ไม่มีรายการค้าง: ต้องเป็นแจ้งเตือนที่ยังไม่อ่าน และเกิดมาแล้วเกิน ' + DIGEST_DELAY_MIN + ' นาที)'));
}
function log_(s) { console.log(s); return s; }

function pushDirtyJobsToSheet_() {
  const jobs = sbGet_('jobs?select=*&sheet_dirty=eq.true&doc_type=eq.SQ&order=created_at&limit=30');
  if (!jobs.length) return;
  const ss = SpreadsheetApp.openById(prop_('SALES_DB_ID'));
  const master = ss.getSheetByName(SHEETS.MASTER);
  const detail = ss.getSheetByName(SHEETS.DETAIL);

  jobs.forEach(function (job) {
    try {
      const jn = enc_(job.job_no);
      // --- master: ถ้าในชีตมีการเปลี่ยนสถานะที่ใหม่กว่า ให้คงสถานะในชีตไว้
      let row = findRow_(master, job.job_no);
      const dbUpdated = new Date(job.updated_at);
      let status = job.status, updAt = dbUpdated, updBy = job.updated_by || '';
      if (row > 0 && !job.sheet_synced_at) {
        // งานนี้ยังไม่เคยเขียนลงชีต แต่ในชีตมีเลขนี้แล้ว = แอปเดิมออกเลขชนกับระบบใหม่
        // ห้ามเขียนทับ ให้ผู้ดูแลตรวจสอบ (ดู Executions log)
        throw new Error('เลขเอกสารชนกับงานในชีตเดิม: ' + job.job_no + ' — ไม่ได้เขียนทับ กรุณาตรวจสอบ');
      }
      if (row > 0) {
        const old = master.getRange(row, 1, 1, MASTER_COLS).getValues()[0];
        if (old[20] instanceof Date && old[20].getTime() > dbUpdated.getTime() + 1000) {
          status = old[3]; updAt = old[20]; updBy = old[21];
        }
      }
      const masterRow = [
        job.job_no, 'SQ', toDate_(job.request_date), status, job.quote_from || '', job.created_by || '',
        job.sales_person || '', job.customer_code || '', job.customer_name || '', job.project_name || '',
        job.business_type || '', job.shipping_address || '', job.payment_method || '',
        job.shipping_method || '', toDate_(job.delivery_date) || '', numOrBlank_(job.sales_2024),
        numOrBlank_(job.sales_2025), numOrBlank_(job.sales_2026), job.request_note || '',
        new Date(job.created_at), updAt, updBy
      ];
      if (row > 0) master.getRange(row, 1, 1, MASTER_COLS).setValues([masterRow]);
      else appendRows_(master, [masterRow]);

      // --- detail (เฉพาะเมื่อรายการสินค้าเปลี่ยน)
      let pricingHash = job.sheet_pricing_hash;
      if (job.items_dirty) {
        const items = sbGet_('job_items?select=*&order=line_no&job_no=eq.' + jn);
        deleteRowsByJob_(detail, job.job_no);
        const now = new Date();
        const rows = items.map(function (it) {
          return [job.job_no, it.line_no, it.model || '', it.brand || '', it.product_name || '',
            Number(it.qty) || 0, Number(it.web_price) || 0, Number(it.stock_snapshot) || 0,
            it.reference_detail || '', it.item_remark || '', it.image_url || '',
            numOrBlank_(it.selling_price), it.lead_time || '', it.pricing_remark || '',
            toDate_(it.price_date) || '', new Date(it.created_at), now];
        });
        appendRows_(detail, rows);
        pricingHash = pricingHash_(rows);
      }

      // --- status log / comments / attachments ที่ยังไม่ได้เขียนลงชีต
      const logs = sbGet_('job_status_log?select=*&synced_to_sheet=eq.false&order=ts&job_no=eq.' + jn);
      appendRows_(ss.getSheetByName(SHEETS.STATUS), logs.map(function (l) {
        return [l.job_no, new Date(l.ts), l.status, l.remark, l.updated_by];
      }));
      const comments = sbGet_('job_comments?select=*&synced_to_sheet=eq.false&order=ts&job_no=eq.' + jn);
      appendRows_(ss.getSheetByName(SHEETS.COMMENTS), comments.map(function (c) {
        return [c.job_no, new Date(c.ts), c.sender, c.dept_label, c.message, c.file_link];
      }));
      const atts = sbGet_('job_attachments?select=*&synced_to_sheet=eq.false&job_no=eq.' + jn);
      appendRows_(ss.getSheetByName(SHEETS.ATTACH), atts.map(function (a) {
        return [a.job_no, a.file_name, a.mime_type, a.size_bytes, a.drive_file_id, a.file_url,
          new Date(a.uploaded_at), a.uploaded_by, a.email_sent_at ? new Date(a.email_sent_at) : '',
          a.email_recipient || prop_('APPROVAL_EMAIL')];
      }));
      SpreadsheetApp.flush();

      if (logs.length) sbPatch_('job_status_log?id=in.(' + ids_(logs) + ')', { synced_to_sheet: true });
      if (comments.length) sbPatch_('job_comments?id=in.(' + ids_(comments) + ')', { synced_to_sheet: true });
      if (atts.length) sbPatch_('job_attachments?id=in.(' + ids_(atts) + ')', { synced_to_sheet: true });
      // ล้าง flag เฉพาะเมื่อไม่มีการแก้ไขใหม่ระหว่างที่กำลังเขียน (dirty_at ยังเท่าเดิม)
      // ถ้ามีการแก้ใหม่ flag จะค้างไว้ แล้วรอบถัดไปจะเขียนซ้ำเอง
      sbPatch_('jobs?job_no=eq.' + jn + '&dirty_at=eq.' + enc_(job.dirty_at), {
        sheet_dirty: false, items_dirty: false, sheet_synced_at: new Date().toISOString(),
        sheet_pricing_hash: pricingHash
      });
    } catch (err) {
      console.log('push', job.job_no, err);
    }
  });
}

/*******************************************************************************
 * 3) PULL: ชีตเดิม → Supabase (สิ่งที่แผนกต่างประเทศ/แอปเดิมแก้)
 *******************************************************************************/
function pullTick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const ss = SpreadsheetApp.openById(prop_('SALES_DB_ID'));
    const masterVals = bodyValues_(ss.getSheetByName(SHEETS.MASTER), MASTER_COLS);
    const detailVals = bodyValues_(ss.getSheetByName(SHEETS.DETAIL), DETAIL_COLS);

    // งานใน DB (เฉพาะคอลัมน์ที่ต้องใช้)
    const dbJobs = {};
    sbGetAll_('jobs?select=job_no,status,updated_at,sheet_dirty,items_dirty,sheet_pricing_hash&doc_type=eq.SQ')
      .forEach(function (j) { dbJobs[j.job_no] = j; });

    // จัดกลุ่มรายการสินค้าในชีตตาม job
    const detailByJob = {};
    detailVals.forEach(function (r) {
      const jn = normJob_(r[0]);
      if (!SQ_RE.test(jn)) return;
      (detailByJob[jn] = detailByJob[jn] || []).push(r);
    });

    // (ก) งานที่มีในชีตแต่ไม่มีใน DB → นำเข้า
    const missing = masterVals.filter(function (r) {
      const jn = normJob_(r[0]);
      return SQ_RE.test(jn) && !dbJobs[jn];
    });
    if (missing.length) importJobs_(ss, missing, detailByJob);

    // (ข) สถานะที่ถูกเปลี่ยนในชีตและใหม่กว่าใน DB
    const statusChanges = [];
    masterVals.forEach(function (r) {
      const jn = normJob_(r[0]);
      const db = dbJobs[jn];
      if (!db || !(r[20] instanceof Date)) return;
      if (String(r[3] || '') !== db.status && r[20].getTime() > new Date(db.updated_at).getTime() + 1000) {
        statusChanges.push({ jobNo: jn, status: String(r[3]), updatedAt: r[20].toISOString(), updatedBy: String(r[21] || '') });
      }
    });
    chunk_(statusChanges, 200).forEach(function (c) { sbRpc_('bridge_apply_status', { p: c }); });

    // (ค) ราคา/lead time ที่ต่างประเทศกรอกในชีต (ตรวจด้วย hash)
    const pricing = [];
    Object.keys(detailByJob).forEach(function (jn) {
      const db = dbJobs[jn];
      if (!db || db.items_dirty) return;
      const rows = detailByJob[jn];
      const h = pricingHash_(rows);
      if (h === db.sheet_pricing_hash) return;
      pricing.push({
        jobNo: jn, hash: h,
        items: rows.map(function (r) {
          return { lineNo: Number(r[1]), sellingPrice: numOrBlank_(r[11]), leadTime: str_(r[12]),
            pricingRemark: str_(r[13]), priceDate: dateStr_(r[14]) };
        })
      });
    });
    chunk_(pricing, 100).forEach(function (c) { sbRpc_('bridge_apply_pricing', { p: c }); });

    // (ง) แถว status log / comment ใหม่ (อ่านต่อจากแถวล่าสุดที่เคยอ่าน)
    pullEvents_(ss);

    // (จ) ชีตแผนกช่าง
    if (techOn_()) pullTech_();
  } finally {
    lock.releaseLock();
  }
}

function importJobs_(ss, masterRows, detailByJob) {
  const attByJob = {};
  bodyValues_(ss.getSheetByName(SHEETS.ATTACH), ATTACH_COLS).forEach(function (r) {
    const jn = normJob_(r[0]);
    (attByJob[jn] = attByJob[jn] || []).push({
      name: str_(r[1]), mimeType: str_(r[2]), size: Number(r[3]) || 0, driveFileId: str_(r[4]),
      fileUrl: str_(r[5]), uploadedAt: iso_(r[6]), uploadedBy: str_(r[7]),
      emailSentAt: iso_(r[8]), emailRecipient: str_(r[9])
    });
  });

  const payload = masterRows.map(function (r) {
    const jn = normJob_(r[0]);
    const detail = (detailByJob[jn] || []).slice().sort(function (a, b) { return Number(a[1]) - Number(b[1]); });
    return {
      job: {
        jobNo: jn, date: dateStr_(r[2]), status: str_(r[3]), quoteFrom: str_(r[4]), createdBy: str_(r[5]),
        salesPerson: str_(r[6]), customerCode: str_(r[7]), customer: str_(r[8]), projectName: str_(r[9]),
        businessType: str_(r[10]), shippingAddress: str_(r[11]), paymentMethod: str_(r[12]),
        shippingMethod: str_(r[13]), deliveryDate: dateStr_(r[14]), sales2024: str_(r[15]),
        sales2025: str_(r[16]), sales2026: str_(r[17]), requestNote: str_(r[18]),
        createdAt: iso_(r[19]), updatedAt: iso_(r[20]), updatedBy: str_(r[21])
      },
      items: detail.map(function (d, i) {
        return { lineNo: Number(d[1]) || i + 1, model: str_(d[2]), brand: str_(d[3]), name: str_(d[4]),
          qty: str_(d[5]), webPrice: str_(d[6]), stock: str_(d[7]), detail: str_(d[8]), remark: str_(d[9]),
          imageUrl: str_(d[10]), sellingPrice: str_(d[11]), leadTime: str_(d[12]),
          pricingRemark: str_(d[13]), priceDate: dateStr_(d[14]) };
      }),
      attachments: attByJob[jn] || [],
      pricingHash: pricingHash_(detail)
    };
  });
  chunk_(payload, 100).forEach(function (c) { sbRpc_('bridge_import_jobs', { p: c }); });
}

function pullEvents_(ss) {
  const props = PropertiesService.getScriptProperties();
  const status = readNewRows_(ss.getSheetByName(SHEETS.STATUS), 5, Number(props.getProperty('LAST_STATUS_ROW') || 1));
  const comments = readNewRows_(ss.getSheetByName(SHEETS.COMMENTS), 6, Number(props.getProperty('LAST_COMMENT_ROW') || 1));

  const statusRows = status.rows.filter(function (r) { return SQ_RE.test(normJob_(r[0])) && r[1] instanceof Date; })
    .map(function (r) {
      return { jobNo: normJob_(r[0]), ts: truncSec_(r[1]), status: str_(r[2]), remark: str_(r[3]), updatedBy: str_(r[4]) };
    });
  const commentRows = comments.rows.filter(function (r) { return SQ_RE.test(normJob_(r[0])) && r[1] instanceof Date; })
    .map(function (r) {
      return { jobNo: normJob_(r[0]), ts: truncSec_(r[1]), sender: str_(r[2]), dept: str_(r[3]),
        message: str_(r[4]), fileLink: str_(r[5]) };
    });

  const n = Math.max(statusRows.length, commentRows.length);
  for (let i = 0; i < n; i += 500) {
    sbRpc_('bridge_ingest_events', { p: { status: statusRows.slice(i, i + 500), comments: commentRows.slice(i, i + 500) } });
  }
  props.setProperty('LAST_STATUS_ROW', String(status.lastRow));
  props.setProperty('LAST_COMMENT_ROW', String(comments.lastRow));
}

/** ใช้เมื่อมีคนลบแถวในชีต status/comment ทำให้ตัวชี้แถวเลื่อน: อ่านใหม่ทั้งหมด (ไม่เกิดข้อมูลซ้ำ) */
function resetPullPointers() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('LAST_STATUS_ROW', '1');
  props.setProperty('LAST_COMMENT_ROW', '1');
  props.setProperty('LAST_TECH_STATUS_ROW', '0');
}

/*******************************************************************************
 * 3.5) ชีตเดิมของแผนกช่าง (QT ขอราคาอะไหล่ / RP แจ้งซ่อม)
 *   เว็บ → ชีต : งานที่ช่างเปิด/แก้บนเว็บ เขียนลง MASTER_JOB (+ PRICE_REQUEST_DETAIL / SERVICE_DETAIL / JOB_STATUS_LOG)
 *   ชีต → เว็บ : งานที่เปิดจากแอปเดิม นำเข้าระบบใหม่ · สถานะที่เปลี่ยนในชีต · แถวประวัติสถานะใหม่
 *   เลขงานบนเว็บต่อจากเลขล่าสุดที่นำเข้าเสมอ
 *******************************************************************************/
function techOn_() {
  return !!prop_('TECH_DB_ID', true) && String(prop_('TECH_SYNC', true) || '').toLowerCase() === 'on';
}

/** รันเองก่อนเปิด TECH_SYNC: แสดงหัวคอลัมน์ทุกแท็บ + เลข QT/RP ล่าสุด เพื่อตรวจว่าตรงกับที่ bridge ใช้ */
function checkTechSheet() {
  const ss = SpreadsheetApp.openById(prop_('TECH_DB_ID'));
  const out = ['ไฟล์: ' + ss.getName()];
  [[TECH.MASTER, TECH_MASTER_COLS], [TECH.DETAIL, TECH_DETAIL_COLS], [TECH.SERVICE, TECH_SERVICE_COLS], [TECH.STATUS, 5]]
    .forEach(function (x) {
      const sh = ss.getSheetByName(x[0]);
      if (!sh) { out.push('⚠ ไม่พบแท็บ ' + x[0]); return; }
      const head = sh.getRange(1, 1, 1, Math.max(x[1], sh.getLastColumn())).getDisplayValues()[0];
      out.push('\n[' + x[0] + '] ' + (sh.getLastRow() - 1) + ' แถว · ' + sh.getLastColumn() + ' คอลัมน์');
      head.forEach(function (h, i) { out.push('  ' + colName_(i + 1) + ': ' + h + (i >= x[1] ? '   (bridge ไม่ใช้)' : '')); });
    });
  const last = {};
  allValues_(ss.getSheetByName(TECH.MASTER), 1).forEach(function (r) {
    const jn = normJob_(r[0]); if (!TECH_RE.test(jn)) return;
    const k = jn.slice(0, 7); if (!last[k] || jn > last[k]) last[k] = jn;
  });
  out.push('\nเลขล่าสุด: ' + (Object.keys(last).sort().map(function (k) { return last[k]; }).join(', ') || '-'));
  console.log(out.join('\n'));
  return out.join('\n');
}

// หนึ่งแถว MASTER_JOB (A–AJ) ตามลำดับคอลัมน์ของ createQuoteJob / createServiceJob ในแอปเดิม
function techMasterRow_(job, old) {
  const files = old ? old[21] : JSON.stringify((job.job_attachments || []).map(function (a) {
    return { name: a.file_name, url: a.file_url };
  }));
  return [
    job.job_no,                                   // A: Job No
    job.doc_type,                                 // B: Job Type (QT / RP)
    toDate_(job.request_date),                    // C: วันที่เปิดงาน
    job.customer_name || '',                      // D: ลูกค้า
    job.province || '',                           // E: สาขา / จังหวัด
    job.machine_brand || '',                      // F: Brand
    job.machine_model || '',                      // G: Model
    job.serial_no || '',                          // H: Serial
    job.warranty || '',                           // I: Warranty
    job.status,                                   // J: Current Status
    job.created_by || '',                         // K: ผู้รับผิดชอบ / ผู้แจ้ง
    old ? old[11] : 'Normal',                     // L: Priority (คงค่าในชีต)
    new Date(job.updated_at),                     // M: Last Update
    job.doc_type === 'QT' ? (job.linked_job || '') : '',   // N: อ้างอิงงานซ่อม
    job.bkrm_no || '',                            // O: BKRM No.
    toDate_(job.purchase_date) || '',             // P: วันที่ซื้อเครื่อง
    job.invoice_no || '',                         // Q: เลขที่บิล
    job.error_code || '',                         // R: Error Code
    job.symptom || '',                            // S: อาการเสีย
    job.cause || '',                              // T: สาเหตุ / ข้อเสนอแนะ
    job.factory_question || '',                   // U: คำถามถึงต่างประเทศ
    files,                                        // V: ไฟล์แนบ
    job.quote_from || '',                         // W: ขอราคาจาก
    job.sales_person || '',                       // X: พนักงานขาย
    job.customer_code || '',                      // Y: รหัสลูกค้า
    job.project_name || '',                       // Z: ชื่อโครงการ
    job.business_type || '',                      // AA: ประเภทธุรกิจ
    job.shipping_address || '',                   // AB: สถานที่จัดส่ง
    job.payment_method || '',                     // AC: วิธีชำระเงิน
    job.shipping_method || '',                    // AD: วิธีขนส่ง
    toDate_(job.delivery_date) || '',             // AE: กำหนดส่งสินค้า
    numOrBlank_(job.sales_2024),                  // AF
    numOrBlank_(job.sales_2025),                  // AG
    numOrBlank_(job.sales_2026),                  // AH
    job.tech_reason || '',                        // AI: เหตุผลการขอราคา
    job.request_note || '',                       // AJ: หมายเหตุเพิ่มเติม
    job.factory_answer || (old ? old[36] : ''),   // AK: การตอบกลับจากโรงงาน
    old && old[37] ? old[37] : new Date(job.created_at),   // AL: Created At (คงค่าในชีต)
    new Date(job.updated_at),                     // AM: Updated At
    job.updated_by || ''                          // AN: Updated By
  ];
}

// เวลาแก้ล่าสุดของแถวในชีตช่าง: ค่าที่ใหม่กว่าระหว่าง M (Last Update) กับ AM (Updated At)
function techSheetTime_(r) {
  const da = sheetDate_(r[12]), db = sheetDate_(r[38]);
  const a = da ? da.getTime() : 0, b = db ? db.getTime() : 0;
  return Math.max(a, b) ? new Date(Math.max(a, b)) : null;
}

// วันที่ในชีตช่างบางช่องเป็นข้อความ เช่น "22/2/2026, 18:40:05" (วัน/เดือน/ปี · ปี พ.ศ. ก็ได้)
function sheetDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const s = String(v === null || v === undefined ? '' : v).trim();
  if (!s) return null;
  const n = s.split(/[^0-9]+/).filter(String).map(Number);
  if (n.length < 3) return null;
  let d = n[0], m = n[1], y = n[2];
  if (n[0] > 31) { y = n[0]; m = n[1]; d = n[2]; }
  if (y > 2400) y -= 543;
  if (!(y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return new Date(y, m - 1, d, n[3] || 0, n[4] || 0, n[5] || 0);
}

/**
 * รันเองถ้าประวัติสถานะ/วันที่ของงานช่างนำเข้าไม่ครบ:
 * แสดงชนิดข้อมูลในชีต แล้วอ่าน JOB_STATUS_LOG ใหม่ทั้งหมด (ไม่เกิดข้อมูลซ้ำ)
 */
function reimportTechStatusLog() {
  const ss = SpreadsheetApp.openById(prop_('TECH_DB_ID'));
  const st = allValues_(ss.getSheetByName(TECH.STATUS), 5);
  const m = allValues_(ss.getSheetByName(TECH.MASTER), TECH_MASTER_COLS).filter(function (r) { return TECH_RE.test(normJob_(r[0])); });
  const kind = function (v) { return v instanceof Date ? 'Date' : (v === '' ? 'ว่าง' : 'ข้อความ "' + String(v).slice(0, 25) + '"'); };
  const out = ['JOB_STATUS_LOG ' + st.length + ' แถว · เลขงานถูกรูปแบบ ' +
    st.filter(function (r) { return TECH_RE.test(normJob_(r[0])); }).length + ' · อ่านวันที่ได้ ' +
    st.filter(function (r) { return TECH_RE.test(normJob_(r[0])) && sheetDate_(r[1]); }).length];
  if (st[0]) out.push('ตัวอย่าง B1: ' + kind(st[0][1]));
  if (m[0]) out.push('MASTER_JOB แถวแรก ' + normJob_(m[0][0]) + ': C=' + kind(m[0][2]) + ' · K=' + kind(m[0][10]) +
    ' · M=' + kind(m[0][12]) + ' · AL=' + kind(m[0][37]) + ' · AM=' + kind(m[0][38]) + ' · AN=' + kind(m[0][39]));
  out.push('MASTER_JOB ที่มีชื่อใน K: ' + m.filter(function (r) { return str_(r[10]).trim(); }).length + ' / ' + m.length);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    PropertiesService.getScriptProperties().setProperty('LAST_TECH_STATUS_ROW', '0');
    pullTech_();
  } finally { lock.releaseLock(); }
  out.push('อ่านประวัติสถานะใหม่แล้ว');
  console.log(out.join('\n'));
  return out.join('\n');
}

function pushDirtyTechJobs_() {
  const jobs = sbGet_('jobs?select=*,job_attachments(file_name,file_url)&sheet_dirty=eq.true&doc_type=in.(QT,RP)&order=created_at&limit=20');
  if (!jobs.length) return;
  const ss = SpreadsheetApp.openById(prop_('TECH_DB_ID'));
  const master = ss.getSheetByName(TECH.MASTER);
  const detail = ss.getSheetByName(TECH.DETAIL);
  const service = ss.getSheetByName(TECH.SERVICE);
  const statusSh = ss.getSheetByName(TECH.STATUS);

  jobs.forEach(function (job) {
    try {
      const jn = enc_(job.job_no);
      let row = findRow_(master, job.job_no);
      if (row > 0 && !job.sheet_synced_at) {
        throw new Error('เลขเอกสารชนกับงานในชีตช่าง: ' + job.job_no + ' — ไม่ได้เขียนทับ กรุณาตรวจสอบ');
      }
      const old = row > 0 ? master.getRange(row, 1, 1, TECH_MASTER_COLS).getValues()[0] : null;
      const mrow = techMasterRow_(job, old);
      // ถ้าในชีตมีการเปลี่ยนสถานะที่ใหม่กว่า ให้คงสถานะในชีตไว้
      const sheetAt = old ? techSheetTime_(old) : null;
      if (sheetAt && sheetAt.getTime() > new Date(job.updated_at).getTime() + 1000) {
        mrow[9] = old[9]; mrow[12] = old[12]; mrow[38] = old[38]; mrow[39] = old[39];
      }
      if (row > 0) master.getRange(row, 1, 1, TECH_MASTER_COLS).setValues([mrow]);
      else appendRows_(master, [mrow]);

      if (job.doc_type === 'QT' && job.items_dirty && detail) {
        const items = sbGet_('job_items?select=*&order=line_no&job_no=eq.' + jn);
        deleteRowsByJob_(detail, job.job_no);
        appendRows_(detail, items.map(function (it) {
          return [job.job_no, job.bkrm_no || '', '', job.machine_model || '', job.warranty || '', job.tech_reason || '',
            it.model || '', it.product_name || '', Number(it.qty) || 0, Number(it.web_price) || 0, '',
            job.shipping_method || '', '', it.item_remark || '', it.brand || ''];
        }));
      }
      if (job.doc_type === 'RP' && service) {
        const srow = findRowInCol_(service, 2, job.job_no);
        if (srow > 0) service.getRange(srow, 20).setValue(mrow[9]);
        else appendRows_(service, [['', job.job_no, job.bkrm_no || '', '', '', job.customer_name || '', job.province || '',
          job.machine_brand || '', job.machine_model || '', job.serial_no || '', job.warranty || '',
          job.symptom || '', job.cause || '', '', '', job.created_by || '', '', '', job.owner_email || '', mrow[9]]]);
      }

      const logs = sbGet_('job_status_log?select=*&synced_to_sheet=eq.false&order=ts&job_no=eq.' + jn);
      appendRows_(statusSh, logs.map(function (l) { return [l.job_no, new Date(l.ts), l.status, l.remark, l.updated_by]; }));
      SpreadsheetApp.flush();

      if (logs.length) sbPatch_('job_status_log?id=in.(' + ids_(logs) + ')', { synced_to_sheet: true });
      sbPatch_('jobs?job_no=eq.' + jn + '&dirty_at=eq.' + enc_(job.dirty_at), {
        sheet_dirty: false, items_dirty: false, sheet_synced_at: new Date().toISOString()
      });
    } catch (err) {
      console.log('push tech', job.job_no, err);
    }
  });
}

function pullTech_() {
  const ss = SpreadsheetApp.openById(prop_('TECH_DB_ID'));
  const masterVals = allValues_(ss.getSheetByName(TECH.MASTER), TECH_MASTER_COLS);
  const dbJobs = {};
  sbGetAll_('jobs?select=job_no,status,updated_at,sheet_dirty,factory_answer&doc_type=in.(QT,RP)')
    .forEach(function (j) { dbJobs[j.job_no] = j; });

  // (ก) งานที่เปิดจากแอปเดิม → นำเข้า (รายการอะไหล่เรียงตามลำดับแถวในชีต)
  const missing = masterVals.filter(function (r) { const jn = normJob_(r[0]); return TECH_RE.test(jn) && !dbJobs[jn]; });
  if (missing.length) {
    const itemsByJob = {};
    allValues_(ss.getSheetByName(TECH.DETAIL), TECH_DETAIL_COLS).forEach(function (d) {
      const jn = normJob_(d[0]); if (!TECH_RE.test(jn)) return;
      const list = itemsByJob[jn] = itemsByJob[jn] || [];
      list.push({ lineNo: list.length + 1, model: str_(d[6]), name: str_(d[7]), qty: str_(d[8]),
        webPrice: str_(d[9]), remark: str_(d[13]), brand: str_(d[14]) });
    });
    const payload = missing.map(function (r) {
      const jn = normJob_(r[0]);
      return {
        job: { jobNo: jn, date: dateStr_(sheetDate_(r[2])), customer: str_(r[3]), province: str_(r[4]), machineBrand: str_(r[5]),
          machineModel: str_(r[6]), serialNo: str_(r[7]), warranty: str_(r[8]), status: str_(r[9]),
          createdBy: str_(r[10]), updatedAt: iso_(techSheetTime_(r)), linkedJob: str_(r[13]), bkrmNo: str_(r[14]),
          purchaseDate: dateStr_(sheetDate_(r[15])), invoiceNo: str_(r[16]), errorCode: str_(r[17]), symptom: str_(r[18]),
          cause: str_(r[19]), factoryQuestion: str_(r[20]), quoteFrom: str_(r[22]), salesPerson: str_(r[23]),
          customerCode: str_(r[24]), projectName: str_(r[25]), businessType: str_(r[26]),
          shippingAddress: str_(r[27]), paymentMethod: str_(r[28]), shippingMethod: str_(r[29]),
          deliveryDate: dateStr_(sheetDate_(r[30])), sales2024: str_(r[31]), sales2025: str_(r[32]), sales2026: str_(r[33]),
          techReason: str_(r[34]), additionalNote: str_(r[35]), factoryAnswer: str_(r[36]),
          createdAt: iso_(sheetDate_(r[37])), updatedBy: str_(r[39]) || 'ชีตช่าง' },
        items: itemsByJob[jn] || []
      };
    });
    chunk_(payload, 100).forEach(function (c) { sbRpc_('bridge_import_tech_jobs', { p: c }); });
  }

  // (ข) สถานะที่ช่าง/ต่างประเทศเปลี่ยนในชีตเดิม และใหม่กว่าใน DB
  const changes = [], answers = [];
  masterVals.forEach(function (r) {
    const jn = normJob_(r[0]), db = dbJobs[jn];
    if (!db) return;
    const at = techSheetTime_(r);
    if (at && str_(r[9]) && str_(r[9]) !== db.status && at.getTime() > new Date(db.updated_at).getTime() + 1000) {
      changes.push({ jobNo: jn, status: str_(r[9]), updatedAt: at.toISOString(), updatedBy: str_(r[39]) || 'ชีตช่าง' });
    }
    // (ข2) คำตอบโรงงานที่ต่างประเทศกรอกในคอลัมน์ AK (ข้ามถ้าเว็บมีการแก้ที่ยังไม่ได้เขียนลงชีต)
    const ans = str_(r[36]).trim();
    if (ans && !db.sheet_dirty && ans !== String(db.factory_answer || '').trim()) {
      answers.push({ jobNo: jn, answer: ans, at: at ? at.toISOString() : null });
    }
  });
  chunk_(changes, 200).forEach(function (c) { sbRpc_('bridge_apply_status', { p: c }); });
  chunk_(answers, 200).forEach(function (c) { sbRpc_('bridge_apply_tech_answers', { p: c }); });

  // (ค) แถวประวัติสถานะใหม่
  const props = PropertiesService.getScriptProperties();
  const st = readNewRows_(ss.getSheetByName(TECH.STATUS), 5, Number(props.getProperty('LAST_TECH_STATUS_ROW') || 0));
  const rows = st.rows.filter(function (r) { return TECH_RE.test(normJob_(r[0])) && sheetDate_(r[1]); })
    .map(function (r) { return { jobNo: normJob_(r[0]), ts: truncSec_(sheetDate_(r[1])), status: str_(r[2]), remark: str_(r[3]), updatedBy: str_(r[4]) }; });
  for (let i = 0; i < rows.length; i += 500) sbRpc_('bridge_ingest_events', { p: { status: rows.slice(i, i + 500), comments: [] } });
  props.setProperty('LAST_TECH_STATUS_ROW', String(st.lastRow));
}

/*******************************************************************************
 * 4) REFERENCE DATA: ลูกค้า / สินค้า
 *******************************************************************************/
function refSync() {
  syncCustomers_();
  syncProducts_();
}

function syncCustomers_() {
  const cust = bodyValues_(SpreadsheetApp.openById(prop_('CUSTOMER_FILE_ID')).getSheetByName('EMCust'), 7);
  const sales = bodyValues_(SpreadsheetApp.openById(prop_('SALES_FILE_ID')).getSheetByName('BaseAll'), 22);
  const salesByCode = {};
  sales.forEach(function (r) {
    const code = str_(r[0]).trim();
    if (code && !salesByCode[code]) salesByCode[code] = r;   // ใช้แถวแรกที่เจอ เหมือนระบบเดิม
  });
  const seen = {};
  const now = new Date().toISOString();
  const rows = [];
  cust.forEach(function (r) {
    const code = str_(r[0]).trim();
    if (!code || seen[code] || !str_(r[1])) return;
    seen[code] = true;
    const s = salesByCode[code] || [];
    rows.push({ code: code, name: str_(r[1]), address: str_(r[2]), business_type: str_(r[5]),
      project_name: str_(r[6]), sales_2024: numOrNull_(s[19]), sales_2025: numOrNull_(s[20]),
      sales_2026: numOrNull_(s[21]), synced_at: now });
  });
  chunk_(rows, 500).forEach(function (c) { sbUpsert_('ref_customers', 'code', c); });
  console.log('customers synced: ' + rows.length);
}

function syncProducts_() {
  const vals = bodyValues_(SpreadsheetApp.openById(prop_('PRODUCT_FILE_ID')).getSheetByName('Main Product'), 15);
  const seen = {};
  const now = new Date().toISOString();
  const rows = [];
  vals.forEach(function (r) {
    const model = str_(r[1]).trim();
    const key = model.toLowerCase();
    if (!key || seen[key]) return;
    seen[key] = true;
    rows.push({ model_key: key, model: model, name: str_(r[2]), price: numOrNull_(r[5]),
      brand: str_(r[7]), stock: numOrNull_(r[14]), synced_at: now });
  });
  chunk_(rows, 500).forEach(function (c) { sbUpsert_('ref_products', 'model_key', c); });
  console.log('products synced: ' + rows.length);
}

/*******************************************************************************
 * SUPABASE REST HELPERS
 *******************************************************************************/
function sbFetch_(method, path, body, extraHeaders) {
  const key = prop_('SUPABASE_SECRET_KEY');
  const schema = prop_('SUPABASE_SCHEMA', true) || 'rfq';
  // Accept-Profile = schema สำหรับอ่าน, Content-Profile = schema สำหรับเขียน/RPC
  const headers = { apikey: key, Authorization: 'Bearer ' + key, 'Accept-Profile': schema, 'Content-Profile': schema };
  Object.keys(extraHeaders || {}).forEach(function (k) { headers[k] = extraHeaders[k]; });
  const opts = { method: method, headers: headers, muteHttpExceptions: true, contentType: 'application/json' };
  if (body !== undefined) opts.payload = JSON.stringify(body);
  const res = UrlFetchApp.fetch(prop_('SUPABASE_URL') + '/rest/v1/' + path, opts);
  const code = res.getResponseCode();
  if (code >= 300) throw new Error('Supabase ' + method + ' ' + path.split('?')[0] + ' → ' + code + ': ' + res.getContentText().slice(0, 300));
  const text = res.getContentText();
  return text ? JSON.parse(text) : null;
}
function sbGet_(path) { return sbFetch_('get', path); }
function sbGetAll_(path) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = sbGet_(path + '&limit=1000&offset=' + offset + '&order=job_no');
    out.push.apply(out, page);
    if (page.length < 1000) return out;
  }
}
function sbPatch_(path, body) { return sbFetch_('patch', path, body, { Prefer: 'return=minimal' }); }
function sbRpc_(fn, args) { return sbFetch_('post', 'rpc/' + fn, args); }
function sbUpsert_(table, conflictCol, rows) {
  return sbFetch_('post', table + '?on_conflict=' + conflictCol, rows,
    { Prefer: 'resolution=merge-duplicates,return=minimal' });
}

/*******************************************************************************
 * SHEET / VALUE HELPERS
 *******************************************************************************/
function prop_(key, optional) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v && !optional) throw new Error('ยังไม่ได้ตั้ง Script Property: ' + key);
  return v;
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function bodyValues_(sheet, width) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues();
}
// อ่านตั้งแต่แถว 1 (บางแท็บของชีตช่างไม่มีหัวคอลัมน์) — ผู้เรียกกรองด้วยรูปแบบเลขงานเอง
function allValues_(sheet, width) {
  if (!sheet || sheet.getLastRow() < 1) return [];
  return sheet.getRange(1, 1, sheet.getLastRow(), width).getValues();
}
function readNewRows_(sheet, width, lastRead) {
  const last = sheet ? sheet.getLastRow() : 1;
  if (last <= lastRead) return { rows: [], lastRow: Math.min(lastRead, Math.max(last, 1)) };
  return { rows: sheet.getRange(lastRead + 1, 1, last - lastRead, width).getValues(), lastRow: last };
}
// เพิ่มแถวท้ายชีต แล้วคัดลอกรูปแบบ (วันที่/ตัวเลข) จากแถวก่อนหน้า ให้หน้าตาเหมือนแถวเดิม
function appendRows_(sheet, rows) {
  if (!rows.length) return;
  const start = sheet.getLastRow() + 1;
  const dest = sheet.getRange(start, 1, rows.length, rows[0].length);
  if (start > 2) {
    sheet.getRange(start - 1, 1, 1, rows[0].length)
      .copyTo(dest, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  }
  dest.setValues(rows);
}
function findRow_(sheet, jobNo) {
  if (sheet.getLastRow() < 1) return -1;
  const f = sheet.getRange(1, 1, sheet.getLastRow(), 1).createTextFinder(jobNo)
    .matchEntireCell(true).matchCase(false).findNext();
  return f ? f.getRow() : -1;
}
function findRowInCol_(sheet, col, jobNo) {
  if (sheet.getLastRow() < 1) return -1;
  const f = sheet.getRange(1, col, sheet.getLastRow(), 1).createTextFinder(jobNo)
    .matchEntireCell(true).matchCase(false).findNext();
  return f ? f.getRow() : -1;
}
function colName_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
function deleteRowsByJob_(sheet, jobNo) {
  if (sheet.getLastRow() < 1) return;
  const vals = sheet.getRange(1, 1, sheet.getLastRow(), 1).getDisplayValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (normJob_(vals[i][0]) === jobNo) sheet.deleteRow(i + 1);
  }
}
/** hash ของช่องราคา (L,M,N,O) ใช้ทั้งตอนเขียนและตอนอ่าน ต้องคำนวณแบบเดียวกัน */
function pricingHash_(detailRows) {
  const sig = detailRows.map(function (r) {
    return [Number(r[1]), numOrBlank_(r[11]), str_(r[12]).trim(), str_(r[13]).trim(), dateStr_(r[14])].join('|');
  }).sort().join('\n');
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, sig, Utilities.Charset.UTF_8));
}
function normJob_(v) {
  // ใช้รหัส \u แทนตัวอักษรล่องหน เพื่อให้ copy/paste แล้วไม่หาย
  return str_(v).normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, '').toUpperCase();
}
function str_(v) { return v === null || v === undefined ? '' : (v instanceof Date ? v.toISOString() : String(v)); }
function numOrBlank_(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(String(v).replace(/,/g, ''));
  return isNaN(n) ? '' : n;
}
function numOrNull_(v) { const n = numOrBlank_(v); return n === '' ? null : n; }
function dateStr_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}
function toDate_(isoDate) {
  if (!isoDate) return '';
  const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : '';
}
function iso_(v) { return v instanceof Date ? v.toISOString() : null; }
function truncSec_(d) { return new Date(Math.floor(d.getTime() / 1000) * 1000).toISOString(); }
function enc_(v) { return encodeURIComponent(v); }
function ids_(rows) { return rows.map(function (r) { return r.id; }).join(','); }
function chunk_(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
