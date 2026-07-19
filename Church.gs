const CHURCH_HEADERS = ["ChurchID", "Name", "Denomination", "SpreadsheetID", "FolderID", "Status", "CreatedAt"];
const CHURCH_STATUSES = ["ACTIVE", "SUSPENDED", "DELETED"];

const CHURCH_SPREADSHEET_SCHEMAS = {
  Members: ["MemberID", "Name", "Email", "Phone", "DateOfBirth", "JoinDate", "Department", "Status", "AddedByUserID", "AddedByName", "Source", "PasswordHash", "Salt", "LastLoginAt", "Category"],
  ServiceTemplates: ["TemplateID", "Name", "DayOfWeek", "Time", "Status"],
  Services: ["ServiceID", "TemplateID", "Name", "Date", "Time", "Status"],
  Attendance: ["AttendanceID", "ServiceID", "MemberID", "CheckInTime", "Method"],
  AttendanceWindows: ["WindowID", "ServiceID", "ServiceName", "OpenedAt", "DurationMinutes", "ExpiresAt", "OpenedByUserID", "OpenedByName"],
  Contributions: ["ContributionID", "MemberID", "MemberName", "Type", "Amount", "Date", "Notes", "Status"],
  Announcements: ["AnnouncementID", "Title", "Body", "PostedBy", "PostedAt", "Status"],
  PrayerRequests: ["RequestID", "MemberID", "MemberName", "Request", "Status", "SubmittedAt"],
  BibleNotes: ["NoteID", "OwnerId", "VerseId", "Reference", "Note", "CreatedAt"],
  BibleHighlights: ["HighlightID", "OwnerId", "VerseId", "Reference", "Color", "CreatedAt"],
  BibleBookmarks: ["BookmarkID", "OwnerId", "VerseId", "Reference", "CreatedAt"],
  Sermons: ["SermonID", "Title", "ServiceDate", "Content", "DefaultTranslation", "PostedByUserID", "PostedByName", "PostedAt", "Status"],
  Events: ["EventID", "Title", "Date", "Time", "Location", "Description", "Status", "CreatedByUserID", "CreatedByName", "CreatedAt"],
  Departments: ["DepartmentID", "Name", "LeaderUserID"],
  Settings: ["Key", "Value"],
  AutomationLog: ["LogID", "Type", "TargetId", "TargetName", "Message", "CreatedAt"],
  AutomationSettings: ["Key", "Value"]
};

function createChurch(name, creatorUserId, denomination) {
  if (!name || !name.trim()) {
    return apiResponse(false, null, "Church name is required.");
  }

  const ss = SpreadsheetApp.create(name + " - ChurchOS Database");
  Object.keys(CHURCH_SPREADSHEET_SCHEMAS).forEach(sheetName => {
    const sheet = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
    sheet.appendRow(CHURCH_SPREADSHEET_SCHEMAS[sheetName]);
    sheet.setFrozenRows(1);
  });
  const defaultSheet = ss.getSheetByName("Sheet1");
  if (defaultSheet && ss.getSheets().length > 1) ss.deleteSheet(defaultSheet);

  const folders = createChurchFolderStructure(name);

  const churchFolder = DriveApp.getFolderById(folders.rootFolderId);
  const file = DriveApp.getFileById(ss.getId());
  churchFolder.addFile(file);
  DriveApp.getRootFolder().removeFile(file);

  const churchId = generateId("chu");
  const registrySheet = getRegistrySheet("Churches");
  appendRowObject(registrySheet, CHURCH_HEADERS, {
    ChurchID: churchId,
    Name: name,
    Denomination: (denomination || "").trim(),
    SpreadsheetID: ss.getId(),
    FolderID: folders.rootFolderId,
    Status: "ACTIVE",
    CreatedAt: new Date().toISOString()
  });

  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const creator = findRowByField(users, "UserID", creatorUserId);
  if (creator && !creator.ChurchID) {
    const newRole = creator.Role === "SUPER_ADMIN" ? creator.Role : "PASTOR";
    updateRowByField(usersSheet, AUTH_HEADERS, "UserID", creatorUserId, {
      ChurchID: churchId,
      Role: newRole
    });
  }

  return apiResponse(true, { churchId: churchId, spreadsheetId: ss.getId(), folderId: folders.rootFolderId });
}

/**
 * @param {boolean} includeDeleted - pass true for admin management views;
 * public/registration-facing callers should leave this false.
 */
function getChurches(includeDeleted) {
  const sheet = getRegistrySheet("Churches");
  const rows = sheetToObjects(sheet);
  return includeDeleted ? rows : rows.filter(c => c.Status !== "DELETED");
}

/**
 * Update a church's name and/or status. Renaming also keeps the
 * underlying Spreadsheet's display name in sync.
 */
function updateChurch(churchId, data) {
  const sheet = getRegistrySheet("Churches");
  const updates = {};

  if (data.Name !== undefined) {
    if (!data.Name.trim()) return apiResponse(false, null, "Church name can't be empty.");
    updates.Name = data.Name.trim();
  }
  if (data.Denomination !== undefined) {
    if (!data.Denomination.trim()) return apiResponse(false, null, "Church denomination can't be empty.");  
    updates.Denomination = data.Denomination.trim();
  } 
  if (data.Status !== undefined) {
    if (CHURCH_STATUSES.indexOf(data.Status) === -1) return apiResponse(false, null, "Invalid status.");
    updates.Status = data.Status;
  }

  const updated = updateRowByField(sheet, CHURCH_HEADERS, "ChurchID", churchId, updates);
  if (!updated) return apiResponse(false, null, "Church not found.");

  if (updates.Name) {
    try {
      const church = findRowByField(sheetToObjects(sheet), "ChurchID", churchId);
      if (church && church.SpreadsheetID) {
        SpreadsheetApp.openById(church.SpreadsheetID).rename(updates.Name + " - ChurchOS Database");
      }
    } catch (err) {
      logActivity("Failed to rename spreadsheet for church " + churchId + ": " + err.message);
    }
  }

  return apiResponse(true);
}

// Soft delete only — the church's Spreadsheet and Drive folder are left untouched
// so a Super Admin can restore it later by setting Status back to ACTIVE.
function deleteChurch(churchId) {
  return updateChurch(churchId, { Status: "DELETED" });
}

function getChurchStaff(churchId) {
  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  return users
    .filter(u => u.ChurchID === churchId && u.Status !== "DELETED")
    .map(u => ({ userId: u.UserID, name: u.Name, email: u.Email, role: u.Role, status: u.Status }));
}

function getChurchNameById(churchId) {
  if (!churchId) return "";
  const church = findRowByField(getChurches(true), "ChurchID", churchId);
  return church ? church.Name : "";
}