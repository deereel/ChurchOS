// Members no longer manage the roster from a "Members" tab of their own —
// that's replaced by Profile + Sermons for everyone below Super Admin.
const MEMBER_HIDDEN_PAGES = ['members', 'reports', 'settings', 'automation'];
const SUPER_ADMIN_ONLY_PAGES = ['settings'];
// Profile and Sermons are for every role EXCEPT Super Admin (who isn't tied to one church's roster/pulpit).
const SUPER_ADMIN_HIDDEN_PAGES = ['profile', 'sermons'];

function getAllPages(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");

  const pageFiles = [
    'page_dashboard', 'page_members', 'page_profile', 'page_sermons', 'page_attendance', 'page_finance',
    'page_bible', 'page_communication', 'page_automation', 'page_events', 'page_reports', 'page_settings'
  ];

  const pages = {};
  pageFiles.forEach(function (file) {
    const key = file.replace('page_', '');
    if (session.role === 'MEMBER' && MEMBER_HIDDEN_PAGES.indexOf(key) !== -1) return;
    if (SUPER_ADMIN_ONLY_PAGES.indexOf(key) !== -1 && session.role !== 'SUPER_ADMIN') return;
    if (SUPER_ADMIN_HIDDEN_PAGES.indexOf(key) !== -1 && session.role === 'SUPER_ADMIN') return;
    pages[key] = HtmlService.createHtmlOutputFromFile(file).getContent();
  });

  return apiResponse(true, pages);
}

