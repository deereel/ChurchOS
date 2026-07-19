function doGet(e) {
  const template = HtmlService.createTemplateFromFile('index');
  template.resetToken = (e && e.parameter && e.parameter.resetToken) ? e.parameter.resetToken : '';

  return template
    .evaluate()
    .setTitle(CONFIG.APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Used inside HTML templates: <?!= include('navbar'); ?>
function include(filename) {
  return HtmlService
    .createTemplateFromFile(filename)
    .evaluate()
    .getContent();
}

// Run this ONCE manually from the Apps Script editor to attach the menu
// to the Registry spreadsheet. You only need to do this again if you
// ever delete/recreate the trigger.
function installAdminMenuTrigger() {
  ScriptApp.newTrigger('onOpen')
    .forSpreadsheet(CONFIG.REGISTRY_SPREADSHEET_ID)
    .onOpen()
    .create();
}

function onOpen(e) {
  const ui = SpreadsheetApp.getUi();

  ui.createMenu('ChurchOS Admin')
    .addSubMenu(ui.createMenu('Setup')
      .addItem('Initialize Database (run first)', 'menuInitializeDatabase')
      .addItem('Create Super Admin', 'menuCreateSuperAdmin'))
    .addSubMenu(ui.createMenu('Migrations')
      .addItem('Fix All Sheet Headers (safe to re-run anytime)', 'menuFixAllSheetHeaders')
      .addItem('Fix Members Sheet Headers (run once after this update)', 'menuFixMembersSheetHeaders')
      .addItem('Fix Attendance/Finance Permissions (run once after this update)', 'menuFixAttendanceFinancePermissions')
      .addItem('Fix Missing Staff Profile Links (run once after this update)', 'menuFixMissingStaffMemberLinks')
      .addItem('Fix Pastor Tier & Member Permissions (run once after this update)', 'menuFixPastorTierAndMemberPermissions')
      .addItem('Fix Automation Permissions (run once after this update)', 'menuFixAutomationPermissions')
      .addItem('Fix Run-Automation Permission for Secretary (run once after this update)', 'menuFixRunAutomationPermission')
      .addItem('Fix Event Permissions (run once after this update)', 'menuFixEventPermissions')
      .addItem('Let Secretary Manage Automation (run once after this update)', 'menuFixSecretaryManageAutomation'))
    .addSubMenu(ui.createMenu('Automation')
      .addItem('Install Daily Automation Trigger (run once)', 'menuInstallDailyAutomationTrigger')
      .addItem('Run All Automations Now (test)', 'menuRunAllAutomationsNow'))
    .addSubMenu(ui.createMenu('Cache')
      .addItem('Force Cache Refresh For All Users', 'menuBumpCacheVersion'))
    .addToUi();
}

function menuFixAllSheetHeaders() {
  const results = fixAllSheetHeaders();
  const changed = results.filter(function (r) { return r.indexOf('inserted') > -1 || r.indexOf('created') > -1; }).length;
  const needsReview = results.filter(function (r) { return r.indexOf('needs manual review') > -1; }).length;
  const errors = results.filter(function (r) { return r.indexOf('ERROR') > -1; }).length;

  SpreadsheetApp.getUi().alert(
    'Sheet Header Sync Complete\n\n' +
    'Sheets updated: ' + changed + '\n' +
    'Needs manual review: ' + needsReview + '\n' +
    'Errors: ' + errors + '\n\n' +
    'Full details were written to the Apps Script execution log ' +
    '(Apps Script editor → Executions, or View → Logs) — open that to see every sheet that was checked.'
  );
}

function menuFixMembersSheetHeaders() {
  const results = fixMembersSheetHeaders();
  SpreadsheetApp.getUi().alert('Done:\n\n' + results.join('\n'));
}

function menuFixAttendanceFinancePermissions() {
  fixAttendanceFinancePermissions();
  SpreadsheetApp.getUi().alert('Done — Secretary now owns Attendance CRUD, Treasurer now owns Finance CRUD, everyone else on staff can view both.');
}

function menuFixMissingStaffMemberLinks() {
  const results = fixMissingStaffMemberLinks();
  SpreadsheetApp.getUi().alert('Done:\n\n' + results.join('\n'));
}

function menuFixPastorTierAndMemberPermissions() {
  fixPastorTierAndMemberPermissions();
  SpreadsheetApp.getUi().alert('Done — Pastor II tier added. Pastor I and Secretary can add/edit members; only Pastor I can assign staff roles.');
}

function menuFixAutomationPermissions() {
  fixAutomationPermissions();
  SpreadsheetApp.getUi().alert('Done — every staff role can now view the Automation log; only Pastor (I) and Super Admin can manage settings or run automations manually.');
}

function menuFixRunAutomationPermission() {
  fixRunAutomationPermission();
  SpreadsheetApp.getUi().alert('Done — Secretary can now run automations manually. Only Pastor (I) and Super Admin can still change the automation settings.');
}

function menuFixEventPermissions() {
  fixEventPermissions();
  SpreadsheetApp.getUi().alert('Done — Pastor (I), Pastor II, Secretary, and Super Admin can now create/edit/delete events. Everyone else (including Members) can still view the calendar.');
}

function menuFixSecretaryManageAutomation() {
  fixSecretaryManageAutomation();
  SpreadsheetApp.getUi().alert('Done — Secretary can now change automation settings, not just run them.');
}

function menuInstallDailyAutomationTrigger() {
  installDailyAutomationTrigger();
  SpreadsheetApp.getUi().alert('Daily automation trigger installed — runDailyAutomations() will now run automatically once a day (around 6am).');
}

function menuRunAllAutomationsNow() {
  const summary = runDailyAutomations();
  SpreadsheetApp.getUi().alert(
    'Automations run for ' + summary.length + ' church(es).\n\n' +
    'Full details were written to the Apps Script execution log ' +
    '(Apps Script editor → Executions, or View → Logs).'
  );
}

function menuBumpCacheVersion() {
  const newVersion = bumpCacheVersion();
  SpreadsheetApp.getUi().alert(
    'Cache version bumped to ' + newVersion + '.\n\n' +
    'Every user will get fresh page templates and a cleared Bible cache the ' +
    'next time they open ChurchOS (or refresh the tab if they already have it open).'
  );
}

function menuInitializeDatabase() {
  initializeDatabase();
  SpreadsheetApp.getUi().alert('Database initialized — sheets and default role permissions are seeded.');
}

function menuCreateSuperAdmin() {
  const ui = SpreadsheetApp.getUi();

  const nameResp = ui.prompt('Create Super Admin', 'Full name:', ui.ButtonSet.OK_CANCEL);
  if (nameResp.getSelectedButton() !== ui.Button.OK) return;

  const emailResp = ui.prompt('Create Super Admin', 'Email:', ui.ButtonSet.OK_CANCEL);
  if (emailResp.getSelectedButton() !== ui.Button.OK) return;

  const passResp = ui.prompt('Create Super Admin', 'Password:', ui.ButtonSet.OK_CANCEL);
  if (passResp.getSelectedButton() !== ui.Button.OK) return;

  const name = nameResp.getResponseText().trim();
  const email = emailResp.getResponseText().trim();
  const password = passResp.getResponseText();

  if (!name || !email || !password) {
    ui.alert('All three fields are required.');
    return;
  }

  const result = registerUser(name, email, password, 'SUPER_ADMIN', '');
  ui.alert(result.success ? 'Super Admin created: ' + email : 'Error: ' + result.error);
}
