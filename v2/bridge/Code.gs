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
    APPROVAL_EMAIL: 'analyst.sevenfive@gmail.com'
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
    pushDirtyJobsToSheet_();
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
  if (sheet.getLastRow() < 2) return -1;
  const f = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).createTextFinder(jobNo)
    .matchEntireCell(true).matchCase(false).findNext();
  return f ? f.getRow() : -1;
}
function deleteRowsByJob_(sheet, jobNo) {
  if (sheet.getLastRow() < 2) return;
  const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (normJob_(vals[i][0]) === jobNo) sheet.deleteRow(i + 2);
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
  return str_(v).normalize('NFKC').replace(/[​-‍⁠﻿]/g, '')
    .replace(/[‐‑‒–—−]/g, '-').replace(/\s+/g, '').toUpperCase();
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
