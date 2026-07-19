const AUTH_HEADERS = ["UserID", "Name", "Email", "PasswordHash", "Salt", "Role", "ChurchID", "Status", "CreatedAt", "LastLoginAt", "MemberID"];

function hashPassword(password, salt) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, password + salt);
  return raw.map(b => (b < 0 ? b + 256 : b).toString(16).padStart(2, "0")).join("");
}

function registerUser(name, email, password, role, churchId) {
  const sheet = getRegistrySheet("Users");
  const rows = sheetToObjects(sheet);

  if (findRowByField(rows, "Email", email)) {
    return apiResponse(false, null, "A user with this email already exists.");
  }

  const salt = generateId("salt");
  const userId = generateId("usr");

  appendRowObject(sheet, AUTH_HEADERS, {
    UserID: userId,
    Name: name,
    Email: email,
    PasswordHash: hashPassword(password, salt),
    Salt: salt,
    Role: role || "PASTOR",
    ChurchID: churchId || "",
    Status: "ACTIVE",
    CreatedAt: new Date().toISOString(),
    LastLoginAt: ""
  });

  return apiResponse(true, { userId: userId });
}

function createStaffAccount(name, email, password, role, churchId) {
  const validRoles = ["PASTOR", "PASTOR_II", "SECRETARY", "TREASURER", "DEPARTMENT_LEADER"];
  if (validRoles.indexOf(role) === -1) return apiResponse(false, null, "Invalid staff role.");
  if (!churchId) return apiResponse(false, null, "A church must be selected.");

  const result = registerUser(name, email, password, role, churchId);
  if (!result.success) return result;

  // Also add them to the church's own roster so they appear alongside regular members
  try {
    const memberResult = addMember(churchId, { Name: name, Email: email });
    if (memberResult.success) {
      updateRowByField(getRegistrySheet("Users"), AUTH_HEADERS, "UserID", result.data.userId, { MemberID: memberResult.data.memberId });
    }
  } catch (err) {
    logActivity("Failed to create roster entry for staff " + email + ": " + err.message);
  }

  return result;
}

function loginUser(email, password, rememberMe) {
  const sheet = getRegistrySheet("Users");
  const rows = sheetToObjects(sheet);
  const user = findRowByField(rows, "Email", email);

  if (!user) return apiResponse(false, null, "Invalid email or password.");
  if (user.Status !== "ACTIVE") return apiResponse(false, null, "This account is not active.");

  const hash = hashPassword(password, user.Salt);
  if (hash !== user.PasswordHash) return apiResponse(false, null, "Invalid email or password.");

  const token = createSession({
    sourceType: "STAFF",
    userId: user.UserID,
    churchId: user.ChurchID,
    name: user.Name,
    email: user.Email,
    role: user.Role
  }, rememberMe);

  updateRowByField(sheet, AUTH_HEADERS, "UserID", user.UserID, { LastLoginAt: new Date().toISOString() });

  return apiResponse(true, {
    token: token,
    user: { userId: user.UserID, name: user.Name, email: user.Email, role: user.Role, churchId: user.ChurchID, churchName: getChurchNameById(user.ChurchID) }
  });
}

const SESSION_HEADERS = ["Token", "SourceType", "UserId", "ChurchId", "MemberId", "Name", "Email", "Role", "ExpiresAt", "CreatedAt"];

function createSession(identity, rememberMe) {
  const sheet = getRegistrySheet("Sessions");
  const token = generateId("sess");
  const durationMinutes = rememberMe ? 60 * 24 * 30 : CONFIG.SESSION_DURATION_MINUTES;
  const expiresAt = new Date(new Date().getTime() + durationMinutes * 60000).toISOString();

  appendRowObject(sheet, SESSION_HEADERS, {
    Token: token,
    SourceType: identity.sourceType,
    UserId: identity.userId || "",
    ChurchId: identity.churchId || "",
    MemberId: identity.memberId || "",
    Name: identity.name,
    Email: identity.email,
    Role: identity.role,
    ExpiresAt: expiresAt,
    CreatedAt: new Date().toISOString()
  });

  return token;
}

function validateSession(token) {
  if (!token) return null;
  const sheet = getRegistrySheet("Sessions");
  const rows = sheetToObjects(sheet);
  const session = findRowByField(rows, "Token", token);
  if (!session) return null;
  if (new Date(session.ExpiresAt) < new Date()) return null;

  return {
    userId: session.UserId || null,
    memberId: session.MemberId || null,
    churchId: session.ChurchId || "",
    name: session.Name,
    email: session.Email,
    role: session.Role,
    sourceType: session.SourceType
  };
}

function logoutUser(token) {
  const sheet = getRegistrySheet("Sessions");
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === token) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
  return apiResponse(true);
}

function userHasPermission(role, permissionKey) {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);
  return rows.some(r => r.Role === role && r.PermissionKey === permissionKey);
}

const RESET_HEADERS = ["Token", "SourceType", "UserId", "MemberId", "ChurchId", "ExpiresAt", "Used"];

