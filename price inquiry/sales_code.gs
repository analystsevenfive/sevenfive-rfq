/*******************************************************************************
 * INTER-COORDINATION SYSTEM — SALES DEPARTMENT
 * FULL SCRIPT VERSION: 2026-07-26.2
 * Includes: setupSalesApprovalAttachmentsSheet()
 * Database: 1CEcSkuNa2rKGAo5hc1WVzIDPmwuTBMC5aKU2ZItDcn0
 * Document number: SQ-YYYY-####
 *******************************************************************************/

const SALES_DEPT_DB_ID = '1CEcSkuNa2rKGAo5hc1WVzIDPmwuTBMC5aKU2ZItDcn0';
const SALES_APPROVAL_EMAIL = 'korralak.sa@sevenfive.co.th';
const SALES_APPROVAL_MAX_FILE_BYTES = 5 * 1024 * 1024;
const SALES_APPROVAL_MAX_TOTAL_BYTES = 15 * 1024 * 1024;

// PRODUCT_FILE_ID, SALES_FILE_ID, CUSTOMER_FILE_ID และ ATTACHMENT_FOLDER_ID
// ใช้ค่าที่ประกาศไว้ใน รหัส.gs ร่วมกับระบบเดิม

const SALES_DEPT_SHEETS = Object.freeze({
  MASTER: 'sales_Master_Job',
  DETAIL: 'sales_Price_Request_Detail',
  STATUS: 'sales_Job_Status_Log',
  COMMENTS: 'sales_Job_Comments',
  APPROVAL_ATTACHMENTS: 'sales_Approval_Attachments'
});

const SALES_MASTER_HEADERS = [
  'Job No', 'Document Type', 'Request Date', 'Status', 'Request From',
  'Created By', 'Sales Person', 'Customer Code', 'Customer Name',
  'Project Name', 'Business Type', 'Shipping Address', 'Payment Method',
  'Shipping Method', 'Delivery Date', 'Sales 2024', 'Sales 2025',
  'Sales 2026', 'Request Note', 'Created At', 'Updated At', 'Updated By'
];

const SALES_DETAIL_HEADERS = [
  'Job No', 'Line No', 'Model / Part No', 'Brand', 'Product Name', 'Qty',
  'Web Price', 'Stock Snapshot', 'Reference Detail', 'Item Remark',
  'Image URL', 'Selling Price', 'Lead Time', 'Pricing Remark', 'Price Date',
  'Created At', 'Updated At'
];

const SALES_STATUS_HEADERS = ['Job No', 'Timestamp', 'Status', 'Remark', 'Updated By'];
const SALES_COMMENT_HEADERS = ['Job No', 'Timestamp', 'Sender', 'Department', 'Message', 'File Link'];
const SALES_APPROVAL_ATTACHMENT_HEADERS = [
  'Job No', 'File Name', 'MIME Type', 'File Size (Bytes)', 'Drive File ID',
  'File URL', 'Uploaded At', 'Uploaded By', 'Email Sent At', 'Email Recipient'
];

/**
 * รันครั้งแรกเพียงครั้งเดียว เพื่อสร้างโครงสร้างชีตและหัวตาราง
 */
function setupSalesDatabase() {
  const ss = salesGetDb_();
  const specs = [
    [SALES_DEPT_SHEETS.MASTER, SALES_MASTER_HEADERS],
    [SALES_DEPT_SHEETS.DETAIL, SALES_DETAIL_HEADERS],
    [SALES_DEPT_SHEETS.STATUS, SALES_STATUS_HEADERS],
    [SALES_DEPT_SHEETS.COMMENTS, SALES_COMMENT_HEADERS],
    [SALES_DEPT_SHEETS.APPROVAL_ATTACHMENTS, SALES_APPROVAL_ATTACHMENT_HEADERS]
  ];

  specs.forEach(function(spec) {
    salesCreateOrRepairSheet_(ss, spec[0], spec[1]);
  });

  ss.getSheetByName(SALES_DEPT_SHEETS.MASTER).getRange('C:C').setNumberFormat('dd/mm/yyyy');
  ss.getSheetByName(SALES_DEPT_SHEETS.MASTER).getRange('O:O').setNumberFormat('dd/mm/yyyy');
  ss.getSheetByName(SALES_DEPT_SHEETS.MASTER).getRange('T:V').setNumberFormat('dd/mm/yyyy hh:mm:ss');
  ss.getSheetByName(SALES_DEPT_SHEETS.DETAIL).getRange('G:H').setNumberFormat('#,##0.00');
  ss.getSheetByName(SALES_DEPT_SHEETS.DETAIL).getRange('L:L').setNumberFormat('#,##0.00');
  ss.getSheetByName(SALES_DEPT_SHEETS.DETAIL).getRange('O:O').setNumberFormat('dd/mm/yyyy');
  ss.getSheetByName(SALES_DEPT_SHEETS.DETAIL).getRange('P:Q').setNumberFormat('dd/mm/yyyy hh:mm:ss');
  ss.getSheetByName(SALES_DEPT_SHEETS.APPROVAL_ATTACHMENTS)
    .getRange('G:I').setNumberFormat('dd/mm/yyyy hh:mm:ss');

  SpreadsheetApp.flush();
  return 'สร้างโครงสร้างฐานข้อมูลแผนกขายครบ 5 ชีตเรียบร้อยแล้ว: ' + ss.getUrl();
}

