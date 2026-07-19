const SERMON_HEADERS = ["SermonID", "Title", "ServiceDate", "Content", "DefaultTranslation", "PostedByUserID", "PostedByName", "PostedAt", "Status"];

function createSermon(churchId, data, postedBy) {
  if (!data.Title || !data.Title.trim()) return apiResponse(false, null, "Sermon title is required.");
  if (!data.ServiceDate) return apiResponse(false, null, "Service date is required.");

  const sheet = getOrInitChurchSheet(churchId, "Sermons", SERMON_HEADERS);
  const sermonId = generateId("srm");

  appendRowObject(sheet, SERMON_HEADERS, {
    SermonID: sermonId,
    Title: data.Title.trim(),
    ServiceDate: data.ServiceDate,
    Content: data.Content || "",
    DefaultTranslation: data.DefaultTranslation || "KJV",
    PostedByUserID: postedBy ? postedBy.userId : "",
    PostedByName: postedBy ? postedBy.name : "",
    PostedAt: new Date().toISOString(),
    Status: "ACTIVE"
  });

  return apiResponse(true, { sermonId: sermonId });
}

function updateSermon(churchId, sermonId, data) {
  const sheet = getOrInitChurchSheet(churchId, "Sermons", SERMON_HEADERS);
  const updates = {};

  if (data.Title !== undefined) {
    if (!data.Title.trim()) return apiResponse(false, null, "Sermon title can't be empty.");
    updates.Title = data.Title.trim();
  }
  if (data.ServiceDate !== undefined) updates.ServiceDate = data.ServiceDate;
  if (data.Content !== undefined) updates.Content = data.Content;
  if (data.DefaultTranslation !== undefined) updates.DefaultTranslation = data.DefaultTranslation;

  const updated = updateRowByField(sheet, SERMON_HEADERS, "SermonID", sermonId, updates);
  if (!updated) return apiResponse(false, null, "Sermon not found.");
  return apiResponse(true);
}

function deleteSermon(churchId, sermonId) {
  const sheet = getOrInitChurchSheet(churchId, "Sermons", SERMON_HEADERS);
  const updated = updateRowByField(sheet, SERMON_HEADERS, "SermonID", sermonId, { Status: "DELETED" });
  if (!updated) return apiResponse(false, null, "Sermon not found.");
  return apiResponse(true);
}

/**
 * Every sermon note, most recent service date first — but a sermon stays
 * invisible to everyone except the person who posted it until 9:00 AM
 * (script timezone) on its own ServiceDate. The poster can always see
 * their own sermon regardless of time. Compared as "yyyy-MM-dd'T'HH:mm"
 * strings (not Date objects) so this can't drift due to timezone parsing
 * quirks between the sheet's stored date and the server clock.
 */
function getSermons(churchId, viewerUserId) {
  const sheet = getOrInitChurchSheet(churchId, "Sermons", SERMON_HEADERS);
  const all = sheetToObjects(sheet).filter(function (s) { return s.Status !== "DELETED"; });

  const tz = Session.getScriptTimeZone();
  const nowKey = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm");

  const visible = all.filter(function (s) {
    if (viewerUserId && s.PostedByUserID === viewerUserId) return true; // poster always sees their own
    if (!s.ServiceDate) return true; // no date on file — fail open rather than hide forever
    const releaseKey = s.ServiceDate + "T09:00";
    return nowKey >= releaseKey;
  });

  return visible.sort(function (a, b) { return b.ServiceDate.localeCompare(a.ServiceDate); });
}