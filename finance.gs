const CONTRIBUTION_HEADERS = ["ContributionID", "MemberID", "MemberName", "Type", "Amount", "Date", "Notes", "Status"];
const CONTRIBUTION_TYPES = ["Tithe", "Offering", "Thanksgiving", "Building Fund", "Project", "Donation", "Other"];

function recordContribution(churchId, data) {
  if (!data.Type || CONTRIBUTION_TYPES.indexOf(data.Type) === -1) {
    return apiResponse(false, null, "A valid contribution type is required.");
  }
  const amount = parseFloat(data.Amount);
  if (isNaN(amount) || amount <= 0) {
    return apiResponse(false, null, "Amount must be a positive number.");
  }
  if (!data.Date) {
    return apiResponse(false, null, "Date is required.");
  }

  const sheet = getOrInitChurchSheet(churchId, "Contributions", CONTRIBUTION_HEADERS);
  const contributionId = generateId("con");

  let memberName = "Cash / Anonymous";
  if (data.MemberID) {
    const member = getMemberById(churchId, data.MemberID);
    if (member) memberName = member.Name;
  }

  appendRowObject(sheet, CONTRIBUTION_HEADERS, {
    ContributionID: contributionId,
    MemberID: data.MemberID || "",
    MemberName: memberName,
    Type: data.Type,
    Amount: amount,
    Date: data.Date,
    Notes: data.Notes || "",
    Status: "ACTIVE"
  });

  return apiResponse(true, { contributionId: contributionId });
}

function getContributions(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "Contributions", CONTRIBUTION_HEADERS);
  return sheetToObjects(sheet)
    .filter(c => c.Status !== "DELETED")
    .sort((a, b) => b.Date.localeCompare(a.Date));
}

function updateContribution(churchId, contributionId, data) {
  const sheet = getOrInitChurchSheet(churchId, "Contributions", CONTRIBUTION_HEADERS);
  const updates = {};
  if (data.Type) updates.Type = data.Type;
  if (data.Amount !== undefined) updates.Amount = parseFloat(data.Amount);
  if (data.Date) updates.Date = data.Date;
  if (data.Notes !== undefined) updates.Notes = data.Notes;

  const updated = updateRowByField(sheet, CONTRIBUTION_HEADERS, "ContributionID", contributionId, updates);
  if (!updated) return apiResponse(false, null, "Contribution not found.");
  return apiResponse(true);
}

function deleteContribution(churchId, contributionId) {
  const sheet = getOrInitChurchSheet(churchId, "Contributions", CONTRIBUTION_HEADERS);
  const updated = updateRowByField(sheet, CONTRIBUTION_HEADERS, "ContributionID", contributionId, { Status: "DELETED" });
  if (!updated) return apiResponse(false, null, "Contribution not found.");
  return apiResponse(true);
}

// Current calendar week (Sunday–Saturday), in the script's timezone.
// Returned as yyyy-MM-dd strings so it can be compared directly against
// the Date string stored on each contribution row.
function getCurrentWeekRange() {
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0 = Sunday
  const start = new Date(now);
  start.setDate(now.getDate() - dayOfWeek);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return {
    start: Utilities.formatDate(start, tz, "yyyy-MM-dd"),
    end: Utilities.formatDate(end, tz, "yyyy-MM-dd")
  };
}

// Current-year monthly totals + type breakdown + this-week/this-month totals, for the Finance dashboard/chart
function getFinanceSummary(churchId) {
  const contributions = getContributions(churchId);
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const weekRange = getCurrentWeekRange();

  const monthlyTotals = new Array(12).fill(0);
  const typeBreakdown = {};
  let yearTotal = 0;
  let thisMonthTotal = 0;
  let thisWeekTotal = 0;

  contributions.forEach(c => {
    const amount = parseFloat(c.Amount) || 0;

    if (c.Date >= weekRange.start && c.Date <= weekRange.end) {
      thisWeekTotal += amount;
    }

    const d = new Date(c.Date);
    if (d.getFullYear() !== currentYear) return;

    monthlyTotals[d.getMonth()] += amount;
    yearTotal += amount;
    typeBreakdown[c.Type] = (typeBreakdown[c.Type] || 0) + amount;

    if (d.getMonth() === currentMonth) thisMonthTotal += amount;
  });

  return {
    monthlyTotals: monthlyTotals,
    typeBreakdown: typeBreakdown,
    yearTotal: yearTotal,
    thisMonthTotal: thisMonthTotal,
    thisWeekTotal: thisWeekTotal,
    weekRange: weekRange
  };
}

// Giving summary scoped to a single member — used by the Member
// dashboard, since members aren't permitted to view church-wide
// Finance (VIEW_FINANCE is empty for MEMBER).
function getMemberGivingSummary(churchId, memberId) {
  const contributions = getContributions(churchId).filter(function (c) { return c.MemberID === memberId; });
  const currentYear = new Date().getFullYear();
  const weekRange = getCurrentWeekRange();

  let yearTotal = 0;
  let weekTotal = 0;
  const records = contributions.map(function (c) {
    const d = new Date(c.Date);
    const amount = parseFloat(c.Amount) || 0;
    if (d.getFullYear() === currentYear) yearTotal += amount;
    if (c.Date >= weekRange.start && c.Date <= weekRange.end) weekTotal += amount;
    return { date: c.Date, type: c.Type, amount: amount };
  }).sort(function (a, b) { return b.date.localeCompare(a.date); });

  return { yearTotal: yearTotal, weekTotal: weekTotal, recent: records.slice(0, 10) };
}

// ---------- Church Account Details (shown to everyone on the Finance tab) ----------

function getChurchAccountDetails(churchId) {
  const sheet = getOrInitChurchSheet(churchId, "Settings", ["Key", "Value"]);
  const rows = sheetToObjects(sheet);
  const row = rows.find(r => r.Key === "ACCOUNT_DETAILS");
  if (!row || !row.Value) return { bankName: "", accountNumber: "", accountName: "", notes: "" };
  try {
    return JSON.parse(row.Value);
  } catch (e) {
    return { bankName: "", accountNumber: "", accountName: "", notes: "" };
  }
}

function updateChurchAccountDetails(churchId, data) {
  const sheet = getOrInitChurchSheet(churchId, "Settings", ["Key", "Value"]);
  const rows = sheetToObjects(sheet);
  const details = {
    bankName: (data.bankName || "").trim(),
    accountNumber: (data.accountNumber || "").trim(),
    accountName: (data.accountName || "").trim(),
    notes: (data.notes || "").trim()
  };

  const existing = rows.find(r => r.Key === "ACCOUNT_DETAILS");
  if (existing) {
    updateRowByField(sheet, ["Key", "Value"], "Key", "ACCOUNT_DETAILS", { Value: JSON.stringify(details) });
  } else {
    appendRowObject(sheet, ["Key", "Value"], { Key: "ACCOUNT_DETAILS", Value: JSON.stringify(details) });
  }
  return apiResponse(true);
}