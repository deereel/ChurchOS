const EVENT_HEADERS = ["EventID", "Title", "Date", "Time", "Location", "Description", "Status", "CreatedByUserID", "CreatedByName", "CreatedAt"];

function createEvent(churchId, data, createdBy) {
  if (!data.Title || !data.Title.trim()) return apiResponse(false, null, "Event title is required.");
  if (!data.Date) return apiResponse(false, null, "Event date is required.");

  const sheet = getOrInitChurchSheet(churchId, "Events", EVENT_HEADERS);
  const eventId = generateId("evt");

  appendRowObject(sheet, EVENT_HEADERS, {
    EventID: eventId,
    Title: data.Title.trim(),
    Date: data.Date,
    Time: data.Time || "",
    Location: data.Location || "",
    Description: data.Description || "",
    Status: "ACTIVE",
    CreatedByUserID: createdBy ? createdBy.userId : "",
    CreatedByName: createdBy ? createdBy.name : "",
    CreatedAt: new Date().toISOString()
  });

  return apiResponse(true, { eventId: eventId });
}

function updateEvent(churchId, eventId, data) {
  const sheet = getOrInitChurchSheet(churchId, "Events", EVENT_HEADERS);
  const updates = {};

  if (data.Title !== undefined) {
    if (!data.Title.trim()) return apiResponse(false, null, "Event title can't be empty.");
    updates.Title = data.Title.trim();
  }
  if (data.Date !== undefined) updates.Date = data.Date;
  if (data.Time !== undefined) updates.Time = data.Time;
  if (data.Location !== undefined) updates.Location = data.Location;
  if (data.Description !== undefined) updates.Description = data.Description;

  const updated = updateRowByField(sheet, EVENT_HEADERS, "EventID", eventId, updates);
  if (!updated) return apiResponse(false, null, "Event not found.");
  return apiResponse(true);
}

function deleteEvent(churchId, eventId) {
  const sheet = getOrInitChurchSheet(churchId, "Events", EVENT_HEADERS);
  const updated = updateRowByField(sheet, EVENT_HEADERS, "EventID", eventId, { Status: "DELETED" });
  if (!updated) return apiResponse(false, null, "Event not found.");
  return apiResponse(true);
}

function getEvents(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "Events", EVENT_HEADERS);
  return sheetToObjects(sheet)
    .filter(function (e) { return e.Status !== "DELETED"; })
    .sort(function (a, b) { return a.Date.localeCompare(b.Date); });
}

function getUpcomingEvents(churchId, limit) {
  const todayStr = new Date().toISOString().split('T')[0];
  const upcoming = getEvents(churchId).filter(function (e) { return e.Date >= todayStr; });
  return limit ? upcoming.slice(0, limit) : upcoming;
}

function getUpcomingEventsCount(churchId) {
  return getUpcomingEvents(churchId).length;
}