/**
 * ใช้ฟังก์ชันนี้เมื่อต้องการสร้าง/ซ่อมเฉพาะชีตเอกสารอนุมัติ
 * ตั้งชื่อเฉพาะเพื่อป้องกันการเรียก setupSalesDatabase() เวอร์ชันเก่า
 * ที่อาจค้างอยู่ในไฟล์ .gs อื่นของโครงการรวม
 */
function setupSalesApprovalAttachmentsSheet() {
  const ss = SpreadsheetApp.openById(SALES_DEPT_DB_ID);
  const sheet = salesCreateOrRepairSheet_(
    ss,
    SALES_DEPT_SHEETS.APPROVAL_ATTACHMENTS,
    SALES_APPROVAL_ATTACHMENT_HEADERS
  );

  sheet.getRange('G:I').setNumberFormat('dd/mm/yyyy hh:mm:ss');
  sheet.showSheet();
  SpreadsheetApp.flush();

  return 'สร้างชีต ' + sheet.getName() + ' เรียบร้อยแล้วในไฟล์: ' + ss.getUrl();
}

function getSalesNextJobNo(jobType) {
  const type = String(jobType || '').trim().toUpperCase();
  if (type !== 'SQ') throw new Error('แผนกขายรองรับเลขเอกสารประเภท SQ เท่านั้น');
  salesEnsureDatabase_();
  return salesBuildNextJobNo_();
}

/**
 * สวิตช์ย้ายระบบ (v2): ตั้ง Script Property SALES_LEGACY_READONLY = true
 * เพื่อปิดการสร้าง/แก้ไขงาน SQ จากแอปเดิม (กันเลขเอกสารชนกับระบบใหม่)
 * ย้อนกลับ: ลบ property นี้ หรือตั้งเป็น false
 * หมายเหตุ: ไม่ล็อกการเปลี่ยนสถานะ/คอมเมนต์ เพราะแผนกอื่นอาจใช้ร่วมกัน
 */
function salesAssertLegacyWritable_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SALES_LEGACY_READONLY') === 'true') {
    const url = props.getProperty('SALES_V2_URL') || 'ระบบใหม่';
    throw new Error('แผนกขายย้ายไปใช้ระบบใหม่แล้ว กรุณาสร้าง/แก้ไขงานที่ ' + url);
  }
}

function createSalesQuoteJob(data) {
  salesAssertLegacyWritable_();
  salesValidateQuotePayload_(data);
  salesEnsureDatabase_();

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = salesGetDb_();
    const master = ss.getSheetByName(SALES_DEPT_SHEETS.MASTER);
    let jobNo = salesNormalizeJobNo_(data.jobNo);

    // ป้องกันเลขซ้ำกรณีผู้ใช้หลายคนเปิดฟอร์มพร้อมกัน
    if (!/^SQ-\d{4}-\d{4}$/.test(jobNo) || salesFindJobRow_(master, jobNo) > 0) {
      jobNo = salesBuildNextJobNo_();
    }

    const now = new Date();
    const user = salesGetCurrentUser_();
    const approvalFiles = salesSaveApprovalAttachments_(
      jobNo, data.approvalAttachments || [], user, now
    );
    try {
      salesSendNewQuoteNotification_(jobNo, data, approvalFiles, false);
    } catch (error) {
      salesTrashApprovalFiles_(approvalFiles);
      throw new Error('ไม่สามารถส่งอีเมลพร้อมเอกสารอนุมัติได้ จึงยังไม่ได้บันทึกงาน: ' + error.message);
    }

    master.appendRow(salesBuildMasterRow_(data, jobNo, 'เตรียมส่ง RFQ', now, now, user));
    salesReplaceDetailRows_(jobNo, data.items || [], now);
    salesAppendApprovalAttachmentRows_(jobNo, approvalFiles, user, now);
    salesAppendStatusLog_(jobNo, 'เตรียมส่ง RFQ', 'เปิดงานขอราคาใหม่', user, now);
    return jobNo;
  } finally {
    lock.releaseLock();
  }
}

