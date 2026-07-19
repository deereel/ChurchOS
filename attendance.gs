const SERVICE_TEMPLATE_HEADERS = ["TemplateID", "Name", "DayOfWeek", "Time", "Status"];
const SERVICE_HEADERS = ["ServiceID", "TemplateID", "Name", "Date", "Time", "Status"];
const ATTENDANCE_HEADERS = ["AttendanceID", "ServiceID", "MemberID", "CheckInTime", "Method"];
const ATTENDANCE_WINDOW_HEADERS = ["WindowID", "ServiceID", "ServiceName", "OpenedAt", "DurationMinutes", "ExpiresAt", "OpenedByUserID", "OpenedByName"];

// ---------- Service Templates ----------

function createServiceTemplate(churchId, name, dayOfWeek, time) {
  if (!name || !name.trim()) return apiResponse(false, null, "Service name is required.");
  if (dayOfWeek === undefined || dayOfWeek === null || dayOfWeek === "") {
    return apiResponse(false, null, "Day of week is required.");
  }

  const sheet = getOrInitChurchSheet(churchId, "ServiceTemplates", SERVICE_TEMPLATE_HEADERS);
  const templateId = generateId("tpl");

  appendRowObject(sheet, SERVICE_TEMPLATE_HEADERS, {
    TemplateID: templateId,
    Name: name,
    DayOfWeek: dayOfWeek,
    Time: time || "",
    Status: "ACTIVE"
  });

  return apiResponse(true, { templateId: templateId });
}

function getServiceTemplates(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "ServiceTemplates", SERVICE_TEMPLATE_HEADERS);
  return sheetToObjects(sheet).filter(t => t.Status !== "DELETED");
}

function deactivateServiceTemplate(churchId, templateId) {
  const sheet = getOrInitChurchSheet(churchId, "ServiceTemplates", SERVICE_TEMPLATE_HEADERS);
  const updated = updateRowByField(sheet, SERVICE_TEMPLATE_HEADERS, "TemplateID", templateId, { Status: "DELETED" });
  if (!updated) return apiResponse(false, null, "Service template not found.");
  return apiResponse(true);
}

// ---------- Services (dated instances of a template) ----------

function getOrCreateServiceForDate(churchId, templateId, dateStr) {
  const templatesSheet = getOrInitChurchSheet(churchId, "ServiceTemplates", SERVICE_TEMPLATE_HEADERS);
  const templates = sheetToObjects(templatesSheet);
  const template = findRowByField(templates, "TemplateID", templateId);
  if (!template) throw new Error("Service template not found.");

  const servicesSheet = getOrInitChurchSheet(churchId, "Services", SERVICE_HEADERS);
  const services = sheetToObjects(servicesSheet);
  const existing = services.find(s => s.TemplateID === templateId && s.Date === dateStr);
  if (existing) return existing;

  const serviceId = generateId("svc");
  appendRowObject(servicesSheet, SERVICE_HEADERS, {
    ServiceID: serviceId,
    TemplateID: templateId,
    Name: template.Name,
    Date: dateStr,
    Time: template.Time,
    Status: "ACTIVE"
  });

  return { ServiceID: serviceId, TemplateID: templateId, Name: template.Name, Date: dateStr, Time: template.Time, Status: "ACTIVE" };
}

function mostRecentMatchingDate(fromDate, dayOfWeek) {
  const d = new Date(fromDate);
  const diff = (d.getDay() - dayOfWeek + 7) % 7;
  d.setDate(d.getDate() - diff);
  return d;
}

// For each active template, finds/opens this week's instance (today if it matches, else the most recent past occurrence)
function getTodaysServices(churchId) {
  const templates = getServiceTemplates(churchId).filter(t => t.Status === "ACTIVE");
  const today = new Date();

  return templates.map(t => {
    const targetDate = mostRecentMatchingDate(today, parseInt(t.DayOfWeek, 10));
    const dateStr = Utilities.formatDate(targetDate, Session.getScriptTimeZone(), "yyyy-MM-dd");
    return getOrCreateServiceForDate(churchId, t.TemplateID, dateStr);
  });
}

// Manually open a service for any chosen date — retroactive entry or a non-today date
function openServiceForDate(churchId, templateId, dateStr) {
  try {
    return apiResponse(true, getOrCreateServiceForDate(churchId, templateId, dateStr));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- Attendance ----------

function getServiceAttendance(churchId, serviceId) {
  const sheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);
  return sheetToObjects(sheet).filter(a => a.ServiceID === serviceId);
}

function markAttendance(churchId, serviceId, memberId) {
  const sheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);
  const rows = sheetToObjects(sheet);
  if (rows.some(a => a.ServiceID === serviceId && a.MemberID === memberId)) {
    return apiResponse(true); // already marked — no-op, not an error
  }

  appendRowObject(sheet, ATTENDANCE_HEADERS, {
    AttendanceID: generateId("att"),
    ServiceID: serviceId,
    MemberID: memberId,
    CheckInTime: new Date().toISOString(),
    Method: "MANUAL"
  });

  return apiResponse(true);
}

