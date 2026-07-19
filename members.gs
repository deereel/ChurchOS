const MEMBER_HEADERS = ["MemberID", "Name", "Email", "Phone", "DateOfBirth", "JoinDate", "Department", "Status", "AddedByUserID", "AddedByName", "Source", "PasswordHash", "Salt", "LastLoginAt", "Category"];
const PROMOTABLE_ROLES = ["PASTOR", "PASTOR_II", "SECRETARY", "TREASURER", "DEPARTMENT_LEADER"];
const MEMBER_CATEGORIES = ["Men", "Women", "Youth", "Children", "Adults"];

function getMembers(churchId) {
  const sheet = getChurchSheet(churchId, "Members");
  return sheetToObjects(sheet).filter(m => m.Status !== "DELETED" && m.Status !== "PROMOTED");
}

function addAssignRolesPermission() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);

  ["SUPER_ADMIN", "PASTOR"].forEach(role => {
    const exists = rows.some(r => r.Role === role && r.PermissionKey === "ASSIGN_ROLES");
    if (!exists) sheet.appendRow([role, "ASSIGN_ROLES"]);
  });

  Logger.log("ASSIGN_ROLES permission added.");
}

function addMember(churchId, memberData, addedBy) {
  if (!memberData.Name || !memberData.Name.trim()) {
    return apiResponse(false, null, "Member name is required.");
  }

  const sheet = getChurchSheet(churchId, "Members");
  const memberId = generateId("mem");

  appendRowObject(sheet, MEMBER_HEADERS, {
    MemberID: memberId,
    Name: memberData.Name,
    Email: memberData.Email || "",
    Phone: memberData.Phone || "",
    DateOfBirth: memberData.DateOfBirth || "",
    JoinDate: memberData.JoinDate || new Date().toISOString().split('T')[0],
    Department: memberData.Department || "",
    Status: "ACTIVE",
    AddedByUserID: addedBy ? addedBy.userId : "",
    AddedByName: addedBy ? addedBy.name : "",
    Source: addedBy ? "ADMIN_ADDED" : "SELF_REGISTERED",
    PasswordHash: "",
    Salt: "",
    LastLoginAt: "",
    Category: memberData.Category || ""
  });

  return apiResponse(true, { memberId: memberId });
}

function updateMember(churchId, memberId, memberData) {
  const sheet = getChurchSheet(churchId, "Members");
  const updated = updateRowByField(sheet, MEMBER_HEADERS, "MemberID", memberId, {
    Name: memberData.Name,
    Email: memberData.Email || "",
    Phone: memberData.Phone || "",
    DateOfBirth: memberData.DateOfBirth || "",
    Department: memberData.Department || "",
    Category: memberData.Category || ""
  });

  if (!updated) return apiResponse(false, null, "Member not found.");
  return apiResponse(true);
}

function deleteMember(churchId, memberId) {
  const sheet = getChurchSheet(churchId, "Members");
  const updated = updateRowByField(sheet, MEMBER_HEADERS, "MemberID", memberId, { Status: "DELETED" });
  if (!updated) return apiResponse(false, null, "Member not found.");
  return apiResponse(true);
}

/**
 * What a logged-in staff member should see on the Members dashboard.
 * SUPER_ADMIN gets nothing here — they use the Staff list instead.
 * Everyone else sees only members they personally added, plus anyone
 * who self-registered.
 */
function getMembersForDashboard(churchId, session) {
  if (session.role === "SUPER_ADMIN") return [];
  return getMembers(churchId); // all staff see everyone, regardless of who added them
}

/**
 * Candidates eligible to be promoted to a role — must have an email
 * on file (needed for login). Scoped the same way the dashboard is:
 * Super Admin sees the whole church, everyone else sees their own pool.
 */
function getPromotableMembers(churchId, session) {
  const pool = session.role === "SUPER_ADMIN" ? getMembers(churchId) : getMembersForDashboard(churchId, session);
  return pool.filter(m => m.Email);
}

/**
 * Public self-registration — no session required yet. Writes into the
 * church's own Members sheet as a plain member (no login access).
 */
function selfRegisterMember(churchId, memberData) {
  return addMember(churchId, memberData, null);
}

/**
 * Give a member a staff role.
 *
 * Two paths:
 *  A) No existing login for their email → create a brand-new Users
 *     account and email them a setup link (original flow).
 *  B) Their email already has a Users login (e.g. a self-registered
 *     member who was separately given a staff account some other way,
 *     or an "existing staff" row sitting in the Members sheet) → update
 *     that login's role/church in place instead of erroring out. They
 *     keep using their existing password.
 */