function updateSalesQuoteJob(data) {
  salesAssertLegacyWritable_();
  salesValidateQuotePayload_(data);
  salesEnsureDatabase_();

  const jobNo = salesNormalizeJobNo_(data.jobNo);
  if (!/^SQ-\d{4}-\d{4}$/.test(jobNo)) throw new Error('รูปแบบ Job No ไม่ถูกต้อง');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = salesGetDb_();
    const master = ss.getSheetByName(SALES_DEPT_SHEETS.MASTER);
    const row = salesFindJobRow_(master, jobNo);
    if (row < 2) throw new Error('ไม่พบเอกสาร ' + jobNo);

    const old = master.getRange(row, 1, 1, SALES_MASTER_HEADERS.length).getValues()[0];
    const status = String(old[3] || 'เตรียมส่ง RFQ');
    if (!['เตรียมส่ง RFQ', 'เปิดงาน', 'รอดำเนินการ'].includes(status)) {
      throw new Error('เอกสารอยู่ระหว่างดำเนินการแล้ว จึงไม่สามารถแก้ไขข้อมูลต้นฉบับได้');
    }

    const now = new Date();
    const user = salesGetCurrentUser_();
    const approvalFiles = salesSaveApprovalAttachments_(
      jobNo, data.approvalAttachments || [], user, now
    );
    if (approvalFiles.length) {
      try {
        salesSendNewQuoteNotification_(jobNo, data, approvalFiles, true);
      } catch (error) {
        salesTrashApprovalFiles_(approvalFiles);
        throw new Error('ไม่สามารถส่งอีเมลพร้อมเอกสารอนุมัติฉบับใหม่ได้ จึงยังไม่ได้แก้ไขงาน: ' + error.message);
      }
    }

    const createdAt = old[19] || now;
    master.getRange(row, 1, 1, SALES_MASTER_HEADERS.length)
      .setValues([salesBuildMasterRow_(data, jobNo, status, createdAt, now, user)]);
    salesReplaceDetailRows_(jobNo, data.items || [], now);
    salesAppendApprovalAttachmentRows_(jobNo, approvalFiles, user, now);
    salesAppendStatusLog_(jobNo, status, 'แก้ไขข้อมูลคำขอราคา', user, now);
    return jobNo;
  } finally {
    lock.releaseLock();
  }
}

function getSalesDashboardData() {
  salesEnsureDatabase_();
  const ss = salesGetDb_();
  const sheet = ss.getSheetByName(SALES_DEPT_SHEETS.MASTER);
  if (sheet.getLastRow() < 2) return [];

  const brandMap = {};
  const detailSheet = ss.getSheetByName(SALES_DEPT_SHEETS.DETAIL);
  if (detailSheet.getLastRow() >= 2) {
    detailSheet.getRange(2, 1, detailSheet.getLastRow() - 1, 4).getDisplayValues()
      .forEach(function(row) {
        const key = salesNormalizeJobNo_(row[0]);
        if (key && !brandMap[key]) brandMap[key] = row[3] || '';
      });
  }

  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, SALES_MASTER_HEADERS.length).getValues();
  return values.reverse()
    .filter(function(row) {
      // Dashboard ฝ่ายขายต้องแสดงเฉพาะเอกสารฝ่ายขายเท่านั้น
      // ป้องกัน QT/RP ของแผนกช่างหลุดมาแสดง หากมีข้อมูลเก่าปะปนในชีต
      return /^SQ-\d{4}-\d{4}$/.test(salesNormalizeJobNo_(row[0]));
    })
    .map(function(row) {
      const jobNo = salesSafeString_(row[0]);
      return {
        jobNo: jobNo,
        type: 'SQ',
        date: salesFormatDateForClient_(row[2]),
        status: salesSafeString_(row[3]) || 'เตรียมส่ง RFQ',
        title: 'ขอราคาเครื่อง / สินค้า / อะไหล่',
        customer: salesSafeString_(row[8]),
        brand: brandMap[salesNormalizeJobNo_(jobNo)] || ''
      };
    });
}

