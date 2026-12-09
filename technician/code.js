/**************** CONFIG ****************/
const SPREADSHEET_ID = '1QG4ehTH9pj4v1bYNJTI9AKW8aOOCm56y2jFNcqshKZM';
const PRODUCT_FILE_ID = '1Z48qT3LXYozhlh_ZBHzn9e4x1kfX_bOLHQtaksj-ZXU';
const SALES_FILE_ID = '1cL50nCszmQkYrhRIdDQw9O7a4oIMTeYupLQRXOjrxEc';
const CUSTOMER_FILE_ID = '1tdyPm-xPqWsELgnWk-O7FGcGTgEtoxQNodHRrEkbG-w';

function doGet() {
  return HtmlService
    .createHtmlOutputFromFile('index')
    .setTitle('ระบบขอราคา / แจ้งซ่อม');
}

/**************** GEN JOB NO (QT / SV) ****************/
function getNextJobNoFromMaster(jobType) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sh = ss.getSheetByName('MASTER_JOB');
  if (!sh) throw new Error('ไม่พบ sheet MASTER_JOB');

  const year = new Date().getFullYear();
  const prefix = `${jobType}-${year}-`;
  const lastRow = sh.getLastRow();

  if (lastRow < 2) return `${jobType}-${year}-0001`;

  const values = sh.getRange(2,1,lastRow-1,1).getValues().flat().filter(v => v && String(v).startsWith(prefix));

  let maxRun = 0;
  values.forEach(v => {
    const n = Number(String(v).split('-')[2]);
    if (n > maxRun) maxRun = n;
  });

  const next = String(maxRun + 1).padStart(4,'0');
  return `${jobType}-${year}-${next}`;
}

/**************** GET DASHBOARD DATA ****************/
function getDashboardData() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const master = ss.getSheetByName('MASTER_JOB');
  if (!master) return [];
  
  const lastRow = master.getLastRow();
  if (lastRow < 2) return [];
  
  // OPTIMIZATION: ดึงข้อมูลแค่ 100 แถวสุดท้ายเพื่อความรวดเร็ว
  const fetchLimit = 100;
  const startRow = Math.max(2, lastRow - fetchLimit + 1);
  const numRows = lastRow - startRow + 1;
  
  const values = master.getRange(startRow, 1, numRows, 10).getValues(); 
  let jobs = [];
  
  // เรียงลำดับจากล่าสุดไปเก่า
  for (let i = values.length - 1; i >= 0; i--) {
    let row = values[i];
    if(row[0]) {
      jobs.push({
        jobNo: row[0],
        type: row[1],
        customer: row[3] || row[4],
        title: row[6] ? "เครื่อง " + row[6] : "ไม่มีระบุเรื่อง",
        status: row[9] || 'ไม่ระบุสถานะ'
      });
    }
    if(jobs.length >= 50) break;
  }
  return jobs;
}

/**************** GET CUSTOMER DATA (อัปเดตตามคอลัมน์) ****************/
function getCustomerFullData(code){
  if (!code) return null;

  /* ========= 1) ดึงข้อมูลจาก EMCust ========= */
  // A=0(Code), B=1(Name), C=2(Address), F=5(Business Type), G=6(Project Name)
  const custSS = SpreadsheetApp.openById(CUSTOMER_FILE_ID);
  const custSh = custSS.getSheetByName('EMCust');
  const custData = custSh.getRange(2, 1, custSh.getLastRow()-1, 7).getValues();

  let customerName = '', businessType = '', projectName = '', address = '';
  for (let r of custData){
    if (String(r[0]).trim() === String(code).trim()){
      customerName = r[1] || '';
      address = r[2] || '';
      businessType = r[5] || '';
      projectName = r[6] || '';
      break;
    }
  }

  /* ========= 2) ดึงยอดขายจาก BaseAll ========= */
  // A=0(Code), T=19(2024), U=20(2025), V=21(2026)
  const salesSS = SpreadsheetApp.openById(SALES_FILE_ID);
  const salesSh = salesSS.getSheetByName('BaseAll');
  const salesData = salesSh.getRange(2, 1, salesSh.getLastRow()-1, 22).getValues();

  let y2024 = 0, y2025 = 0, y2026 = 0;
  for (let r of salesData){
    if (String(r[0]).trim() === String(code).trim()){
      y2024 = r[19] || 0; 
      y2025 = r[20] || 0; 
      y2026 = r[21] || 0; 
      break;
    }
  }

  return { 
    name: customerName, 
    address: address,
    businessType: businessType, 
    projectName: projectName, 
    y2024: y2024, 
    y2025: y2025, 
    y2026: y2026 
  };
}