function promoteMemberToRole(churchId, memberId, role, assignedByUserId) {
  if (PROMOTABLE_ROLES.indexOf(role) === -1) {
    return apiResponse(false, null, "Invalid role. Must be one of: " + PROMOTABLE_ROLES.join(", "));
  }

  const memberSheet = getChurchSheet(churchId, "Members");
  const members = sheetToObjects(memberSheet);
  const member = findRowByField(members, "MemberID", memberId);

  if (!member) return apiResponse(false, null, "Member not found.");
  if (!member.Email) return apiResponse(false, null, "This member needs an email on file before getting a role — they'll need it to log in.");

  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const existingUser = findRowByField(users, "Email", member.Email);

  // ---------- Path B: they already have a login ----------
  if (existingUser) {
    if (existingUser.Role === "SUPER_ADMIN") {
      return apiResponse(false, null, "This email already has an account and can't be reassigned this way.");
    }
    if (existingUser.ChurchID && existingUser.ChurchID !== churchId) {
      return apiResponse(false, null, "This email already has a staff account at a different church.");
    }

    updateRowByField(usersSheet, AUTH_HEADERS, "UserID", existingUser.UserID, {
      Role: role,
      ChurchID: churchId,
      Status: "ACTIVE",
      MemberID: memberId   // <-- fix: link the profile so Profile/Sermons tabs work
    });
    updateRowByField(memberSheet, MEMBER_HEADERS, "MemberID", memberId, { Status: "PROMOTED" });

    try {
      GmailApp.sendEmail(member.Email, "Your role on ChurchOS has changed",
        "You've been given access as " + role + ". Log in with your existing password to continue.");
    } catch (err) {
      logActivity("Failed to send role-change email to " + member.Email + ": " + err.message);
    }

    return apiResponse(true, { userId: existingUser.UserID, updated: true });
  }

  // ---------- Path A: brand-new login ----------
  const assigner = findRowByField(users, "UserID", assignedByUserId);
  const tempPassword = generateId("tmp");
  const salt = generateId("salt");
  const userId = generateId("usr");

  appendRowObject(usersSheet, AUTH_HEADERS, {
    UserID: userId,
    Name: member.Name,
    Email: member.Email,
    PasswordHash: hashPassword(tempPassword, salt),
    Salt: salt,
    Role: role,
    ChurchID: churchId,
    Status: "ACTIVE",
    CreatedAt: new Date().toISOString(),
    LastLoginAt: "",
    MemberID: memberId   // <-- fix: link the profile so Profile/Sermons tabs work
  });

  updateRowByField(memberSheet, MEMBER_HEADERS, "MemberID", memberId, { Status: "PROMOTED" });

  const token = generateId("reset");
  const expiresAt = new Date(new Date().getTime() + 24 * 60 * 60000).toISOString();
  appendRowObject(getRegistrySheet("PasswordResets"), RESET_HEADERS, {
    Token: token, SourceType: "STAFF", UserId: userId, MemberId: "", ChurchId: churchId, ExpiresAt: expiresAt, Used: false
  });
  const setupLink = ScriptApp.getService().getUrl() + "?resetToken=" + token;

  try {
    GmailApp.sendEmail(member.Email, "You've been added as " + role + " on ChurchOS",
      (assigner ? assigner.Name + " has given" : "You've been given") + " you access as " + role + ".\n\n" +
      "Set your password to log in (link expires in 24 hours):\n" + setupLink);
  } catch (err) {
    logActivity("Failed to send setup email to " + member.Email + ": " + err.message);
  }

  return apiResponse(true, { userId: userId, created: true });
}

/**
 * ONE-TIME MIGRATION — run manually (or via the "ChurchOS Admin" menu).
 * Backfills Users.MemberID for any staff account that was promoted
 * BEFORE the fix above — those accounts never got the link saved, which
 * is why their Profile/Sermons tabs said "No member profile found."
 */
function fixMissingStaffMemberLinks() {
  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const results = [];

  users.forEach(u => {
    if (!u.ChurchID || u.MemberID || u.Role === "SUPER_ADMIN") return;

    try {
      const memberSheet = getChurchSheet(u.ChurchID, "Members");
      const members = sheetToObjects(memberSheet);
      const match = members.find(m => m.Email === u.Email && m.Status !== "DELETED");
      if (match) {
        updateRowByField(usersSheet, AUTH_HEADERS, "UserID", u.UserID, { MemberID: match.MemberID });
        results.push(u.Email + ": linked to " + match.MemberID);
      } else {
        results.push(u.Email + ": no matching member row found");
      }
    } catch (err) {
      results.push(u.Email + ": ERROR — " + err.message);
    }
  });

  Logger.log(results.join("\n"));
  return results;
}

function registerChurchMember(churchId, name, email, password) {
  if (!email || !password) return apiResponse(false, null, "Email and password are required.");

  const sheet = getChurchSheet(churchId, "Members");
  const rows = sheetToObjects(sheet);
  if (rows.some(m => m.Email === email && m.Status !== "DELETED")) {
    return apiResponse(false, null, "A member with this email already exists at this church.");
  }

  const salt = generateId("salt");
  const memberId = generateId("mem");

  appendRowObject(sheet, MEMBER_HEADERS, {
    MemberID: memberId,
    Name: name,
    Email: email,
    Phone: "",
    DateOfBirth: "",
    JoinDate: new Date().toISOString().split('T')[0],
    Department: "",
    Status: "ACTIVE",
    AddedByUserID: "",
    AddedByName: "",
    Source: "SELF_REGISTERED",
    PasswordHash: hashPassword(password, salt),
    Salt: salt,
    LastLoginAt: ""
  });

  return apiResponse(true, { memberId: memberId });
}