function getSalesJobDetail(jobNo) {
  salesEnsureDatabase_();
  const normalized = salesNormalizeJobNo_(jobNo);
  const ss = salesGetDb_();
  const master = ss.getSheetByName(SALES_DEPT_SHEETS.MASTER);
  const rowNumber = salesFindJobRow_(master, normalized);
  if (rowNumber < 2) throw new Error('ไม่พบเอกสาร ' + normalized);

  const row = master.getRange(rowNumber, 1, 1, SALES_MASTER_HEADERS.length).getValues()[0];
  const items = salesGetDetailRows_(normalized);
  const leadTime = salesFirstNonBlank_(items.map(function(item) { return item.leadTime; }));
  const pricingRemark = salesFirstNonBlank_(items.map(function(item) { return item.pricingRemark; }));
  const priceDate = salesFirstNonBlank_(items.map(function(item) { return item.priceDate; }));
  const approvalAttachments = salesGetApprovalAttachments_(normalized);

  return {
    jobNo: salesSafeString_(row[0]),
    type: salesSafeString_(row[1]) || 'SQ',
    date: salesFormatDateForClient_(row[2]),
    status: salesSafeString_(row[3]),
    quoteFrom: salesSafeString_(row[4]),
    createdBy: salesSafeString_(row[5]),
    notifier: salesSafeString_(row[5]),
    salesPerson: salesSafeString_(row[6]),
    customerCode: salesSafeString_(row[7]),
    customer: salesSafeString_(row[8]),
    projectName: salesSafeString_(row[9]),
    businessType: salesSafeString_(row[10]),
    shippingAddress: salesSafeString_(row[11]),
    paymentMethod: salesSafeString_(row[12]),
    shippingMethod: salesSafeString_(row[13]),
    deliveryDate: salesFormatDateForClient_(row[14]),
    sales24: salesSafeString_(row[15]),
    sales25: salesSafeString_(row[16]),
    sales26: salesSafeString_(row[17]),
    requestNote: salesSafeString_(row[18]),
    additionalNote: salesSafeString_(row[18]),
    title: 'ขอราคาเครื่อง / สินค้า / อะไหล่',
    brand: items.length ? items[0].brand : '',
    items: items,
    approvalAttachments: approvalAttachments,
    leadTime: leadTime,
    pricingRemark: pricingRemark,
    priceDate: priceDate
  };
}

function insertSalesStatusLog(jobNo, status, remark) {
  salesEnsureDatabase_();
  const normalized = salesNormalizeJobNo_(jobNo);
  if (!normalized.startsWith('SQ-')) throw new Error('Job No ต้องขึ้นต้นด้วย SQ');
  if (!status) throw new Error('กรุณาระบุสถานะ');

  const ss = salesGetDb_();
  const master = ss.getSheetByName(SALES_DEPT_SHEETS.MASTER);
  const row = salesFindJobRow_(master, normalized);
  if (row < 2) throw new Error('ไม่พบเอกสาร ' + normalized);

  const now = new Date();
  const user = salesGetCurrentUser_();
  master.getRange(row, 4).setValue(status);
  master.getRange(row, 21, 1, 2).setValues([[now, user]]);
  salesAppendStatusLog_(normalized, status, remark || '', user, now);
  return normalized;
}

function getSalesJobComments(jobNo) {
  salesEnsureDatabase_();
  const normalized = salesNormalizeJobNo_(jobNo);
  const sheet = salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.COMMENTS);
  if (sheet.getLastRow() < 2) return [];

  return sheet.getRange(2, 1, sheet.getLastRow() - 1, SALES_COMMENT_HEADERS.length)
    .getValues()
    .filter(function(row) { return salesNormalizeJobNo_(row[0]) === normalized; })
    .map(function(row) {
      return {
        time: row[1] instanceof Date ? row[1].toISOString() : salesSafeString_(row[1]),
        sender: salesSafeString_(row[2]) || '-',
        dept: salesSafeString_(row[3]) || 'แผนกขาย',
        message: salesSafeString_(row[4]),
        fileLink: salesSafeString_(row[5])
      };
    });
}