/**************** GET PRODUCT DATA (อัปเดตตามคอลัมน์) ****************/
function getProductByModel(model){
  if (!model) return null;
  const sh = SpreadsheetApp.openById(PRODUCT_FILE_ID).getSheetByName('Main Product');
  
  // ค้นหาในคอลัมน์ B (รหัสสินค้า) แบบ O(1)
  const finder = sh.getRange("B:B").createTextFinder(model.trim()).matchEntireCell(true).matchCase(false);
  const found = finder.findNext();
  if (!found) return null;

  const row = found.getRow();
  // ดึงข้อมูลตั้งแต่ A ถึง O (15 คอลัมน์) -> D=3(ชื่อ), G=6(ราคา), O=14(Stock)
  const values = sh.getRange(row, 1, 1, 15).getValues()[0];

  return { 
    name: values[2] || '',   // Col D (ชื่อสินค้า)
    price: values[5] || 0,   // Col G (ราคา)
    stock: values[13] || 0   // Col O (Stock)
  };
}

/**************** CREATE QT JOB (บันทึกครบทุกช่องลง Master_Job W-AJ) ****************/
function createQuoteJob(data){
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const master = ss.getSheetByName('MASTER_JOB');
  const detail = ss.getSheetByName('PRICE_REQUEST_DETAIL');
  const log = ss.getSheetByName('JOB_STATUS_LOG');
  const jobNo = data.jobNo; 

  if (!jobNo) throw new Error("ไม่พบ Job No");

  // 1️⃣ บันทึก MASTER_JOB (คอลัมน์ A - AJ)
  master.appendRow([
    jobNo,                     // A: Job No
    'QT',                      // B: Job Type
    data.date || new Date(),   // C: วันที่เปิดงาน
    data.customer || '',       // D: ลูกค้า
    '',                        // E: สาขา
    data.techBrand || '',      // F: Brand
    data.techModel || '',      // G: Model
    data.techSerial || '',     // H: Serial
    data.techWarranty || '',   // I: Warranty
    'เตรียมส่ง RFQ',             // J: Current Status
    data.createdBy || '',      // K: Responsible (ชื่อผู้จัดทำ)
    'Normal',                  // L: Priority
    new Date(),                // M: Last Update
    '',                        // N: Reference SV
    '',                        // O: BKRM No.
    data.techPurchaseDate || '', // P: วันที่ซื้อเครื่อง (เพิ่มใหม่)
    data.techInvoice || '',      // Q: เลขที่บิล (เพิ่มใหม่)
    '',                        // R: รหัส Error Code
    data.techSymptom || '',    // S: อาการเสียของเครื่อง
    data.techCause || '',      // T: ข้อเสนอแนะ/สาเหตุ
    data.techNoteForeign || '',// U: คำถามถึงต่างประเทศ
    '',                        // V: ไฟล์แนบ
    data.quoteFrom || '',      // W: ขอราคาจาก
    data.salesPerson || '',    // X: ชื่อพนักงานขาย
    data.customerCode || '',   // Y: รหัสลูกค้า
    data.projectName || '',    // Z: ชื่อโครงการ
    data.businessType || '',   // AA: ประเภทธุรกิจ
    data.shippingAddress || '',// AB: สถานที่จัดส่ง
    data.paymentMethod || '',  // AC: วิธีชำระเงิน
    data.shippingMethod || '', // AD: วิธีขนส่ง
    data.deliveryDate || '',   // AE: กำหนดส่งสินค้า
    data.sales2024 || '',      // AF: ยอดขายปี 2024
    data.sales2025 || '',      // AG: ยอดขายปี 2025
    data.sales2026 || '',      // AH: ยอดขายปี 2026
    data.techReason || '',     // AI: เหตุผลการขอราคา
    data.additionalNote || ''  // AJ: หมายเหตุเพิ่มเติม
  ]);

  // 2️⃣ บันทึกรายการ Part หลายแถว ลง PRICE_REQUEST_DETAIL
  if(data.items && data.items.length > 0) {
    data.items.forEach(item => {
      detail.appendRow([
        jobNo,                  // A: Job No
        '',                     // B: อ้างอิง BKRM
        '',                     // C: อ้างอิงใบงาน
        data.techModel || '',   // D: เครื่องรุ่น
        data.techWarranty || '',// E: หมดประกัน / ในประกัน
        data.techReason || '',  // F: เหตุผลที่ขอราคา
        item.partNo || '',      // G: Part No
        item.partName || '',    // H: Part Name
        item.qty || 0,          // I: จำนวน
        item.oldPrice || 0,     // J: ราคาหน้าเว็บ
        '',                     // K: ต้องการราคาใหม่
        data.shippingMethod||'',// L: Shipping Term
        '',                     // M: จำนวนเครื่องที่ถอด
        item.remark || '',       // N: หมายเหตุรายตัว
        item.brand              // O (คอลัมน์ที่ 15)
      ]);
    });
  }

  // 3️⃣ Insert Status Log
  log.appendRow([ jobNo, new Date(), 'เตรียมส่ง RFQ', 'เปิดงานขอราคาใหม่', Session.getActiveUser().getEmail() ]);
  return jobNo;
}

