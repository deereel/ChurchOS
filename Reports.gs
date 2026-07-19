// ---------- Membership Growth ----------

function getMembershipGrowth(churchId) {
  const sheet = getChurchSheet(churchId, "Members");
  const members = sheetToObjects(sheet).filter(function (m) { return m.Status !== "DELETED"; });

  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      key: Utilities.formatDate(d, Session.getScriptTimeZone(), "yyyy-MM"),
      label: Utilities.formatDate(d, Session.getScriptTimeZone(), "MMM yyyy")
    });
  }

  // Count members who joined before our 12-month window, so the cumulative line starts accurate
  const windowStart = months[0].key;
  let cumulative = members.filter(function (m) {
    return m.JoinDate && m.JoinDate.substring(0, 7) < windowStart;
  }).length;

  return months.map(function (m) {
    const newMembers = members.filter(function (mem) {
      return mem.JoinDate && mem.JoinDate.substring(0, 7) === m.key;
    }).length;
    cumulative += newMembers;
    return { label: m.label, newMembers: newMembers, cumulative: cumulative };
  });
}

// ---------- Attendance Trends ----------

function getAttendanceTrends(churchId, limit) {
  const history = getAttendanceHistory(churchId); // already sorted most-recent-first
  const recent = history.slice(0, limit || 12);
  return recent.reverse(); // chronological order, for charting left-to-right
}

// ---------- Giving Trends ----------

function getGivingTrends(churchId) {
  const summary = getFinanceSummary(churchId);
  const monthLabels = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return {
    monthlyTotals: summary.monthlyTotals,
    monthLabels: monthLabels,
    typeBreakdown: summary.typeBreakdown,
    yearTotal: summary.yearTotal,
    thisMonthTotal: summary.thisMonthTotal
  };
}

// ---------- Department Breakdown ----------

function getDepartmentBreakdown(churchId) {
  const members = getMembers(churchId);
  const counts = {};
  members.forEach(function (m) {
    const dept = (m.Department && m.Department.trim()) ? m.Department.trim() : "Unassigned";
    counts[dept] = (counts[dept] || 0) + 1;
  });
  return Object.keys(counts)
    .map(function (dept) { return { department: dept, count: counts[dept] }; })
    .sort(function (a, b) { return b.count - a.count; });
}

// ---------- Visitor Conversion ----------

function getVisitorConversionReport(churchId) {
  const members = getMembers(churchId);
  const attendanceSheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);
  const attendance = sheetToObjects(attendanceSheet);
  const attendedMemberIds = new Set(attendance.map(function (a) { return a.MemberID; }));

  const selfRegistered = members.filter(function (m) { return m.Source === "SELF_REGISTERED"; });
  const selfRegisteredAttended = selfRegistered.filter(function (m) { return attendedMemberIds.has(m.MemberID); }).length;
  const adminAdded = members.filter(function (m) { return m.Source !== "SELF_REGISTERED"; }).length;
  const conversionRate = selfRegistered.length ? Math.round((selfRegisteredAttended / selfRegistered.length) * 100) : 0;

  return {
    selfRegisteredTotal: selfRegistered.length,
    selfRegisteredAttended: selfRegisteredAttended,
    adminAddedTotal: adminAdded,
    conversionRate: conversionRate
  };
}

// ---------- Combined (one round trip for the whole page) ----------

function getFullReportData(churchId) {
  return {
    membershipGrowth: getMembershipGrowth(churchId),
    attendanceTrends: getAttendanceTrends(churchId, 12),
    givingTrends: getGivingTrends(churchId),
    departmentBreakdown: getDepartmentBreakdown(churchId),
    visitorConversion: getVisitorConversionReport(churchId),
    generatedAt: new Date().toISOString()
  };
}

// ---------- PDF Export ----------

/**
 * Builds a Google Doc report, converts it to PDF, archives a copy in the
 * church's own "Reports" Drive folder (created during church setup), then
 * returns the PDF as base64 so the browser can download it immediately.
 * The temporary Google Doc itself is trashed — only the PDF is kept.
 */
function generateReportPdf(churchId) {
  const data = getFullReportData(churchId);
  const churchName = getChurchNameById(churchId);
  const doc = DocumentApp.create(churchName + " - ChurchOS Report - " + new Date().toISOString().split('T')[0]);
  const body = doc.getBody();

  body.appendParagraph(churchName + " — Church Report").setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph("Generated " + new Date().toLocaleString()).setItalic(true);

  body.appendParagraph("Membership Growth (last 12 months)").setHeading(DocumentApp.ParagraphHeading.HEADING1);
  const growthTable = [["Month", "New Members", "Cumulative Total"]];
  data.membershipGrowth.forEach(function (m) { growthTable.push([m.label, String(m.newMembers), String(m.cumulative)]); });
  body.appendTable(growthTable);

  body.appendParagraph("Attendance Trends (recent services)").setHeading(DocumentApp.ParagraphHeading.HEADING1);
  const attTable = [["Date", "Service", "Present"]];
  data.attendanceTrends.forEach(function (a) { attTable.push([a.date, a.name, String(a.presentCount)]); });
  body.appendTable(attTable);

  body.appendParagraph("Giving Trends (this year)").setHeading(DocumentApp.ParagraphHeading.HEADING1);
  const givingTable = [["Month", "Total"]];
  data.givingTrends.monthlyTotals.forEach(function (amt, i) {
    givingTable.push([data.givingTrends.monthLabels[i], amt.toLocaleString()]);
  });
  body.appendTable(givingTable);
  body.appendParagraph("Year total: " + data.givingTrends.yearTotal.toLocaleString());

  body.appendParagraph("Department Breakdown").setHeading(DocumentApp.ParagraphHeading.HEADING1);
  const deptTable = [["Department", "Members"]];
  data.departmentBreakdown.forEach(function (d) { deptTable.push([d.department, String(d.count)]); });
  body.appendTable(deptTable);

  body.appendParagraph("Visitor Conversion").setHeading(DocumentApp.ParagraphHeading.HEADING1);
  body.appendParagraph("Self-registered members: " + data.visitorConversion.selfRegisteredTotal);
  body.appendParagraph("Of those, attended at least once: " + data.visitorConversion.selfRegisteredAttended +
    " (" + data.visitorConversion.conversionRate + "%)");
  body.appendParagraph("Admin-added members: " + data.visitorConversion.adminAddedTotal);

  doc.saveAndClose();

  const pdfBlob = DriveApp.getFileById(doc.getId()).getAs('application/pdf');
  const base64 = Utilities.base64Encode(pdfBlob.getBytes());
  const fileName = churchName.replace(/[^a-z0-9]/gi, '_') + '_Report_' + new Date().toISOString().split('T')[0] + '.pdf';

  try {
    const church = findRowByField(getChurches(true), "ChurchID", churchId);
    if (church && church.FolderID) {
      const churchFolder = DriveApp.getFolderById(church.FolderID);
      const reportsFolders = churchFolder.getFoldersByName("Reports");
      const reportsFolder = reportsFolders.hasNext() ? reportsFolders.next() : churchFolder.createFolder("Reports");
      reportsFolder.createFile(Utilities.newBlob(Utilities.base64Decode(base64), 'application/pdf', fileName));
    }
  } catch (err) {
    logActivity("Failed to archive report PDF for church " + churchId + ": " + err.message);
  }

  DriveApp.getFileById(doc.getId()).setTrashed(true);

  return { fileName: fileName, base64: base64 };
}