function addSalesJobComment(data) {
  salesEnsureDatabase_();
  const jobNo = salesNormalizeJobNo_(data && data.jobNo);
  const message = salesSafeString_(data && data.message).trim();
  if (!jobNo || !message) throw new Error('กรุณาระบุ Job No และข้อความ');

  const user = salesGetCurrentUser_();
  salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.COMMENTS).appendRow([
    jobNo, new Date(), user, salesSafeString_(data.dept) || 'แผนกขาย',
    message, salesSafeString_(data.fileLink)
  ]);
  return true;
}

/*******************************************************************************
 * LOOKUP — ใช้ Mapping เดียวกับแผนกช่าง
 *******************************************************************************/

function getSalesCustomerFullData(code) {
  const key = salesSafeString_(code).trim();
  if (!key) return null;

  const custSheet = SpreadsheetApp.openById(CUSTOMER_FILE_ID).getSheetByName('EMCust');
  const custRows = salesGetBodyValues_(custSheet, 7);
  let customerName = '';
  let businessType = '';
  let projectName = '';
  let address = '';

  for (let i = 0; i < custRows.length; i++) {
    if (salesSafeString_(custRows[i][0]).trim() === key) {
      customerName = custRows[i][1] || '';
      address = custRows[i][2] || '';
      businessType = custRows[i][5] || '';
      projectName = custRows[i][6] || '';
      break;
    }
  }

  const salesSheet = SpreadsheetApp.openById(SALES_FILE_ID).getSheetByName('BaseAll');
  const salesRows = salesGetBodyValues_(salesSheet, 22);
  let y2024 = 0;
  let y2025 = 0;
  let y2026 = 0;
  for (let j = 0; j < salesRows.length; j++) {
    if (salesSafeString_(salesRows[j][0]).trim() === key) {
      y2024 = salesRows[j][19] || 0;
      y2025 = salesRows[j][20] || 0;
      y2026 = salesRows[j][21] || 0;
      break;
    }
  }

  if (!customerName) return null;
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

function getSalesProductByModel(model) {
  const key = salesSafeString_(model).trim();
  if (!key) return null;

  const sheet = SpreadsheetApp.openById(PRODUCT_FILE_ID).getSheetByName('Main Product');
  const found = sheet.getRange('B:B').createTextFinder(key)
    .matchEntireCell(true)
    .matchCase(false)
    .findNext();
  if (!found) return null;

  const values = sheet.getRange(found.getRow(), 1, 1, 15).getValues()[0];
  return {
    name: values[2] || '',
    price: values[5] || 0,
    brand: values[7] || '',
    stock: values[14] || 0
  };
}

/*******************************************************************************
 * INTERNAL HELPERS
 *******************************************************************************/

function salesGetDb_() {
  return SpreadsheetApp.openById(SALES_DEPT_DB_ID);
}

function salesCreateOrRepairSheet_(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);

  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(
      sheet.getMaxColumns(),
      headers.length - sheet.getMaxColumns()
    );
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    const currentHeaders = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
    const headerIsBlank = currentHeaders.every(function(value) {
      return !salesSafeString_(value).trim();
    });
    if (headerIsBlank) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }

  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#7A6A5A')
    .setFontColor('#FFFFFF');
  sheet.setFrozenRows(1);
  sheet.showSheet();
  return sheet;
}

function salesEnsureDatabase_() {
  const ss = salesGetDb_();
  const needsSetup = [
    SALES_DEPT_SHEETS.MASTER,
    SALES_DEPT_SHEETS.DETAIL,
    SALES_DEPT_SHEETS.STATUS,
    SALES_DEPT_SHEETS.COMMENTS,
    SALES_DEPT_SHEETS.APPROVAL_ATTACHMENTS
  ].some(function(name) {
    const sheet = ss.getSheetByName(name);
    return !sheet || sheet.getLastRow() === 0;
  });
  if (needsSetup) setupSalesDatabase();
}

