function getRegistrySheet(sheetName) {
  const ss = SpreadsheetApp.openById("13bJgoc791KeBsykGNry6GynlOXtpnLUYo8PG7eeCMhc");
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);
  return sheet;
}

function sheetToObjects(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0];
  return values.slice(1).map((row, i) => {
    const obj = { _row: i + 2 };
    headers.forEach((h, idx) => {
      obj[h] = sanitizeCellValue(row[idx]);
    });
    return obj;
  });
}

function sanitizeCellValue(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value === undefined || value === null) {
    return "";
  }
  return value;
}

function appendRowObject(sheet, headers, obj) {
  const row = headers.map(h => obj[h] !== undefined ? obj[h] : "");
  sheet.appendRow(row);
}

function updateRowByField(sheet, headers, matchField, matchValue, updates) {
  const values = sheet.getDataRange().getValues();
  const colIndex = headers.indexOf(matchField);
  for (let i = 1; i < values.length; i++) {
    if (values[i][colIndex] == matchValue) {
      Object.keys(updates).forEach(key => {
        const idx = headers.indexOf(key);
        if (idx > -1) sheet.getRange(i + 1, idx + 1).setValue(updates[key]);
      });
      return true;
    }
  }
  return false;
}

function findRowByField(rows, field, value) {
  return rows.find(r => r[field] === value) || null;
}

function initializeDatabase() {
  const schemas = {
    Users: ["UserID", "Name", "Email", "PasswordHash", "Salt", "Role", "ChurchID", "Status", "CreatedAt", "LastLoginAt", "MemberID"],
    RolePermissions: ["Role", "PermissionKey"],
    Sessions: ["Token", "SourceType", "UserId", "ChurchId", "MemberId", "Name", "Email", "Role", "ExpiresAt", "CreatedAt"],
    PasswordResets: ["Token", "SourceType", "UserId", "MemberId", "ChurchId", "ExpiresAt", "Used"],
    Churches: ["ChurchID", "Name", "SpreadsheetID", "FolderID", "Status", "CreatedAt"]
  };

  Object.keys(schemas).forEach(name => {
    const sheet = getRegistrySheet(name);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(schemas[name]);
      sheet.setFrozenRows(1);
    }
  });

  seedDefaultPermissions();
  Logger.log("Database initialized.");
}

function seedDefaultPermissions() {
  const sheet = getRegistrySheet("RolePermissions");
  if (sheet.getLastRow() > 1) return; // already seeded — see migration functions for adding permissions to an existing sheet

  const matrix = {
    SUPER_ADMIN: ["VIEW_MEMBERS","EDIT_MEMBERS","DELETE_MEMBERS","VIEW_FINANCE","EDIT_FINANCE","MANAGE_ATTENDANCE","VIEW_ATTENDANCE","UPLOAD_SERMON","VIEW_REPORTS","MANAGE_CHURCH","MANAGE_USERS","MANAGE_COMMUNICATION","ASSIGN_ROLES","MANAGE_STAFF","VIEW_AUTOMATION","MANAGE_AUTOMATION","RUN_AUTOMATION","MANAGE_EVENTS"],
    PASTOR: ["VIEW_MEMBERS","EDIT_MEMBERS","VIEW_FINANCE","VIEW_ATTENDANCE","UPLOAD_SERMON","VIEW_REPORTS","MANAGE_COMMUNICATION","ASSIGN_ROLES","MANAGE_STAFF","VIEW_AUTOMATION","MANAGE_AUTOMATION","RUN_AUTOMATION","MANAGE_EVENTS"],
    PASTOR_II: ["VIEW_MEMBERS","VIEW_FINANCE","VIEW_ATTENDANCE","UPLOAD_SERMON","VIEW_REPORTS","MANAGE_COMMUNICATION","VIEW_AUTOMATION","MANAGE_EVENTS"],
    SECRETARY: ["VIEW_MEMBERS","EDIT_MEMBERS","MANAGE_ATTENDANCE","VIEW_ATTENDANCE","VIEW_FINANCE","VIEW_REPORTS","MANAGE_COMMUNICATION","VIEW_AUTOMATION","MANAGE_AUTOMATION","RUN_AUTOMATION","MANAGE_EVENTS"],
    TREASURER: ["VIEW_MEMBERS","VIEW_FINANCE","EDIT_FINANCE","VIEW_ATTENDANCE","VIEW_REPORTS","VIEW_AUTOMATION"],
    DEPARTMENT_LEADER: ["VIEW_MEMBERS","VIEW_ATTENDANCE","VIEW_FINANCE","VIEW_AUTOMATION"],
    MEMBER: []
  };

  Object.keys(matrix).forEach(role => {
    matrix[role].forEach(perm => sheet.appendRow([role, perm]));
  });
}

