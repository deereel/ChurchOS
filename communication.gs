const ANNOUNCEMENT_HEADERS = ["AnnouncementID", "Title", "Body", "PostedBy", "PostedAt", "Status"];
const PRAYER_REQUEST_HEADERS = ["RequestID", "MemberID", "MemberName", "Request", "Status", "SubmittedAt"];

// ---------- Announcements ----------

function postAnnouncement(churchId, title, body, postedByName, sendEmail) {
  if (!title || !title.trim()) return apiResponse(false, null, "Title is required.");
  if (!body || !body.trim()) return apiResponse(false, null, "Message body is required.");

  const sheet = getOrInitChurchSheet(churchId, "Announcements", ANNOUNCEMENT_HEADERS);
  const announcementId = generateId("ann");

  appendRowObject(sheet, ANNOUNCEMENT_HEADERS, {
    AnnouncementID: announcementId,
    Title: title,
    Body: body,
    PostedBy: postedByName,
    PostedAt: new Date().toISOString(),
    Status: "ACTIVE"
  });

  if (sendEmail) {
    emailAnnouncementToMembers(churchId, title, body);
  }

  return apiResponse(true, { announcementId: announcementId });
}

function emailAnnouncementToMembers(churchId, title, body) {
  const members = getMembers(churchId);
  members.forEach(m => {
    if (m.Email) {
      try {
        GmailApp.sendEmail(m.Email, title, body);
      } catch (err) {
        logActivity("Failed to email announcement to " + m.Email + ": " + err.message);
      }
    }
  });
}

function getAnnouncements(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "Announcements", ANNOUNCEMENT_HEADERS);
  return sheetToObjects(sheet)
    .filter(a => a.Status !== "DELETED")
    .sort((a, b) => b.PostedAt.localeCompare(a.PostedAt));
}

function deleteAnnouncement(churchId, announcementId) {
  const sheet = getOrInitChurchSheet(churchId, "Announcements", ANNOUNCEMENT_HEADERS);
  const updated = updateRowByField(sheet, ANNOUNCEMENT_HEADERS, "AnnouncementID", announcementId, { Status: "DELETED" });
  if (!updated) return apiResponse(false, null, "Announcement not found.");
  return apiResponse(true);
}

// ---------- Prayer Requests ----------

function submitPrayerRequest(churchId, memberId, requestText) {
  if (!requestText || !requestText.trim()) return apiResponse(false, null, "Please write your prayer request.");

  const sheet = getOrInitChurchSheet(churchId, "PrayerRequests", PRAYER_REQUEST_HEADERS);
  const requestId = generateId("pr");

  let memberName = "Unknown";
  if (memberId) {
    const member = getMemberById(churchId, memberId);
    if (member) memberName = member.Name;
  }

  appendRowObject(sheet, PRAYER_REQUEST_HEADERS, {
    RequestID: requestId,
    MemberID: memberId || "",
    MemberName: memberName,
    Request: requestText,
    Status: "PENDING",
    SubmittedAt: new Date().toISOString()
  });

  return apiResponse(true, { requestId: requestId });
}

function getPrayerRequests(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "PrayerRequests", PRAYER_REQUEST_HEADERS);
  return sheetToObjects(sheet).sort((a, b) => b.SubmittedAt.localeCompare(a.SubmittedAt));
}

function getMyPrayerRequests(churchId, memberId) {
  return getPrayerRequests(churchId).filter(r => r.MemberID === memberId);
}

function updatePrayerRequestStatus(churchId, requestId, status) {
  const validStatuses = ["PENDING", "PRAYED", "ANSWERED"];
  if (validStatuses.indexOf(status) === -1) return apiResponse(false, null, "Invalid status.");

  const sheet = getOrInitChurchSheet(churchId, "PrayerRequests", PRAYER_REQUEST_HEADERS);
  const updated = updateRowByField(sheet, PRAYER_REQUEST_HEADERS, "RequestID", requestId, { Status: status });
  if (!updated) return apiResponse(false, null, "Prayer request not found.");
  return apiResponse(true);
}