function salesBuildNextJobNo_() {
  const sheet = salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.MASTER);
  const year = new Date().getFullYear();
  const prefix = 'SQ-' + year + '-';
  let maxRun = 0;
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues()
      .forEach(function(row) {
        const value = salesNormalizeJobNo_(row[0]);
        if (value.indexOf(prefix) === 0) {
          const run = Number(value.split('-')[2]);
          if (run > maxRun) maxRun = run;
        }
      });
  }
  return prefix + String(maxRun + 1).padStart(4, '0');
}

function salesBuildMasterRow_(data, jobNo, status, createdAt, updatedAt, updatedBy) {
  return [
    jobNo,
    'SQ',
    salesParseClientDate_(data.date) || new Date(),
    status,
    data.quoteFrom || '',
    data.createdBy || '',
    data.salesPerson || '',
    data.customerCode || '',
    data.customer || '',
    data.projectName || '',
    data.businessType || '',
    data.shippingAddress || '',
    data.paymentMethod || '',
    data.shippingMethod || '',
    salesParseClientDate_(data.deliveryDate) || '',
    salesNumericOrText_(data.sales2024),
    salesNumericOrText_(data.sales2025),
    salesNumericOrText_(data.sales2026),
    data.additionalNote || '',
    createdAt,
    updatedAt,
    updatedBy
  ];
}

function salesReplaceDetailRows_(jobNo, items, now) {
  const sheet = salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.DETAIL);
  salesDeleteRowsByJob_(sheet, jobNo);
  if (!items || !items.length) return;

  const rows = items.map(function(item, index) {
    const imageUrl = salesSaveItemImage_(jobNo, index + 1, item.imageFile || item.imageUrl || '');
    return [
      jobNo,
      index + 1,
      item.partNo || '',
      item.brand || '',
      item.partName || '',
      Number(item.qty) || 0,
      Number(item.oldPrice) || 0,
      Number(item.stock) || 0,
      item.detail || '',
      item.remark || '',
      imageUrl,
      Number(item.sellingPrice) || '',
      item.leadTime || '',
      item.pricingRemark || '',
      salesParseClientDate_(item.priceDate) || '',
      now,
      now
    ];
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, SALES_DETAIL_HEADERS.length).setValues(rows);
}

function salesGetDetailRows_(jobNo) {
  const sheet = salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.DETAIL);
  if (sheet.getLastRow() < 2) return [];

  return sheet.getRange(2, 1, sheet.getLastRow() - 1, SALES_DETAIL_HEADERS.length)
    .getValues()
    .filter(function(row) { return salesNormalizeJobNo_(row[0]) === jobNo; })
    .sort(function(a, b) { return Number(a[1]) - Number(b[1]); })
    .map(function(row) {
      return {
        lineNo: row[1],
        partNo: salesSafeString_(row[2]),
        model: salesSafeString_(row[2]),
        brand: salesSafeString_(row[3]),
        name: salesSafeString_(row[4]),
        qty: row[5] || 0,
        webPrice: row[6] || 0,
        stock: row[7] || 0,
        detail: salesSafeString_(row[8]),
        remark: salesSafeString_(row[9]),
        imageUrl: salesSafeString_(row[10]),
        price: row[11] || '',
        sellingPrice: row[11] || '',
        leadTime: salesSafeString_(row[12]),
        pricingRemark: salesSafeString_(row[13]),
        priceDate: salesFormatDateForClient_(row[14])
      };
    });
}

function salesDeleteRowsByJob_(sheet, jobNo) {
  if (sheet.getLastRow() < 2) return;
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let i = values.length - 1; i >= 0; i--) {
    if (salesNormalizeJobNo_(values[i][0]) === jobNo) sheet.deleteRow(i + 2);
  }
}

function salesAppendStatusLog_(jobNo, status, remark, user, time) {
  salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.STATUS)
    .appendRow([jobNo, time || new Date(), status, remark || '', user || salesGetCurrentUser_()]);
}

function salesFindJobRow_(sheet, jobNo) {
  if (sheet.getLastRow() < 2) return -1;
  const found = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1)
    .createTextFinder(jobNo)
    .matchEntireCell(true)
    .matchCase(false)
    .findNext();
  return found ? found.getRow() : -1;
}