/**************** CREATE SV JOB (แจ้งซ่อม) ****************/
function createServiceJob(data) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const master = ss.getSheetByName('MASTER_JOB');
  const detail = ss.getSheetByName('SERVICE_DETAIL');
  const log = ss.getSheetByName('JOB_STATUS_LOG');
  const jobNo = data.jobNo;

  if (!jobNo) throw new Error("ไม่พบ Job No");

  // 1️⃣ บันทึก MASTER_JOB (คอลัมน์ A - V)
  master.appendRow([
    jobNo, 'SV', data.date || new Date(), data.customer || '', data.province || '', data.brand || '', 
    data.model || '', data.serial || '', data.warranty || '', 'เปิดงาน', data.notifier || '', 
    'Normal', new Date(), '', data.bkrm || '', data.purchaseDate || '', data.invoice || '', 
    data.errorCode || '', data.symptom || '', data.analysis || '', data.question || '', 
    JSON.stringify(data.files || [])
  ]);

  // 2️⃣ บันทึก SERVICE_DETAIL (คอลัมน์ A - T)
  if (detail) {
    detail.appendRow([
      '', jobNo, data.bkrm || '', '', '', data.customer || '', data.province || '', 
      data.brand || '', data.model || '', data.serial || '', data.warranty || '', 
      data.symptom || '', data.analysis || '', '', '', data.notifier || '', '', '', 
      Session.getActiveUser().getEmail(), 'เปิดงาน'
    ]);
  }

  // 3️⃣ Insert Status Log
  log.appendRow([ jobNo, new Date(), 'เปิดงาน', 'เปิดงานแจ้งซ่อม/ปัญหาใหม่', Session.getActiveUser().getEmail() ]);
  return jobNo;
}

/**************** STATUS UPDATE & SYNC ****************/
function insertStatusLog(jobNo, status, remark) {
  validateJobNotClosed(jobNo);
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const log = ss.getSheetByName('JOB_STATUS_LOG');
  log.appendRow([ jobNo, new Date(), status, remark || '', Session.getActiveUser().getEmail() ]);
  syncLatestStatus(jobNo);
}

