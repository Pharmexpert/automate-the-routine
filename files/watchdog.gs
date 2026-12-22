/**
 * Watchdog, companion script for Chapter 16 of
 * "Automate the Routine with AI, Keep the Life".
 *
 * What it does:     once a day it reads the Systems sheet of your Work Ledger and
 *                   sends ONE email, to you, when a system is silent.
 *                   On Mondays it writes even when all is well, so that you
 *                   notice if the Watchdog itself has died.
 * What it may not:  write to anyone else, change your data, or restart a system.
 * To pause it:      type STOP in Systems!B2.
 */
var FIRST = 5;

/* ---------- plain logic ---------- */
function dayNo(d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }

/** rows: [name, every, last, value, failed]. Returns the lines worth reading. */
function findTrouble(rows, today, grace) {
  var out = [];
  rows.forEach(function (r) {
    var name = String(r[0] || '').trim();
    if (!name) return;
    if (!(r[2] instanceof Date)) { out.push(name + ': no proof that it ever ran'); return; }
    var every = Number(r[1]), age = dayNo(today) - dayNo(r[2]);
    if (!(every > 0) || age < 0) { out.push(name + ': check the date or the number of days'); return; }
    if (age > every + grace) { out.push(name + ': silent for ' + age + ' days, should run every ' + every); return; }
    if (r[3] === '' || r[3] === null || r[3] === undefined) { out.push(name + ': ran, but wrote no value'); return; }
    if (String(r[4]).toLowerCase() === 'yes') out.push(name + ': reported a failure');
  });
  return out;
}

/* ---------- Google part ---------- */
function watchdog() {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Systems');
  if (String(sheet.getRange('B2').getValue()).toUpperCase() === 'STOP') return 'paused';
  var today = new Date(), n = sheet.getLastRow() - FIRST + 1;
  var rows = n > 0 ? sheet.getRange(FIRST, 1, n, 5).getValues() : [];
  var trouble = findTrouble(rows, today, Number(sheet.getRange('D2').getValue()) || 0);
  if (!trouble.length && today.getDay() !== 1) return 'quiet';
  var me = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(me, trouble.length ? 'Watchdog: ' + trouble.length + ' to look at' : 'Watchdog: all systems ran',
    (trouble.length ? trouble.join('\n') : 'Nothing is silent. I write every Monday so that you know I am alive.') +
    '\n\nTo pause me, type STOP in Systems!B2.');
  return trouble.length ? 'warned' : 'monday';
}

function installWatchdog() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'watchdog') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('watchdog').timeBased().everyDays(1).atHour(7).create();
}