function salesSaveItemImage_(jobNo, lineNo, dataUrl) {
  const value = salesSafeString_(dataUrl);
  if (!value) return '';
  if (value.indexOf('data:') !== 0) return value;

  try {
    const match = value.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return '';
    const mimeType = match[1];
    const extension = mimeType.split('/')[1] || 'png';
    const blob = Utilities.newBlob(
      Utilities.base64Decode(match[2]),
      mimeType,
      jobNo + '_ITEM_' + lineNo + '.' + extension
    );
    const file = DriveApp.getFolderById(ATTACHMENT_FOLDER_ID).createFile(blob);
    return file.getUrl();
  } catch (error) {
    console.log('salesSaveItemImage_:', error);
    return '';
  }
}

function salesSaveApprovalAttachments_(jobNo, attachments, user, now) {
  if (!Array.isArray(attachments) || !attachments.length) return [];

  let totalBytes = 0;
  const allowedExtensions = [
    'pdf', 'doc', 'docx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png'
  ];
  const folder = DriveApp.getFolderById(ATTACHMENT_FOLDER_ID);

  const validated = attachments.map(function(attachment, index) {
    const rawName = salesSafeString_(attachment && attachment.name)
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/^.*[\\\/]/, '')
      .trim();
    const extension = rawName.indexOf('.') > -1
      ? rawName.split('.').pop().toLowerCase()
      : '';
    const size = Number(attachment && attachment.size) || 0;
    const base64Data = salesSafeString_(attachment && attachment.data);
    const mimeType = salesSafeString_(attachment && attachment.mimeType)
      || 'application/octet-stream';

    if (!rawName || !base64Data) {
      throw new Error('ข้อมูลเอกสารอนุมัติลำดับที่ ' + (index + 1) + ' ไม่สมบูรณ์');
    }
    if (allowedExtensions.indexOf(extension) === -1) {
      throw new Error('ไม่รองรับไฟล์ ' + rawName + ' กรุณาใช้ PDF, Word, Excel, JPG หรือ PNG');
    }
    const bytes = Utilities.base64Decode(base64Data);
    const actualSize = bytes.length;
    if (actualSize > SALES_APPROVAL_MAX_FILE_BYTES) {
      throw new Error('ไฟล์ ' + rawName + ' มีขนาดเกิน 5 MB');
    }
    totalBytes += actualSize;
    if (totalBytes > SALES_APPROVAL_MAX_TOTAL_BYTES) {
      throw new Error('เอกสารอนุมัติทั้งหมดมีขนาดรวมเกิน 15 MB');
    }

    return {
      name: rawName,
      mimeType: mimeType,
      size: actualSize || size,
      bytes: bytes,
      index: index
    };
  });

  const created = [];
  try {
    validated.forEach(function(item) {
      const blob = Utilities.newBlob(
        item.bytes,
        item.mimeType,
        jobNo + '_APPROVAL_' + (item.index + 1) + '_' + item.name
      );
      const file = folder.createFile(blob);
      created.push({
        name: item.name,
        mimeType: item.mimeType,
        size: item.size || blob.getBytes().length,
        blob: blob,
        file: file,
        fileId: file.getId(),
        fileUrl: file.getUrl()
      });
    });
    return created;
  } catch (error) {
    salesTrashApprovalFiles_(created);
    throw error;
  }
}

function salesTrashApprovalFiles_(approvalFiles) {
  (approvalFiles || []).forEach(function(item) {
    try {
      if (item.file) item.file.setTrashed(true);
    } catch (error) {
      console.log('salesTrashApprovalFiles_:', error);
    }
  });
}

function salesAppendApprovalAttachmentRows_(jobNo, approvalFiles, user, now) {
  if (!approvalFiles || !approvalFiles.length) return;
  const rows = approvalFiles.map(function(item) {
    return [
      jobNo, item.name, item.mimeType, item.size, item.fileId, item.fileUrl,
      now, user, now, SALES_APPROVAL_EMAIL
    ];
  });
  const sheet = salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.APPROVAL_ATTACHMENTS);
  sheet.getRange(
    sheet.getLastRow() + 1, 1, rows.length, SALES_APPROVAL_ATTACHMENT_HEADERS.length
  ).setValues(rows);
}