/**
 * ONE-TIME MIGRATION — run manually (or via the "ChurchOS Admin" menu)
 * to add MANAGE_EVENTS to an already-seeded RolePermissions sheet.
 * Pastor (I), Pastor II, Secretary, and Super Admin can create/edit/delete
 * events. Everyone else — Treasurer, Department Leader, and Members —
 * can still view the events calendar; they just can't manage it.
 */
function fixEventPermissions() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);
  function has(role, perm) { return rows.some(r => r.Role === role && r.PermissionKey === perm); }

  ["SUPER_ADMIN", "PASTOR", "PASTOR_II", "SECRETARY"].forEach(function (role) {
    if (!has(role, "MANAGE_EVENTS")) sheet.appendRow([role, "MANAGE_EVENTS"]);
  });

  Logger.log("MANAGE_EVENTS permission added — Pastor (I/II), Secretary, and Super Admin can manage events.");
}

/**
 * ONE-TIME MIGRATION — run manually (or via the "ChurchOS Admin" menu)
 * to add the RUN_AUTOMATION permission to an already-seeded
 * RolePermissions sheet. Grants Secretary (plus Pastor I and Super Admin,
 * who already had full MANAGE_AUTOMATION) the ability to trigger a manual
 * automation run, without giving Secretary access to change the settings
 * themselves (that stays MANAGE_AUTOMATION, Pastor I/Super Admin only).
 */
function fixRunAutomationPermission() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);
  function has(role, perm) { return rows.some(r => r.Role === role && r.PermissionKey === perm); }

  ["SUPER_ADMIN", "PASTOR", "SECRETARY"].forEach(function (role) {
    if (!has(role, "RUN_AUTOMATION")) sheet.appendRow([role, "RUN_AUTOMATION"]);
  });

  Logger.log("RUN_AUTOMATION permission added — Pastor (I), Secretary, and Super Admin can now trigger automations manually.");
}

/**
 * ONE-TIME MIGRATION — run manually (or via the "ChurchOS Admin" menu)
 * to let Secretary fully manage automations, not just run them.
 * Secretary can now view, run, AND change automation settings —
 * same level of control as Pastor (I) and Super Admin.
 */
function fixSecretaryManageAutomation() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);
  function has(role, perm) { return rows.some(r => r.Role === role && r.PermissionKey === perm); }

  if (!has("SECRETARY", "MANAGE_AUTOMATION")) sheet.appendRow(["SECRETARY", "MANAGE_AUTOMATION"]);

  Logger.log("Secretary can now manage automation settings (in addition to running them).");
}

/**
 * ONE-TIME MIGRATION — run manually (or via the "ChurchOS Admin" menu)
 * to introduce the Pastor II tier and set final member/role permissions:
 *   - Adds the PASTOR_II permission set (same as Pastor I minus
 *     EDIT_MEMBERS and ASSIGN_ROLES).
 *   - EDIT_MEMBERS: allowed for PASTOR, SECRETARY, SUPER_ADMIN.
 *     NOT allowed for PASTOR_II, TREASURER, DEPARTMENT_LEADER.
 *   - ASSIGN_ROLES: allowed ONLY for PASTOR and SUPER_ADMIN.
 */
function fixPastorTierAndMemberPermissions() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);

  function has(role, perm) {
    return rows.some(r => r.Role === role && r.PermissionKey === perm);
  }

  // Seed PASTOR_II's permission set if it doesn't exist yet
  const pastorIIPerms = ["VIEW_MEMBERS", "VIEW_FINANCE", "VIEW_ATTENDANCE", "UPLOAD_SERMON", "VIEW_REPORTS", "MANAGE_COMMUNICATION"];
  pastorIIPerms.forEach(perm => {
    if (!has("PASTOR_II", perm)) sheet.appendRow(["PASTOR_II", perm]);
  });

  // EDIT_MEMBERS: only PASTOR, SECRETARY, SUPER_ADMIN
  ["PASTOR_II", "TREASURER", "DEPARTMENT_LEADER"].forEach(role => removeRolePermission(role, "EDIT_MEMBERS"));
  ["PASTOR", "SECRETARY", "SUPER_ADMIN"].forEach(role => {
    if (!has(role, "EDIT_MEMBERS")) sheet.appendRow([role, "EDIT_MEMBERS"]);
  });

  // Everyone keeps at least view access
  ["SECRETARY", "TREASURER", "DEPARTMENT_LEADER", "PASTOR_II"].forEach(role => {
    if (!has(role, "VIEW_MEMBERS")) sheet.appendRow([role, "VIEW_MEMBERS"]);
  });

  // ASSIGN_ROLES: only PASTOR (I) and SUPER_ADMIN
  ["SECRETARY", "TREASURER", "DEPARTMENT_LEADER", "PASTOR_II"].forEach(role => removeRolePermission(role, "ASSIGN_ROLES"));
  ["PASTOR", "SUPER_ADMIN"].forEach(role => {
    if (!has(role, "ASSIGN_ROLES")) sheet.appendRow([role, "ASSIGN_ROLES"]);
  });

  // Make sure PASTOR (I) and SUPER_ADMIN definitely still have both
  ["PASTOR", "SUPER_ADMIN"].forEach(role => {
    if (!has(role, "EDIT_MEMBERS")) sheet.appendRow([role, "EDIT_MEMBERS"]);
    if (!has(role, "ASSIGN_ROLES")) sheet.appendRow([role, "ASSIGN_ROLES"]);
  });

  Logger.log("Pastor tiers and member/role-assignment permissions migrated.");
}