function unmarkAttendance(churchId, serviceId, memberId) {
  const sheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  const serviceIdx = headers.indexOf("ServiceID");
  const memberIdx = headers.indexOf("MemberID");

  for (let i = values.length - 1; i >= 1; i--) {
    if (values[i][serviceIdx] === serviceId && values[i][memberIdx] === memberId) {
      sheet.deleteRow(i + 1);
      return apiResponse(true);
    }
  }
  return apiResponse(false, null, "Attendance record not found.");
}

// Every service instance recorded so far, most recent first, with a present-count for a quick history view
function getAttendanceHistory(churchId) {
  const servicesSheet = getOrInitChurchSheet(churchId, "Services", SERVICE_HEADERS);
  const attendanceSheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);

  const services = sheetToObjects(servicesSheet);
  const attendance = sheetToObjects(attendanceSheet);

  return services
    .map(s => ({
      serviceId: s.ServiceID,
      name: s.Name,
      date: s.Date,
      time: s.Time,
      presentCount: attendance.filter(a => a.ServiceID === s.ServiceID).length
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// Attendance summary scoped to a single member — used by the Member
// dashboard, since members aren't permitted to view the church-wide
// Attendance page/roster (VIEW_ATTENDANCE is empty for MEMBER).
function getMemberAttendanceSummary(churchId, memberId) {
  const attendanceSheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);
  const attendance = sheetToObjects(attendanceSheet).filter(function (a) { return a.MemberID === memberId; });

  const servicesSheet = getOrInitChurchSheet(churchId, "Services", SERVICE_HEADERS);
  const services = sheetToObjects(servicesSheet);
  const serviceById = {};
  services.forEach(function (s) { serviceById[s.ServiceID] = s; });

  const now = new Date();
  const monthKey = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM");

  const records = attendance
    .map(function (a) {
      const s = serviceById[a.ServiceID];
      return { serviceId: a.ServiceID, date: s ? s.Date : "", name: s ? s.Name : "Unknown" };
    })
    .filter(function (r) { return r.date; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); });

  const thisMonthCount = records.filter(function (r) { return r.date.substring(0, 7) === monthKey; }).length;

  return { thisMonthCount: thisMonthCount, totalCount: records.length, recent: records.slice(0, 10) };
}

// ---------- Self Check-in Windows ----------
// A Secretary "opens" attendance for a short window (e.g. 10 minutes).
// While a window is open (now < ExpiresAt), any member with the app open
// gets an automatic popup letting them mark their own attendance for the
// linked service. Multiple windows can be opened across a single service
// (9:15 for 10 min, 10:30 for 15 min, etc.) — each is its own row, and
// "active" always means the most recently opened one that hasn't expired.

function openAttendanceWindow(churchId, serviceId, durationMinutes, openedBy) {
  const duration = parseInt(durationMinutes, 10);
  if (!serviceId) return apiResponse(false, null, "Select a service first.");
  if (isNaN(duration) || duration < 1 || duration > 180) {
    return apiResponse(false, null, "Duration must be between 1 and 180 minutes.");
  }

  const servicesSheet = getOrInitChurchSheet(churchId, "Services", SERVICE_HEADERS);
  const services = sheetToObjects(servicesSheet);
  const service = findRowByField(services, "ServiceID", serviceId);
  if (!service) return apiResponse(false, null, "Service not found.");

  const sheet = getOrInitChurchSheet(churchId, "AttendanceWindows", ATTENDANCE_WINDOW_HEADERS);
  const windowId = generateId("aw");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + duration * 60000);

  appendRowObject(sheet, ATTENDANCE_WINDOW_HEADERS, {
    WindowID: windowId,
    ServiceID: serviceId,
    ServiceName: service.Name,
    OpenedAt: now.toISOString(),
    DurationMinutes: duration,
    ExpiresAt: expiresAt.toISOString(),
    OpenedByUserID: openedBy ? openedBy.userId : "",
    OpenedByName: openedBy ? openedBy.name : ""
  });

  return apiResponse(true, {
    windowId: windowId,
    serviceId: serviceId,
    serviceName: service.Name,
    expiresAt: expiresAt.toISOString()
  });
}

// Most recently opened window that hasn't expired yet (or null).
function getActiveAttendanceWindow(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "AttendanceWindows", ATTENDANCE_WINDOW_HEADERS);
  const rows = sheetToObjects(sheet);
  const now = new Date();

  const active = rows
    .filter(function (w) { return new Date(w.ExpiresAt) > now; })
    .sort(function (a, b) { return b.OpenedAt.localeCompare(a.OpenedAt); })[0];

  return active || null;
}

function getRecentAttendanceWindows(churchId, limit) {
  const sheet = getOrInitChurchSheet(churchId, "AttendanceWindows", ATTENDANCE_WINDOW_HEADERS);
  const rows = sheetToObjects(sheet);
  return rows
    .sort(function (a, b) { return b.OpenedAt.localeCompare(a.OpenedAt); })
    .slice(0, limit || 10);
}

// A member marking their own attendance — only allowed while a window for
// that exact service is currently open, so this can't be used outside the
// times the Secretary intended.
function selfMarkAttendance(churchId, memberId, serviceId) {
  const active = getActiveAttendanceWindow(churchId);
  if (!active) return apiResponse(false, null, "Attendance isn't open right now. Please wait for your Secretary to open it.");
  if (active.ServiceID !== serviceId) return apiResponse(false, null, "This attendance window is for a different service.");
  return markAttendance(churchId, serviceId, memberId);
}