function salesGetApprovalAttachments_(jobNo) {
  const sheet = salesGetDb_().getSheetByName(SALES_DEPT_SHEETS.APPROVAL_ATTACHMENTS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(
    2, 1, sheet.getLastRow() - 1, SALES_APPROVAL_ATTACHMENT_HEADERS.length
  ).getValues()
    .filter(function(row) {
      return salesNormalizeJobNo_(row[0]) === jobNo;
    })
    .map(function(row) {
      return {
        name: salesSafeString_(row[1]),
        mimeType: salesSafeString_(row[2]),
        size: Number(row[3]) || 0,
        fileUrl: salesSafeString_(row[5]),
        uploadedAt: row[6] instanceof Date ? row[6].toISOString() : salesSafeString_(row[6]),
        uploadedBy: salesSafeString_(row[7])
      };
    });
}

function salesSendNewQuoteNotification_(jobNo, data, approvalFiles, isUpdate) {
  const subjectPrefix = isUpdate
    ? '[Sales Quotation Request - Updated] '
    : '[Sales Quotation Request] ';
  const body = [
    isUpdate ? 'มีการแก้ไขงานขอราคาจากแผนกขาย' : 'มีงานขอราคาใหม่จากแผนกขาย',
    '',
    'Job No: ' + jobNo,
    'ขอราคาจาก: ' + (data.quoteFrom || '-'),
    'ลูกค้า: ' + (data.customer || '-'),
    'พนักงานขาย: ' + (data.salesPerson || '-'),
    'จำนวนรายการ: ' + ((data.items || []).length),
    'จำนวนเอกสารอนุมัติที่แนบ: ' + ((approvalFiles || []).length),
    '',
    'ผู้จัดทำ: ' + (data.createdBy || '-')
  ].join('\n');

  const message = {
    to: SALES_APPROVAL_EMAIL,
    subject: subjectPrefix + jobNo + ' - ' + (data.customer || 'ไม่ระบุลูกค้า'),
    body: body,
    name: 'Inter-Coordination System'
  };
  if (approvalFiles && approvalFiles.length) {
    message.attachments = approvalFiles.map(function(item) {
      return item.blob.copyBlob().setName(item.name);
    });
  }
  MailApp.sendEmail(message);
}

function salesValidateQuotePayload_(data) {
  if (!data) throw new Error('ไม่พบข้อมูลที่ต้องการบันทึก');
  if (!data.date) throw new Error('กรุณาระบุวันที่ขอราคา');
  if (!salesSafeString_(data.createdBy).trim()) throw new Error('กรุณาระบุชื่อผู้จัดทำ');
  if (!salesSafeString_(data.salesPerson).trim()) throw new Error('กรุณาระบุชื่อพนักงานขาย');
  if (!salesSafeString_(data.customerCode).trim()) throw new Error('กรุณาระบุรหัสลูกค้า');
  if (!salesSafeString_(data.customer).trim()) throw new Error('ไม่พบชื่อลูกค้า กรุณาตรวจสอบรหัสลูกค้า');
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new Error('กรุณาระบุรายการที่ต้องการขอราคาอย่างน้อย 1 รายการ');
  }
  if (data.approvalAttachments != null && !Array.isArray(data.approvalAttachments)) {
    throw new Error('รูปแบบข้อมูลเอกสารอนุมัติไม่ถูกต้อง');
  }
}

function salesGetBodyValues_(sheet, width) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues();
}

function salesParseClientDate_(value) {
  if (!value) return null;
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return value;
  }
  const match = salesSafeString_(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

function salesFormatDateForClient_(value) {
  if (!value) return '';
  const date = salesParseClientDate_(value);
  if (!date) return salesSafeString_(value);
  return Utilities.formatDate(date, Session.getScriptTimeZone() || 'Asia/Bangkok', 'yyyy-MM-dd');
}

function salesNumericOrText_(value) {
  const text = salesSafeString_(value).replace(/,/g, '').trim();
  if (!text) return '';
  const number = Number(text);
  return isNaN(number) ? value : number;
}

function salesFirstNonBlank_(values) {
  for (let i = 0; i < values.length; i++) {
    if (salesSafeString_(values[i]).trim()) return values[i];
  }
  return '';
}

function salesNormalizeJobNo_(value) {
  return salesSafeString_(value)
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function salesSafeString_(value) {
  return value === null || value === undefined ? '' : String(value);
}

function salesGetCurrentUser_() {
  return Session.getActiveUser().getEmail() || 'Sales Web App';
}