function removeRolePermission(role, permissionKey) {
  const sheet = getRegistrySheet("RolePermissions");
  const values = sheet.getDataRange().getValues();
  for (let i = values.length - 1; i >= 1; i--) {
    if (values[i][0] === role && values[i][1] === permissionKey) {
      sheet.deleteRow(i + 1);
    }
  }
}

/**
 * ONE-TIME MIGRATION — run manually (or via the "ChurchOS Admin" menu)
 * to move an existing RolePermissions sheet to the new model:
 *   - Attendance: only SECRETARY (and SUPER_ADMIN) can create/edit
 *     services and mark attendance. Everyone else on staff can only view.
 *   - Finance: only TREASURER (and SUPER_ADMIN) can record/edit/delete
 *     contributions — this was already true in the API, this migration
 *     just makes sure every staff role at least has view access.
 */
function fixAttendanceFinancePermissions() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);

  function has(role, perm) {
    return rows.some(r => r.Role === role && r.PermissionKey === perm);
  }

  // Downgrade PASTOR and DEPARTMENT_LEADER from full attendance management to view-only
  ["PASTOR", "DEPARTMENT_LEADER"].forEach(role => removeRolePermission(role, "MANAGE_ATTENDANCE"));

  // Everyone on staff can at least view attendance
  ["SUPER_ADMIN", "PASTOR", "SECRETARY", "TREASURER", "DEPARTMENT_LEADER"].forEach(role => {
    if (!has(role, "VIEW_ATTENDANCE")) sheet.appendRow([role, "VIEW_ATTENDANCE"]);
  });

  // Everyone on staff can at least view finance
  ["SECRETARY", "DEPARTMENT_LEADER"].forEach(role => {
    if (!has(role, "VIEW_FINANCE")) sheet.appendRow([role, "VIEW_FINANCE"]);
  });

  Logger.log("Attendance/Finance permissions migrated.");
}

function getChurchSpreadsheet(churchId) {
  const registrySheet = getRegistrySheet("Churches");
  const churches = sheetToObjects(registrySheet);
  const church = findRowByField(churches, "ChurchID", churchId);

  if (!church) throw new Error("Church not found.");
  return SpreadsheetApp.openById(church.SpreadsheetID);
}

function getChurchSheet(churchId, sheetName) {
  const ss = getChurchSpreadsheet(churchId);
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);
  return sheet;
}