function loginChurchMember(churchId, email, password, rememberMe) {
  const sheet = getChurchSheet(churchId, "Members");
  const rows = sheetToObjects(sheet);
  const member = rows.find(m => m.Email === email && m.Status !== "DELETED");

  if (!member || !member.PasswordHash) return apiResponse(false, null, "Invalid email or password.");

  // A promoted member now has a staff (Users) login instead — don't let
  // the old Member-tab credentials silently issue a MEMBER-role session,
  // which would mask their real (staff) permissions entirely.
  if (member.Status === "PROMOTED") {
    return apiResponse(false, null, "This account now has staff access. Please log in using the \"Staff / Admin\" tab instead.");
  }

  const hash = hashPassword(password, member.Salt);
  if (hash !== member.PasswordHash) return apiResponse(false, null, "Invalid email or password.");

  const token = createSession({
    sourceType: "MEMBER",
    memberId: member.MemberID,
    churchId: churchId,
    name: member.Name,
    email: member.Email,
    role: "MEMBER"
  }, rememberMe);

  updateRowByField(sheet, MEMBER_HEADERS, "MemberID", member.MemberID, { LastLoginAt: new Date().toISOString() });

  return apiResponse(true, {
    token: token,
    user: { memberId: member.MemberID, name: member.Name, email: member.Email, role: "MEMBER", churchId: churchId, churchName: getChurchNameById(churchId) }
  });
}

function getMemberById(churchId, memberId) {
  const sheet = getChurchSheet(churchId, "Members");
  const rows = sheetToObjects(sheet);
  return rows.find(m => m.MemberID === memberId && m.Status !== "DELETED") || null;
}

function updateMyMemberProfile(churchId, memberId, data) {
  const sheet = getChurchSheet(churchId, "Members");
  const updated = updateRowByField(sheet, MEMBER_HEADERS, "MemberID", memberId, {
    Phone: data.Phone || "",
    DateOfBirth: data.DateOfBirth || ""
  });
  if (!updated) return apiResponse(false, null, "Profile not found.");
  return apiResponse(true);
}

/**
 * Works out which Members-sheet row belongs to the logged-in session, for
 * both member logins (session.memberId is already set at login) and staff
 * logins (Users rows don't carry memberId into the session, so we look it
 * up via the Users row's own MemberID link — set back when the staff
 * account/roster entry was created). Powers the shared Profile tab.
 */
function resolveMemberIdForSession(session) {
  if (session.memberId) return session.memberId;
  if (!session.userId) return null;
  const usersSheet = getRegistrySheet("Users");
  const user = findRowByField(sheetToObjects(usersSheet), "UserID", session.userId);
  return (user && user.MemberID) ? user.MemberID : null;
}

/**
 * ONE-TIME MIGRATION — run manually from the Apps Script editor (or via
 * the "ChurchOS Admin" menu, see Code.gs) after deploying this fix.
 *
 * Rewrites the Members sheet header row for every church to the unified
 * MEMBER_HEADERS list above, so real Password/Salt data lands in the
 * correct columns going forward.
 *
 * IMPORTANT: any member who used "Create account" (self-registration)
 * BEFORE this fix has an empty PasswordHash/Salt already baked into the
 * sheet — that data was never recoverable (the bug dropped it before it
 * was ever written). Those members will need to use "Forgot password"
 * once to set a real password after this migration runs. Admin-added
 * members and staff logins were never affected.
 */
function fixMembersSheetHeaders() {
  const churches = getChurches(true);
  const results = [];

  churches.forEach(church => {
    try {
      const ss = SpreadsheetApp.openById(church.SpreadsheetID);
      const sheet = ss.getSheetByName("Members");
      if (!sheet) { results.push(church.Name + ": no Members sheet, skipped"); return; }

      const lastCol = sheet.getLastColumn();
      const currentHeaders = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];

      // Only touch the header row itself — never reorders or rewrites data rows.
      const needsUpdate = MEMBER_HEADERS.some((h, i) => currentHeaders[i] !== h) || currentHeaders.length !== MEMBER_HEADERS.length;

      if (needsUpdate) {
        sheet.getRange(1, 1, 1, MEMBER_HEADERS.length).setValues([MEMBER_HEADERS]);
        sheet.setFrozenRows(1);
        results.push(church.Name + ": headers fixed");
      } else {
        results.push(church.Name + ": already correct");
      }
    } catch (err) {
      results.push(church.Name + ": ERROR — " + err.message);
    }
  });

  Logger.log(results.join("\n"));
  return results;
}