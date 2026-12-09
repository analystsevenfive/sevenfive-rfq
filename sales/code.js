/**
 * Inter-Coordination System
 * Version 1.0 (GAS)
 */

const SPREADSHEET_ID = "1CEcSkuNa2rKGAo5hc1WVzIDPmwuTBMC5aKU2ZItDcn0";

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Inter-Coordination System')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getDatabase() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

/* =====================================================
   INITIAL SETUP
===================================================== */

function setupDatabase() {

  const ss = getDatabase();

  const sheets = [
    "Requests",
    "RequestParts",
    "RepairAttachments",
    "WorkflowLog"
  ];

  sheets.forEach(name => {
    if (!ss.getSheetByName(name)) {
      ss.insertSheet(name);
    }
  });

  const requests = ss.getSheetByName("Requests");
  if (requests.getLastRow() === 0) {
    requests.appendRow([
      "JobNo",
      "Type",
      "RequestDate",
      "Status",
      "RequesterRole",
      "CustomerName",
      "Subject",
      "CreatedBy",
      "DataJSON"
    ]);
  }

  const parts = ss.getSheetByName("RequestParts");
  if (parts.getLastRow() === 0) {
    parts.appendRow([
      "JobNo",
      "RowNo",
      "Model",
      "Brand",
      "ProductName",
      "Qty",
      "WebPrice",
      "Stock",
      "Detail",
      "Remark"
    ]);
  }

  const repair = ss.getSheetByName("RepairAttachments");
  if (repair.getLastRow() === 0) {
    repair.appendRow([
      "JobNo",
      "FileName",
      "FileUrl",
      "FileType"
    ]);
  }

  const log = ss.getSheetByName("WorkflowLog");
  if (log.getLastRow() === 0) {
    log.appendRow([
      "DateTime",
      "JobNo",
      "UserRole",
      "Action",
      "Remark"
    ]);
  }

  return "Setup Complete";
}

/* =====================================================
   REQUEST LIST
===================================================== */

function getRequests() {

  const sheet = getDatabase().getSheetByName("Requests");

  const data = sheet.getDataRange().getValues();

  if (data.length <= 1) return [];

  const result = [];

  for (let i = 1; i < data.length; i++) {

    result.push({
      jobNo: data[i][0],
      type: data[i][1],
      requestDate: data[i][2],
      status: data[i][3],
      requesterRole: data[i][4],
      customerName: data[i][5],
      subject: data[i][6],
      createdBy: data[i][7]
    });

  }

  return result.reverse();
}

/* =====================================================
   CREATE QUOTATION
===================================================== */

function createQuotation(formData, partsData) {

  const sheet = getDatabase().getSheetByName("Requests");

  sheet.appendRow([
    formData.jobNo,
    "quotation",
    formData.reqDate,
    "รอต่างประเทศ",
    formData.requestingDept,
    formData.customerName,
    formData.subject,
    formData.creatorName,
    JSON.stringify(formData)
  ]);

  const partSheet = getDatabase().getSheetByName("RequestParts");

  partsData.forEach((part,index) => {

    partSheet.appendRow([
      formData.jobNo,
      index + 1,
      part.model,
      part.brand,
      part.productName,
      part.qty,
      part.webPrice,
      part.stock,
      part.detail,
      part.remark
    ]);

  });

  writeLog(
    formData.jobNo,
    formData.requestingDept,
    "CREATE_QUOTATION",
    "สร้างใบขอราคา"
  );

  return {
    success:true,
    message:"บันทึกใบขอราคาเรียบร้อย"
  };
}

/* =====================================================
   CREATE REPAIR
===================================================== */

function createRepair(formData) {

  const sheet = getDatabase().getSheetByName("Requests");

  sheet.appendRow([
    formData.jobNo,
    "repair",
    formData.reqDate,
    "รอต่างประเทศ",
    formData.requestingDept,
    formData.customerName,
    "แจ้งซ่อม / เคลม",
    formData.reporterName,
    JSON.stringify(formData)
  ]);

  writeLog(
    formData.jobNo,
    formData.requestingDept,
    "CREATE_REPAIR",
    "สร้างใบแจ้งซ่อม"
  );

  return {
    success:true,
    message:"บันทึกใบแจ้งซ่อมเรียบร้อย"
  };
}

/* =====================================================
   DETAIL
===================================================== */

function getRequestDetail(jobNo) {

  const sheet = getDatabase().getSheetByName("Requests");

  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {

    if (data[i][0] == jobNo) {

      let detail = JSON.parse(data[i][8]);

      detail.status = data[i][3];

      return detail;
    }
  }

  return null;
}

/* =====================================================
   STATUS UPDATE
===================================================== */

function updateStatus(jobNo,status,role) {

  const sheet = getDatabase().getSheetByName("Requests");

  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {

    if (data[i][0] == jobNo) {

      sheet.getRange(i+1,4).setValue(status);

      writeLog(
        jobNo,
        role,
        "STATUS_CHANGE",
        status
      );

      return true;
    }
  }

  return false;
}

/* =====================================================
   LOG
===================================================== */

function writeLog(jobNo,role,action,remark) {

  const logSheet = getDatabase().getSheetByName("WorkflowLog");

  logSheet.appendRow([
    new Date(),
    jobNo,
    role,
    action,
    remark
  ]);
}

function generateJobNo(type){

  const prefix =
    type === "quotation"
      ? "QT"
      : "RP";

  const year =
    Utilities.formatDate(
      new Date(),
      Session.getScriptTimeZone(),
      "yyyy"
    );

  const sheet =
    getDatabase().getSheetByName("Requests");

  const lastRow = sheet.getLastRow();

  const running =
    String(lastRow).padStart(4,"0");

  return `${prefix}-${year}-${running}`;
}