function getOrInitChurchSheet(churchId, sheetName, headers) {
  const ss = getChurchSpreadsheet(churchId);
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * Reconciles a sheet's actual header row against a canonical headers list.
 * If a canonical header is completely missing, a new blank column is
 * inserted at the correct position (existing data shifts right to make
 * room, so nothing gets overwritten or lost). If a header already exists
 * but is elsewhere in the row, it's left alone — automatically moving a
 * populated column is too risky to do blindly, so mismatches like that
 * are reported instead of silently rearranged.
 */
function syncHeadersToSchema(sheet, canonicalHeaders) {
  const lastCol = sheet.getLastColumn();
  let currentHeaders = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  let changed = false;
  const notes = [];

  canonicalHeaders.forEach(function (header, targetIndex) {
    const idx = currentHeaders.indexOf(header);
    if (idx === targetIndex) return; // already correct

    if (idx === -1) {
      // Missing entirely — insert a new column at the right spot
      sheet.insertColumnBefore(targetIndex + 1);
      sheet.getRange(1, targetIndex + 1).setValue(header);
      currentHeaders.splice(targetIndex, 0, header);
      changed = true;
    } else {
      // Present, but in the wrong position — flag it, don't auto-move data
      notes.push('"' + header + '" found at column ' + (idx + 1) + ', expected ' + (targetIndex + 1));
    }
  });

  sheet.setFrozenRows(1);
  return { changed: changed, notes: notes };
}

/**
 * Canonical header lists for every sheet in the Registry spreadsheet.
 * Built as a function (not a top-level const) so it's safe regardless
 * of file load order in the Apps Script editor.
 */
function getRegistrySheetSchemas() {
  return {
    Users: AUTH_HEADERS,
    RolePermissions: ["Role", "PermissionKey"],
    Sessions: SESSION_HEADERS,
    PasswordResets: RESET_HEADERS,
    Churches: CHURCH_HEADERS
  };
}

/**
 * Walks every Registry sheet AND every individual church's spreadsheet,
 * syncing each one's header row against its canonical schema
 * (CHURCH_SPREADSHEET_SCHEMAS in church.gs). Safe to re-run any time —
 * sheets already in sync are simply reported as such, and any sheet
 * that doesn't exist yet gets created from scratch.
 *
 * Run this once now to fix the Churches sheet's missing Denomination
 * column, and again in the future any time you add a new field to a
 * schema after churches already exist.
 */
function fixAllSheetHeaders() {
  const results = [];
  const registrySchemas = getRegistrySheetSchemas();

  Object.keys(registrySchemas).forEach(function (sheetName) {
    try {
      const sheet = getRegistrySheet(sheetName);
      const outcome = syncHeadersToSchema(sheet, registrySchemas[sheetName]);
      let line = "Registry/" + sheetName + ": " + (outcome.changed ? "column(s) inserted — now in sync" : "already in sync");
      if (outcome.notes.length) line += " [needs manual review: " + outcome.notes.join("; ") + "]";
      results.push(line);
    } catch (err) {
      results.push("Registry/" + sheetName + ": ERROR — " + err.message);
    }
  });

  const churches = getChurches(true);
  churches.forEach(function (church) {
    let ss;
    try {
      ss = SpreadsheetApp.openById(church.SpreadsheetID);
    } catch (err) {
      results.push(church.Name + ": ERROR opening spreadsheet — " + err.message);
      return;
    }

    Object.keys(CHURCH_SPREADSHEET_SCHEMAS).forEach(function (sheetName) {
      try {
        let sheet = ss.getSheetByName(sheetName);
        if (!sheet) {
          sheet = ss.insertSheet(sheetName);
          sheet.appendRow(CHURCH_SPREADSHEET_SCHEMAS[sheetName]);
          sheet.setFrozenRows(1);
          results.push(church.Name + "/" + sheetName + ": sheet was missing — created");
          return;
        }
        const outcome = syncHeadersToSchema(sheet, CHURCH_SPREADSHEET_SCHEMAS[sheetName]);
        let line = church.Name + "/" + sheetName + ": " + (outcome.changed ? "column(s) inserted — now in sync" : "already in sync");
        if (outcome.notes.length) line += " [needs manual review: " + outcome.notes.join("; ") + "]";
        results.push(line);
      } catch (err) {
        results.push(church.Name + "/" + sheetName + ": ERROR — " + err.message);
      }
    });
  });

  Logger.log(results.join("\n"));
  return results;
}

const SYSTEM_SETTINGS_HEADERS = ["Key", "Value"];

function getOrInitRegistrySheet(sheetName, headers) {
  const sheet = getRegistrySheet(sheetName);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getSystemSetting(key, defaultValue) {
  const sheet = getOrInitRegistrySheet("SystemSettings", SYSTEM_SETTINGS_HEADERS);
  const rows = sheetToObjects(sheet);
  const row = rows.find(function (r) { return r.Key === key; });
  return row ? row.Value : defaultValue;
}

function setSystemSetting(key, value) {
  const sheet = getOrInitRegistrySheet("SystemSettings", SYSTEM_SETTINGS_HEADERS);
  const rows = sheetToObjects(sheet);
  const existing = rows.find(function (r) { return r.Key === key; });
  if (existing) {
    updateRowByField(sheet, SYSTEM_SETTINGS_HEADERS, "Key", key, { Value: String(value) });
  } else {
    appendRowObject(sheet, SYSTEM_SETTINGS_HEADERS, { Key: key, Value: String(value) });
  }
}

function getCacheVersion() {
  return getSystemSetting("CACHE_VERSION", "v1");
}

// Called by the "Force Cache Refresh" menu button — sets a brand-new
// version string, which every user's browser will detect as different
// from what it has stored, and clear its old cache accordingly.
function bumpCacheVersion() {
  const newVersion = "v" + new Date().getTime();
  setSystemSetting("CACHE_VERSION", newVersion);
  return newVersion;
}