function syncLatestStatus(jobNo) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const master = ss.getSheetByName('MASTER_JOB');
  const log = ss.getSheetByName('JOB_STATUS_LOG');
  if (!jobNo) return;

  const finder = log.getRange(2,1,log.getLastRow()-1,1).createTextFinder(jobNo).matchEntireCell(true).matchCase(false);
  const all = finder.findAll();
  if (!all.length) return;

  const lastRow = all[all.length - 1].getRow();
  const latestStatus = log.getRange(lastRow,3).getValue();

  const masterFinder = master.getRange(2,1,master.getLastRow()-1,1).createTextFinder(jobNo).matchEntireCell(true).findNext();
  if (!masterFinder) return;

  const row = masterFinder.getRow();
  if (master.getRange(row,10).getValue() === 'ปิดงาน') return;

  master.getRange(row,10).setValue(latestStatus);
  master.getRange(row,13).setValue(new Date());

  if (jobNo.startsWith('QT') && latestStatus === 'สั่งซื้อแล้ว') {
    updateLinkedSV(jobNo);
  }
}

function updateLinkedSV(qtJobNo) {
  const master = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('MASTER_JOB');
  const qtFinder = master.getRange(2,1,master.getLastRow()-1,1).createTextFinder(qtJobNo).matchEntireCell(true).findNext();
  if (!qtFinder) return;

  const svJobNo = master.getRange(qtFinder.getRow(),14).getValue(); // Col N
  if (!svJobNo) return;

  const svFinder = master.getRange(2,1,master.getLastRow()-1,1).createTextFinder(svJobNo).matchEntireCell(true).findNext();
  if (!svFinder) return;

  master.getRange(svFinder.getRow(),10).setValue('รออะไหล่เข้า');
  master.getRange(svFinder.getRow(),13).setValue(new Date());
}

function validateJobNotClosed(jobNo) {
  const master = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName('MASTER_JOB');
  const finder = master.getRange(2,1,master.getLastRow()-1,1).createTextFinder(jobNo).matchEntireCell(true).findNext();
  if (!finder) return;
  if (master.getRange(finder.getRow(),10).getValue() === 'ปิดงาน') {
    throw new Error('ไม่สามารถเปลี่ยนสถานะงานที่ปิดแล้ว');
  }
}

/**************** GET JOB DETAIL ****************/
function getJobDetail(jobNo) {
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const master = ss.getSheetByName('MASTER_JOB');
    if(!jobNo || !master) throw new Error("Job No or Sheet not found");

    // 🚀 OPTIMIZATION: ค้นหาแถวแบบ O(1) ทันที
    const finder = master.getRange("A:A").createTextFinder(jobNo).matchEntireCell(true).findNext();
    if (!finder) throw new Error("ไม่พบข้อมูลเอกสารหมายเลข: " + jobNo);
    
    const rowIndex = finder.getRow();
    const row = master.getRange(rowIndex, 1, 1, 36).getValues()[0]; // โหลดมาเผื่อ 36 คอลัมน์ (A-AJ)

    // 🚀 FIX: ป้องกัน Object Date พังหน้าเว็บ (แปลงเป็นข้อความ YYYY-MM-DD)
    const safeString = (val) => {
      if (!val) return "";
      if (val instanceof Date) {
        const offset = val.getTimezoneOffset() * 60000;
        return (new Date(val.getTime() - offset)).toISOString().split('T')[0];
      }
      return String(val);
    };

    let result = {
      jobNo: safeString(row[0]),
      type: safeString(row[1]),
      date: safeString(row[2]),
      customerCode: safeString(row[24]),
      customer: safeString(row[3]),
      branch: safeString(row[4]),
      brand: safeString(row[5]),
      model: safeString(row[6]),
      serial: safeString(row[7]),
      warranty: safeString(row[8]),
      status: safeString(row[9]),
      notifier: safeString(row[10]),
      bkrm: safeString(row[14]),
      purchaseDate: safeString(row[15]),
      invoice: safeString(row[16]),
      errorCode: safeString(row[17]),
      symptom: safeString(row[18]),
      analysis: safeString(row[19]),
      question: safeString(row[20]),
      files: safeString(row[21]),
      projectName: safeString(row[25]),
      branch: safeString(row[27]),       // AB
      shippingMethod: safeString(row[29]), // AD
      sales24: safeString(row[31]),      // AF
      sales25: safeString(row[32]),      // AG
      sales26: safeString(row[33]),      // AH
      techReason: safeString(row[34]),
      
      title: row[1] === 'QT' ? `ขอราคาเครื่อง/อะไหล่ ${row[5] || ''}` : `แจ้งซ่อม/ปัญหา ${row[5] || ''} ${row[6] || ''}`
    };

    // หากเป็น QT ดึงรายการอะไหล่แนบไปด้วย
    if (result.type === 'QT') {
      const detailSh = ss.getSheetByName('PRICE_REQUEST_DETAIL');
      result.items = [];
      
      if (detailSh) {
        const detailFinder = detailSh.getRange("A:A").createTextFinder(jobNo).matchEntireCell(true);
        const foundCells = detailFinder.findAll();
        
        if (foundCells.length > 0) {
          const startRow = foundCells[0].getRow();
          const endRow = foundCells[foundCells.length - 1].getRow();
          const numRows = endRow - startRow + 1;
          
          if (numRows < 1000) {
            const dData = detailSh.getRange(startRow, 1, numRows, 15).getValues();
            dData.forEach(r => {
              if (r[0] === jobNo) {
                result.items.push({
                  brand: safeString(r[14]), model: safeString(r[6]), name: safeString(r[7]), qty: safeString(r[8]), price: safeString(r[9]), remark: safeString(r[13]) 
                });
                if (!result.reason) result.reason = safeString(r[5]);
              }
            });
          }
        }
      }
    }
    return result;
  } catch (e) {
    throw new Error("ระบบหลังบ้านเกิดข้อผิดพลาด: " + e.message);
  }
}