function getDashboardStats(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");

  try {
    if (session.role === 'MEMBER') {
      const member = getMemberById(session.churchId, session.memberId);
      const profileComplete = !!(member && member.Phone && member.DateOfBirth);
      const upcomingEvents = session.churchId ? getUpcomingEventsCount(session.churchId) : 0;

      const attendanceSummary = session.memberId ? getMemberAttendanceSummary(session.churchId, session.memberId) : { thisMonthCount: 0 };
      const givingSummary = session.memberId ? getMemberGivingSummary(session.churchId, session.memberId) : { yearTotal: 0 };

      return apiResponse(true, {
        upcomingEvents: upcomingEvents,
        profileComplete: profileComplete,
        myAttendanceThisMonth: attendanceSummary.thisMonthCount,
        myGivingThisYear: givingSummary.yearTotal
      });
    }

    if (session.role === 'SUPER_ADMIN') {
      const churches = getChurches(true);
      const activeChurches = churches.filter(function (c) { return c.Status === 'ACTIVE'; });
      const suspendedChurches = churches.filter(function (c) { return c.Status === 'SUSPENDED'; });

      let totalMembers = 0;
      let totalStaff = 0;
      let totalUpcomingEvents = 0;
      activeChurches.forEach(function (c) {
        try {
          totalMembers += getMembers(c.ChurchID).length;
          totalStaff += getChurchStaff(c.ChurchID).length;
          totalUpcomingEvents += getUpcomingEventsCount(c.ChurchID);
        } catch (err) {
          // Skip a church whose spreadsheet can't be opened rather than
          // failing the whole dashboard for one bad record.
        }
      });

      return apiResponse(true, {
        isSuperAdminDashboard: true,
        totalChurches: activeChurches.length,
        suspendedChurches: suspendedChurches.length,
        totalMembers: totalMembers,
        totalStaff: totalStaff,
        totalUpcomingEvents: totalUpcomingEvents
      });
    }

    // Staff roles: Pastor, Pastor II, Secretary, Treasurer, Department Leader
    if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");

    const churchId = session.churchId;
    const members = getMembers(churchId);

    const todaysServices = getTodaysServices(churchId);
    const attendanceSheet = getOrInitChurchSheet(churchId, "Attendance", ATTENDANCE_HEADERS);
    const attendanceRows = sheetToObjects(attendanceSheet);
    const todaysServiceIds = todaysServices.map(function (s) { return s.ServiceID; });
    const presentToday = new Set(
      attendanceRows
        .filter(function (a) { return todaysServiceIds.indexOf(a.ServiceID) !== -1; })
        .map(function (a) { return a.MemberID; })
    ).size;

    const now = new Date();
    const monthKey = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM");
    const visitorsThisMonth = members.filter(function (m) {
      return m.JoinDate && m.JoinDate.substring(0, 7) === monthKey;
    }).length;

    const financeSummary = getFinanceSummary(churchId);

    return apiResponse(true, {
      isSuperAdminDashboard: false,
      members: members.length,
      attendanceToday: presentToday,
      visitorsThisMonth: visitorsThisMonth,
      upcomingEvents: getUpcomingEventsCount(churchId),
      givingThisMonth: financeSummary.thisMonthTotal,
      givingThisYear: financeSummary.yearTotal
    });
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetFullBibleBook(translationCode, bookName, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  try {
    return apiResponse(true, getFullBibleBook(translationCode, bookName));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}


// ---------- Events ----------

function apiGetEvents(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  try {
    return apiResponse(true, getEvents(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiCreateEvent(data, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_EVENTS")) return apiResponse(false, null, "No permission to create events.");
  return createEvent(churchId, data, { userId: session.userId, name: session.name });
}

function apiUpdateEvent(eventId, data, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_EVENTS")) return apiResponse(false, null, "No permission to edit events.");
  return updateEvent(churchId, eventId, data);
}

function apiDeleteEvent(eventId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_EVENTS")) return apiResponse(false, null, "No permission to delete events.");
  return deleteEvent(churchId, eventId);
}



// ---------- Auth (staff) ----------

function apiLogin(email, password, rememberMe) {
  return loginUser(email, password, rememberMe);
}

function apiLogout(token) {
  return logoutUser(token);
}

function apiCheckSession(token) {
  const session = validateSession(token);
  return session ? apiResponse(true, session) : apiResponse(false, null, "Session invalid or expired.");
}

function apiRequestPasswordReset(email) {
  return requestPasswordReset(email);
}

function apiResetPassword(token, newPassword) {
  return resetPassword(token, newPassword);
}

// ---------- Public ----------

function apiListChurchesPublic() {
  try {
    const churches = getChurches().map(c => ({ churchId: c.ChurchID, name: c.Name, denomination: c.Denomination || "Other" }));
    return apiResponse(true, churches);
  } catch (err) { return apiResponse(false, null, err.message); }
}

// ---------- Auth (church members) ----------

function apiRegister(name, email, password, churchId) {
  if (!churchId) return apiResponse(false, null, "Please select a church.");
  return registerChurchMember(churchId, name, email, password);
}

function apiLoginMember(churchId, email, password, rememberMe) {
  return loginChurchMember(churchId, email, password, rememberMe);
}

function apiRequestMemberPasswordReset(churchId, email) {
  return requestMemberPasswordReset(churchId, email);
}

// ---------- Church Administration (CRUD) ----------

function apiCreateChurch(name, token, denomination) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_CHURCH")) {
    return apiResponse(false, null, "You don't have permission to create a church.");
  }
  return createChurch(name, session.userId, denomination);
}

function apiGetChurches(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_CHURCH")) {
    return apiResponse(false, null, "You don't have permission to view churches.");
  }
  // includeDeleted=true so the admin view can show/restore soft-deleted churches
  return apiResponse(true, getChurches(true));
}

function apiUpdateChurch(churchId, data, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_CHURCH")) {
    return apiResponse(false, null, "You don't have permission to edit churches.");
  }
  return updateChurch(churchId, data);
}

function apiDeleteChurch(churchId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_CHURCH")) {
    return apiResponse(false, null, "You don't have permission to delete churches.");
  }
  return deleteChurch(churchId);
}

function apiCreateStaff(name, email, password, role, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_USERS")) {
    return apiResponse(false, null, "You don't have permission to add staff.");
  }
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  return createStaffAccount(name, email, password, role, churchId);
}

function apiGetChurchStaff(churchId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  return apiResponse(true, getChurchStaff(churchId));
}

// ---------- Members ----------

function apiGetMembers(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_MEMBERS")) return apiResponse(false, null, "No permission to view members.");

  try {
    return apiResponse(true, getMembersForDashboard(churchId, session));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiAddMember(memberData, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "EDIT_MEMBERS")) return apiResponse(false, null, "No permission to add members.");

  try {
    return addMember(churchId, memberData, { userId: session.userId, name: session.name });
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiSelfRegisterMember(churchId, memberData) {
  try {
    return selfRegisterMember(churchId, memberData);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetJoinableChurches() {
  try {
    const churches = getChurches().filter(c => c.Status === "ACTIVE");
    return apiResponse(true, churches.map(c => ({ churchId: c.ChurchID, name: c.Name, denomination: c.Denomination || "Other" })));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiAssignRole(memberId, role, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "ASSIGN_ROLES")) return apiResponse(false, null, "No permission to assign roles.");
  if (role === "SUPER_ADMIN") return apiResponse(false, null, "That role can't be assigned this way.");

  try {
    return promoteMemberToRole(churchId, memberId, role, session.userId);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetPromotableMembers(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "ASSIGN_ROLES")) return apiResponse(false, null, "No permission to assign roles.");

  try {
    return apiResponse(true, getPromotableMembers(churchId, session));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// apiGetStaff stays as-is (own-church-only, used by Pastor I) — Super Admin
// no longer calls this; it now uses apiGetChurchStaff(churchId, token) with
// an explicit church selector instead. See page_members.html below.
function apiGetStaff(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "ASSIGN_ROLES")) return apiResponse(false, null, "No permission to view staff.");

  try {
    return apiResponse(true, getChurchStaff(session.churchId).filter(s => s.role !== "SUPER_ADMIN"));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

/**
 * Read-only staff list for the Members page. Unlike apiGetStaff (which is
 * gated behind ASSIGN_ROLES so only Pastor/Super Admin can use it to power
 * the "Assign Role" picker), every staff member of the church — Secretary,
 * Treasurer, Department Leader, Pastor — can see who their colleagues are.
 * No CRUD lives behind this endpoint, so no extra permission check needed
 * beyond "you belong to this church."
 */
function apiGetChurchStaffView(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");

  try {
    return apiResponse(true, getChurchStaff(session.churchId).filter(s => s.role !== "SUPER_ADMIN"));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiUpdateMember(memberId, memberData, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "EDIT_MEMBERS")) return apiResponse(false, null, "No permission to edit members.");
  try {
    return updateMember(churchId, memberId, memberData);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiDeleteMember(memberId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "DELETE_MEMBERS")) return apiResponse(false, null, "No permission to delete members.");
  try {
    return deleteMember(churchId, memberId);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- My Profile ----------

function apiGetMyProfile(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const memberId = resolveMemberIdForSession(session);
  if (!memberId) return apiResponse(false, null, "No member profile found.");
  const member = getMemberById(session.churchId, memberId);
  if (!member) return apiResponse(false, null, "Member profile not found.");
  return apiResponse(true, member);
}

function apiUpdateMyProfile(data, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const memberId = resolveMemberIdForSession(session);
  if (!memberId) return apiResponse(false, null, "No member profile found.");
  return updateMyMemberProfile(session.churchId, memberId, data);
}

// ---------- My Attendance / My Giving (Member dashboard) ----------

function apiGetMyAttendance(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const memberId = resolveMemberIdForSession(session);
  if (!memberId) return apiResponse(false, null, "No member profile found.");
  try {
    return apiResponse(true, getMemberAttendanceSummary(session.churchId, memberId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetMyGiving(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const memberId = resolveMemberIdForSession(session);
  if (!memberId) return apiResponse(false, null, "No member profile found.");
  try {
    return apiResponse(true, getMemberGivingSummary(session.churchId, memberId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- Attendance ----------

function apiGetServiceTemplates(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_ATTENDANCE")) return apiResponse(false, null, "No permission to view attendance.");
  try {
    return apiResponse(true, getServiceTemplates(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiCreateServiceTemplate(name, dayOfWeek, time, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_ATTENDANCE")) return apiResponse(false, null, "No permission to manage services.");
  return createServiceTemplate(churchId, name, dayOfWeek, time);
}

function apiDeactivateServiceTemplate(templateId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_ATTENDANCE")) return apiResponse(false, null, "No permission to manage services.");
  return deactivateServiceTemplate(churchId, templateId);
}

function apiGetTodaysServices(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_ATTENDANCE")) return apiResponse(false, null, "No permission to view attendance.");
  try {
    return apiResponse(true, getTodaysServices(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiOpenServiceForDate(templateId, dateStr, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_ATTENDANCE")) return apiResponse(false, null, "No permission to manage attendance.");
  return openServiceForDate(churchId, templateId, dateStr);
}

function apiGetServiceAttendance(serviceId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_ATTENDANCE")) return apiResponse(false, null, "No permission to view attendance.");
  try {
    return apiResponse(true, getServiceAttendance(churchId, serviceId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiMarkAttendance(serviceId, memberId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_ATTENDANCE")) return apiResponse(false, null, "No permission to record attendance.");
  return markAttendance(churchId, serviceId, memberId);
}

function apiUnmarkAttendance(serviceId, memberId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_ATTENDANCE")) return apiResponse(false, null, "No permission to record attendance.");
  return unmarkAttendance(churchId, serviceId, memberId);
}

function apiGetAttendanceHistory(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_ATTENDANCE")) return apiResponse(false, null, "No permission to view attendance.");
  try {
    return apiResponse(true, getAttendanceHistory(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- Attendance Windows (self check-in) ----------

function apiOpenAttendanceWindow(serviceId, durationMinutes, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_ATTENDANCE")) return apiResponse(false, null, "No permission to open attendance.");
  try {
    return openAttendanceWindow(churchId, serviceId, durationMinutes, { userId: session.userId, name: session.name });
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetActiveAttendanceWindow(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(true, null);

  try {
    const active = getActiveAttendanceWindow(churchId);
    if (!active) return apiResponse(true, null);

    // Check membership + attendance status BEFORE anything is returned to
    // the client — the popup can only ever be told to show once we already
    // know the member hasn't checked in for this exact service.
    let alreadyMarked = false;
    const memberId = resolveMemberIdForSession(session);
    if (memberId) {
      const attendance = getServiceAttendance(churchId, active.ServiceID);
      alreadyMarked = attendance.some(function (a) { return a.MemberID === memberId; });
    }

    return apiResponse(true, {
      windowId: active.WindowID,
      serviceId: active.ServiceID,
      serviceName: active.ServiceName,
      expiresAt: active.ExpiresAt,
      alreadyMarked: alreadyMarked
    });
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetRecentAttendanceWindows(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_ATTENDANCE")) return apiResponse(false, null, "No permission to view attendance.");
  try {
    return apiResponse(true, getRecentAttendanceWindows(churchId, 10));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiSelfMarkAttendance(serviceId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const memberId = resolveMemberIdForSession(session);
  if (!memberId) return apiResponse(false, null, "No member profile found for your account.");
  try {
    return selfMarkAttendance(session.churchId, memberId, serviceId);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetTodaysServicesForMember(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  try {
    return apiResponse(true, getTodaysServices(session.churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- Finance ----------

function apiRecordContribution(data, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "EDIT_FINANCE")) return apiResponse(false, null, "No permission to record contributions.");
  return recordContribution(churchId, data);
}

function apiGetChurchAccountDetails(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  // No permission gate — every role (including MEMBER) can view these details.
  try {
    return apiResponse(true, getChurchAccountDetails(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiUpdateChurchAccountDetails(data, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "EDIT_FINANCE")) return apiResponse(false, null, "No permission to update account details.");
  try {
    return updateChurchAccountDetails(churchId, data);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetContributions(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_FINANCE")) return apiResponse(false, null, "No permission to view finance records.");
  try {
    return apiResponse(true, getContributions(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiUpdateContribution(contributionId, data, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "EDIT_FINANCE")) return apiResponse(false, null, "No permission to edit contributions.");
  return updateContribution(session.churchId, contributionId, data);
}

function apiDeleteContribution(contributionId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "EDIT_FINANCE")) return apiResponse(false, null, "No permission to delete contributions.");
  return deleteContribution(session.churchId, contributionId);
}

function apiGetFinanceSummary(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_FINANCE")) return apiResponse(false, null, "No permission to view finance summary.");
  try {
    return apiResponse(true, getFinanceSummary(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- Bible ----------

function apiGetBibleIndex(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  try {
    return apiResponse(true, getBibleIndex());
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetBibleChapter(translationCode, bookName, chapter, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  try {
    return apiResponse(true, getBibleChapter(translationCode, bookName, chapter));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiSearchBible(translationCode, query, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  try {
    return apiResponse(true, searchBible(translationCode, query));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiAddBibleNote(verseId, reference, noteText, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const ownerId = session.memberId || session.userId;
  return addBibleNote(session.churchId, ownerId, verseId, reference, noteText);
}

function apiGetBibleNotes(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const ownerId = session.memberId || session.userId;
  try {
    return apiResponse(true, getBibleNotes(session.churchId, ownerId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiDeleteBibleNote(noteId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const ownerId = session.memberId || session.userId;
  return deleteBibleNote(session.churchId, ownerId, noteId);
}

function apiSetBibleHighlight(verseId, reference, color, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const ownerId = session.memberId || session.userId;
  return setBibleHighlight(session.churchId, ownerId, verseId, reference, color);
}

function apiGetBibleHighlights(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const ownerId = session.memberId || session.userId;
  try {
    return apiResponse(true, getBibleHighlights(session.churchId, ownerId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiRemoveBibleHighlight(verseId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const ownerId = session.memberId || session.userId;
  return removeBibleHighlight(session.churchId, ownerId, verseId);
}

function apiToggleBibleBookmark(verseId, reference, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const ownerId = session.memberId || session.userId;
  return toggleBibleBookmark(session.churchId, ownerId, verseId, reference);
}

function apiGetBibleBookmarks(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const ownerId = session.memberId || session.userId;
  try {
    return apiResponse(true, getBibleBookmarks(session.churchId, ownerId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

// ---------- Communication ----------

function apiPostAnnouncement(title, body, sendEmail, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_COMMUNICATION")) return apiResponse(false, null, "No permission to post announcements.");
  return postAnnouncement(churchId, title, body, session.name, sendEmail);
}

function apiGetAnnouncements(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  try {
    return apiResponse(true, getAnnouncements(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiDeleteAnnouncement(announcementId, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_COMMUNICATION")) return apiResponse(false, null, "No permission to delete announcements.");
  return deleteAnnouncement(churchId, announcementId);
}

function apiSubmitPrayerRequest(requestText, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  const memberId = resolveMemberIdForSession(session);
  return submitPrayerRequest(session.churchId, memberId || "", requestText);
}

function apiGetPrayerRequests(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_COMMUNICATION")) return apiResponse(false, null, "No permission to view all prayer requests.");
  try {
    return apiResponse(true, getPrayerRequests(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiUpdatePrayerRequestStatus(requestId, status, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_COMMUNICATION")) return apiResponse(false, null, "No permission to update prayer requests.");
  return updatePrayerRequestStatus(churchId, requestId, status);
}

function apiGetMyPrayerRequests(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const memberId = resolveMemberIdForSession(session);
  if (!memberId) return apiResponse(false, null, "No member profile found.");
  try {
    return apiResponse(true, getMyPrayerRequests(session.churchId, memberId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}


// ---------- Sermons ----------

function apiGetSermons(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  try {
    return apiResponse(true, getSermons(session.churchId, session.userId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiCreateSermon(data, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!session.churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "UPLOAD_SERMON")) return apiResponse(false, null, "No permission to post sermons.");
  return createSermon(session.churchId, data, { userId: session.userId, name: session.name });
}

function apiUpdateSermon(sermonId, data, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "UPLOAD_SERMON")) return apiResponse(false, null, "No permission to edit sermons.");
  return updateSermon(session.churchId, sermonId, data);
}

function apiDeleteSermon(sermonId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "UPLOAD_SERMON")) return apiResponse(false, null, "No permission to delete sermons.");
  return deleteSermon(session.churchId, sermonId);
}


// ---------- Automation ----------

function apiGetAutomationSettings(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_AUTOMATION")) return apiResponse(false, null, "No permission to view automation settings.");
  try {
    return apiResponse(true, getAutomationSettings(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiUpdateAutomationSettings(settings, token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "MANAGE_AUTOMATION")) return apiResponse(false, null, "No permission to manage automations.");
  try {
    return updateAutomationSettings(churchId, settings);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetAutomationLog(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_AUTOMATION")) return apiResponse(false, null, "No permission to view the automation log.");
  try {
    return apiResponse(true, getAutomationLog(churchId, 100));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiRunAutomationsNow(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "RUN_AUTOMATION")) return apiResponse(false, null, "No permission to run automations.");
  try {
    return apiResponse(true, runAllAutomationsForChurch(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}


// ---------- Global User Management (Super Admin) ----------

/**
 * Every user in the registry, across all churches. Super Admin only —
 * this is the "Users" master list, separate from the per-church staff view.
 */
function apiGetAllUsers(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (session.role !== "SUPER_ADMIN") return apiResponse(false, null, "Only Super Admins can view all users.");

  try {
    const usersSheet = getRegistrySheet("Users");
    const churchNameById = {};
    getChurches(true).forEach(c => { churchNameById[c.ChurchID] = c.Name; });

    const users = sheetToObjects(usersSheet).map(u => ({
      userId: u.UserID,
      name: u.Name,
      email: u.Email,
      role: u.Role,
      status: u.Status,
      churchId: u.ChurchID || "",
      churchName: u.ChurchID ? (churchNameById[u.ChurchID] || "Unknown church") : "—",
      createdAt: u.CreatedAt,
      lastLoginAt: u.LastLoginAt
    }));

    return apiResponse(true, users);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

/**
 * Move a user to a different church (or unassign with an empty churchId).
 * Super Admin only, and never applies to another Super Admin account.
 */
function apiReassignUserChurch(targetUserId, newChurchId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (session.role !== "SUPER_ADMIN") return apiResponse(false, null, "Only Super Admins can reassign a user's church.");

  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const target = findRowByField(users, "UserID", targetUserId);
  if (!target) return apiResponse(false, null, "User not found.");
  if (target.Role === "SUPER_ADMIN") return apiResponse(false, null, "Super Admins aren't tied to a single church.");

  if (newChurchId) {
    const church = findRowByField(getChurches(true), "ChurchID", newChurchId);
    if (!church) return apiResponse(false, null, "Target church not found.");
  }

  updateRowByField(usersSheet, AUTH_HEADERS, "UserID", targetUserId, { ChurchID: newChurchId || "" });
  return apiResponse(true);
}

/**
 * Staff list scoped to who the caller is allowed to manage (CRUD),
 * excluding themselves and anyone equal/senior in rank.
 * Super Admin sees candidates across every church; anyone else is
 * scoped to their own church only.
 */
function apiGetManageableStaff(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_STAFF")) return apiResponse(false, null, "No permission to manage staff.");

  try {
    const usersSheet = getRegistrySheet("Users");
    const allUsers = sheetToObjects(usersSheet).filter(u => u.Status !== "DELETED");
    const pool = session.role === "SUPER_ADMIN" ? allUsers : allUsers.filter(u => u.ChurchID === session.churchId);

    const staff = pool
      .filter(u => u.UserID !== session.userId && canManageRole(session.role, u.Role))
      .map(u => ({ userId: u.UserID, name: u.Name, email: u.Email, role: u.Role, status: u.Status, churchId: u.ChurchID }));

    return apiResponse(true, staff);
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiUpdateStaffRole(targetUserId, newRole, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_STAFF")) return apiResponse(false, null, "No permission to manage staff.");

  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const target = findRowByField(users, "UserID", targetUserId);
  if (!target) return apiResponse(false, null, "Staff member not found.");
  if (session.role !== "SUPER_ADMIN" && target.ChurchID !== session.churchId) return apiResponse(false, null, "Staff member not found.");
  if (!canManageRole(session.role, target.Role)) return apiResponse(false, null, "You can't manage this user.");
  if (!canManageRole(session.role, newRole)) return apiResponse(false, null, "You can't assign that role.");

  updateRowByField(usersSheet, AUTH_HEADERS, "UserID", targetUserId, { Role: newRole });
  return apiResponse(true);
}

function apiSetStaffStatus(targetUserId, status, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_STAFF")) return apiResponse(false, null, "No permission to manage staff.");
  if (["ACTIVE", "SUSPENDED"].indexOf(status) === -1) return apiResponse(false, null, "Invalid status.");

  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const target = findRowByField(users, "UserID", targetUserId);
  if (!target) return apiResponse(false, null, "Staff member not found.");
  if (session.role !== "SUPER_ADMIN" && target.ChurchID !== session.churchId) return apiResponse(false, null, "Staff member not found.");
  if (!canManageRole(session.role, target.Role)) return apiResponse(false, null, "You can't manage this user.");

  updateRowByField(usersSheet, AUTH_HEADERS, "UserID", targetUserId, { Status: status });
  return apiResponse(true);
}

function apiDeleteStaff(targetUserId, token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  if (!userHasPermission(session.role, "MANAGE_STAFF")) return apiResponse(false, null, "No permission to manage staff.");

  const usersSheet = getRegistrySheet("Users");
  const users = sheetToObjects(usersSheet);
  const target = findRowByField(users, "UserID", targetUserId);
  if (!target) return apiResponse(false, null, "Staff member not found.");
  if (session.role !== "SUPER_ADMIN" && target.ChurchID !== session.churchId) return apiResponse(false, null, "Staff member not found.");
  if (!canManageRole(session.role, target.Role)) return apiResponse(false, null, "You can't manage this user.");

  // Soft delete — keeps history, frees up the email for reuse if you want that later
  updateRowByField(usersSheet, AUTH_HEADERS, "UserID", targetUserId, { Status: "DELETED" });
  return apiResponse(true);
}

// ---------- Reports ----------

function apiGetReportsData(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_REPORTS")) return apiResponse(false, null, "No permission to view reports.");
  try {
    return apiResponse(true, getFullReportData(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGenerateReportPdf(token, targetChurchId) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  const churchId = (session.role === "SUPER_ADMIN" && targetChurchId) ? targetChurchId : session.churchId;
  if (!churchId) return apiResponse(false, null, "You are not assigned to a church yet.");
  if (!userHasPermission(session.role, "VIEW_REPORTS")) return apiResponse(false, null, "No permission to generate reports.");
  try {
    return apiResponse(true, generateReportPdf(churchId));
  } catch (err) {
    return apiResponse(false, null, err.message);
  }
}

function apiGetCacheVersion(token) {
  const session = validateSession(token);
  if (!session) return apiResponse(false, null, "Session expired. Please log in again.");
  return apiResponse(true, getCacheVersion());
}