function requestPasswordReset(email) {
  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const user = findRowByField(users, "Email", email);

  if (!user) return apiResponse(true); // don't leak which emails exist

  const token = generateId("reset");
  const expiresAt = new Date(new Date().getTime() + 30 * 60000).toISOString();
  appendRowObject(getRegistrySheet("PasswordResets"), RESET_HEADERS, {
    Token: token, SourceType: "STAFF", UserId: user.UserID, MemberId: "", ChurchId: user.ChurchID, ExpiresAt: expiresAt, Used: false
  });

  sendResetEmail(email, token);
  return apiResponse(true);
}

function requestMemberPasswordReset(churchId, email) {
  const sheet = getChurchSheet(churchId, "Members");
  const rows = sheetToObjects(sheet);
  const member = rows.find(m => m.Email === email && m.Status !== "DELETED");

  if (!member || !member.PasswordHash) return apiResponse(true); // don't leak which emails exist

  const token = generateId("reset");
  const expiresAt = new Date(new Date().getTime() + 30 * 60000).toISOString();
  appendRowObject(getRegistrySheet("PasswordResets"), RESET_HEADERS, {
    Token: token, SourceType: "MEMBER", UserId: "", MemberId: member.MemberID, ChurchId: churchId, ExpiresAt: expiresAt, Used: false
  });

  sendResetEmail(email, token);
  return apiResponse(true);
}

function sendResetEmail(email, token) {
  const resetLink = ScriptApp.getService().getUrl() + "?resetToken=" + token;
  GmailApp.sendEmail(email, "Reset your ChurchOS password",
    "Click the link below to reset your password (expires in 30 minutes):\n\n" + resetLink);
}

function resetPassword(token, newPassword) {
  const sheet = getRegistrySheet("PasswordResets");
  const rows = sheetToObjects(sheet);
  const reset = findRowByField(rows, "Token", token);

  if (!reset) return apiResponse(false, null, "Invalid or expired reset link.");
  if (reset.Used) return apiResponse(false, null, "This reset link has already been used.");
  if (new Date(reset.ExpiresAt) < new Date()) return apiResponse(false, null, "This reset link has expired.");

  const salt = generateId("salt");
  const newHash = hashPassword(newPassword, salt);

  if (reset.SourceType === "MEMBER") {
    const membersSheet = getChurchSheet(reset.ChurchId, "Members");
    updateRowByField(membersSheet, MEMBER_HEADERS, "MemberID", reset.MemberId, { PasswordHash: newHash, Salt: salt });
  } else {
    const usersSheet = getRegistrySheet("Users");
    updateRowByField(usersSheet, AUTH_HEADERS, "UserID", reset.UserId, { PasswordHash: newHash, Salt: salt });
  }

  updateRowByField(sheet, RESET_HEADERS, "Token", token, { Used: true });
  return apiResponse(true);
}

const ROLE_LEVELS = {
  SUPER_ADMIN: 100,
  PASTOR: 80,
  PASTOR_II: 70,
  SECRETARY: 50,
  TREASURER: 50,
  DEPARTMENT_LEADER: 50,
  MEMBER: 0
};

// actor can manage target only if strictly senior, and never manages SUPER_ADMIN
function canManageRole(actorRole, targetRole) {
  if (targetRole === "SUPER_ADMIN") return false;
  return (ROLE_LEVELS[actorRole] || 0) > (ROLE_LEVELS[targetRole] || 0);
}

function loginMember(churchId, email, password, rememberMe) {
  const result = loginUser(email, password, rememberMe);
  if (!result.success) return result;
  if (result.data.user.churchId !== churchId) {
    return apiResponse(false, null, "This account isn't linked to that church.");
  }
  return result;
}

function requestMemberPasswordReset(churchId, email) {
  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const user = findRowByField(users, "Email", email);

  // Don't leak whether the email/church combo exists
  if (!user || user.ChurchID !== churchId) return apiResponse(true);

  return requestPasswordReset(email);
}

function addManageStaffPermission() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);
  ["SUPER_ADMIN", "PASTOR"].forEach(role => {
    if (!rows.some(r => r.Role === role && r.PermissionKey === "MANAGE_STAFF")) {
      sheet.appendRow([role, "MANAGE_STAFF"]);
    }
  });
}

function fixMemberAccessPermissions() {
  const sheet = getRegistrySheet("RolePermissions");
  const rows = sheetToObjects(sheet);
  ["TREASURER", "DEPARTMENT_LEADER"].forEach(role => {
    ["VIEW_MEMBERS", "EDIT_MEMBERS"].forEach(perm => {
      if (!rows.some(r => r.Role === role && r.PermissionKey === perm)) {
        sheet.appendRow([role, perm]);
      }
    });
  });
}

function apiCheckSession(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session invalid or expired.");
  return apiResponse(true, Object.assign({}, session, { churchName: getChurchNameById(session.churchId) }));
}