/* --- ระบบแชท/คอมเมนต์ --- */
function loadChatHistory(jobNo) {
  const box = document.getElementById('chatHistoryBox');
  box.innerHTML = '<div>กำลังโหลดประวัติ...</div>';
  
  google.script.run.withSuccessHandler(history => {
    box.innerHTML = '';
    history.forEach(msg => {
      box.innerHTML += `
        <div style="padding:10px; border-radius:8px; background:${msg.dept==='ต่างประเทศ'?'#EBF8FF':'#F7FAFC'}; margin-bottom:5px;">
          <div style="font-size:11px; font-weight:bold; color:#718096;">${msg.sender} (${msg.dept}) - ${msg.time}</div>
          <div>${msg.message}</div>
          ${msg.fileLink ? `<a href="${msg.fileLink}" target="_blank" style="font-size:12px; color:blue;">📎 ดูไฟล์แนบ</a>` : ''}
        </div>
      `;
    });
  }).getJobComments(jobNo);
}

function sendChatMessage() {
  const msg = document.getElementById('chatInputMessage').value;
  const jobNo = document.getElementById('jdJobNo').innerText;
  if(!msg) return;

  // สำหรับไฟล์แนบ ถ้ามี ให้เรียกฟังก์ชันอัปโหลดก่อนแล้วค่อยส่ง message (ขั้นตอนนี้แนะนำทำต่อจากไฟล์แนบในระบบเดิม)
  google.script.run.withSuccessHandler(() => {
    document.getElementById('chatInputMessage').value = '';
    loadChatHistory(jobNo);
    showToast('ส่งข้อความสำเร็จ', 'success');
  }).addJobComment({ jobNo: jobNo, message: msg, dept: 'ช่างเทคนิค' });
}

// ฟังก์ชันดึงประวัติ
function getJobComments(jobNo) {
  const sh = SpreadsheetApp.openById(MASTER_DB_ID).getSheetByName('JOB_COMMENTS');
  const data = sh.getDataRange().getValues();
  let comments = [];
  for(let i=1; i<data.length; i++) {
    if(data[i][0] == jobNo) {
      comments.push({ time: data[i][1], sender: data[i][2], dept: data[i][3], message: data[i][4], fileLink: data[i][5] });
    }
  }
  return comments;
}

// ฟังก์ชันส่งข้อความ
function addJobComment(data) {
  const sh = SpreadsheetApp.openById(MASTER_DB_ID).getSheetByName('JOB_COMMENTS');
  sh.appendRow([data.jobNo, new Date(), Session.getActiveUser().getEmail(), data.dept, data.message, data.fileLink || '']);
  return true;
}