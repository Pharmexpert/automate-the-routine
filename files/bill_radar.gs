/**
 * Bill Radar and Subscription Alarm
 * Companion script for "Automate the Routine with AI, Keep the Life", Chapter 17.
 *
 * What it may do:   read this spreadsheet, write to it, and add, change or delete
 *                   the calendar events that it created itself.
 * What it may not:  pay, send email, read email, or call an AI service.
 * To stop it:       type OFF in Bills!C3.
 */
var FIRST_ROW = 6;
var COL = {ADDED: 1, PAYEE: 2, AMOUNT: 3, CURRENCY: 4, DUE: 5, LAST4: 6,
           SEEN: 9, PAID: 10, EVENT: 13};

/* ---------- Plain logic: no Google services below this line ---------- */

/** Turns one line of AI output into a bill. Anything doubtful becomes a problem, never a guess. */
function parseBillLine(line) {
  var parts = String(line).trim().split('|').map(function (p) { return p.trim(); });
  if (parts.length !== 5) return {ok: false, problems: ['expected 5 fields, got ' + parts.length]};
  var problems = [];
  var bill = {payee: parts[0], amount: null, currency: parts[2].toUpperCase(), due: null, last4: parts[4]};
  if (!bill.payee || /^CHECK$/i.test(bill.payee)) problems.push('payee');
  if (/^\d+(\.\d{1,2})?$/.test(parts[1]) && Number(parts[1]) > 0) bill.amount = Number(parts[1]);
  else problems.push('amount');
  if (!/^[A-Z]{3}$/.test(bill.currency)) problems.push('currency');
  bill.due = parseDay(parts[3]);
  if (!bill.due) problems.push('due date');
  if (!/^[0-9A-Z]{4}$/i.test(bill.last4)) problems.push('last 4');
  return {ok: problems.length === 0, problems: problems, bill: bill};
}

/** Accepts only real dates written YYYY-MM-DD. */
function parseDay(text) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text).trim());
  if (!m) return null;
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return (d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])) ? d : null;
}

/** Compares a new bill with the earlier ones. The first matching warning wins. */
function checkBill(bill, earlier, limit) {
  var same = earlier.filter(function (b) { return key(b.payee) === key(bill.payee); });
  if (!same.length) return 'NEW PAYEE';
  var twin = same.some(function (b) {
    return b.amount === bill.amount && b.due && bill.due && dayNumber(b.due) === dayNumber(bill.due);
  });
  var last = same[same.length - 1];
  // The account comes first: a second copy of a real bill with a new account is the classic trick.
  if (String(last.last4) !== String(bill.last4)) return 'STOP: account changed';
  if (twin) return 'DUPLICATE?';
  if (last.currency !== bill.currency) return 'LOOK: currency changed';
  if (Math.abs(bill.amount - last.amount) > limit * last.amount) return 'LOOK: amount changed';
  return 'ok';
}

/** Regular payees with no bill this month, more than graceDays after the usual day. */
function findMissing(bills, today, graceDays) {
  var byPayee = {};
  bills.filter(function (b) { return !/^STOP/.test(b.check || ''); }).forEach(function (b) { (byPayee[key(b.payee)] = byPayee[key(b.payee)] || []).push(b); });
  return Object.keys(byPayee).filter(function (k) {
    var added = byPayee[k].map(function (b) { return dayNumber(b.added); }).sort(function (a, b) { return a - b; });
    if (added.length < 3) return false;
    var gaps = added.slice(1).map(function (d, i) { return d - added[i]; });
    var gap = median(gaps);
    if (gap < 20 || gap > 100) return false;
    return dayNumber(today) > added[added.length - 1] + gap + graceDays;
  }).map(function (k) { return byPayee[k][0].payee; });
}

/** Finds repeating payments in a bank export. rows: [{date, text, amount}], amount positive for money out. */
function findRecurring(rows, today) {
  var groups = {};
  rows.filter(function (r) { return r.amount > 0; }).forEach(function (r) {
    var k = merchantKey(r.text);
    (groups[k] = groups[k] || []).push(r);
  });
  var found = [];
  Object.keys(groups).forEach(function (k) {
    var list = groups[k].slice().sort(function (a, b) { return a.date - b.date; });
    [{name: 'monthly', months: 1, min: 26, max: 35, need: 3},
     {name: 'quarterly', months: 3, min: 86, max: 96, need: 3},
     {name: 'yearly', months: 12, min: 355, max: 376, need: 2}].forEach(function (cycle) {
      var chains = [];
      list.forEach(function (r) {
        var fits = chains.filter(function (c) {
          var gap = dayNumber(r.date) - dayNumber(c[c.length - 1].date);
          return gap >= cycle.min && gap <= cycle.max;
        }).sort(function (a, b) {
          return Math.abs(a[a.length - 1].amount - r.amount) - Math.abs(b[b.length - 1].amount - r.amount);
        });
        if (fits.length) fits[0].push(r); else chains.push([r]);
      });
      chains.filter(function (c) { return c.length >= cycle.need; }).forEach(function (c) {
        var steady = c.slice(1).filter(function (r, i) {
          return Math.abs(r.amount - c[i].amount) <= 0.03 * c[i].amount;
        }).length / (c.length - 1);
        if (cycle.name !== 'yearly' && (steady < 0.5 || list.length > 3 * c.length)) return;
        if (cycle.name === 'quarterly' && list.length > c.length) return;
        if (cycle.name === 'yearly' && (list.length > c.length || Math.abs(c[c.length - 1].amount - c[0].amount) > 0.5 * c[0].amount)) return;
        var last = c[c.length - 1];
        var next = addMonths(last.date, cycle.months);
        found.push({merchant: last.text, cycle: cycle.name, first: c[0].amount, now: last.amount,
          yearly: round2(last.amount * 12 / cycle.months), next: next,
          rise: last.amount > c[0].amount * 1.03,
          stopped: dayNumber(today) > dayNumber(next) + 10});
      });
    });
  });
  return found.sort(function (a, b) { return b.yearly - a.yearly; });
}

function key(s) { return String(s).toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim(); }
function merchantKey(s) { return key(String(s).replace(/[#*]?\d[\d\-]*/g, ' ')).split(' ').slice(0, 3).join(' '); }
function dayNumber(d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }
function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s[Math.floor(s.length / 2)]; }
function round2(n) { return Math.round(n * 100) / 100; }
function addMonths(d, n) {
  var r = new Date(d.getFullYear(), d.getMonth() + n, 1);
  var last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
  r.setDate(Math.min(d.getDate(), last));
  return r;
}

/* ---------- Google part: spreadsheet, calendar, menu ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Bill Radar')
    .addItem('Add a bill (paste the AI line)', 'addBillFromPrompt')
    .addItem('Run the daily check now', 'dailyCheck')
    .addItem('List my subscriptions', 'listSubscriptions')
    .addItem('Turn on the daily check', 'installDailyCheck')
    .addToUi();
}

function installDailyCheck() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyCheck') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyCheck').timeBased().everyDays(1).atHour(7).create();
}

function isOn(sheet) { return String(sheet.getRange('C3').getValue()).toUpperCase() !== 'OFF'; }

function readBills(sheet) {
  var n = sheet.getLastRow() - FIRST_ROW + 1;
  if (n < 1) return [];
  return sheet.getRange(FIRST_ROW, 1, n, COL.EVENT).getValues().map(function (v, i) {
    return {row: FIRST_ROW + i, added: v[0], payee: v[1], amount: v[2], currency: v[3], due: v[4],
            last4: v[5], check: v[6], seen: v[8], paid: v[9], event: v[12]};
  }).filter(function (b) { return b.payee; });
}

function addBillFromPrompt() {
  var ui = SpreadsheetApp.getUi();
  var answer = ui.prompt('Add a bill', 'Paste the line that the AI gave you:', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() === ui.Button.OK) ui.alert(addBill(answer.getResponseText(), new Date()));
}

/** Adds one bill, or refuses and says why. Returns the message for the reader. */
function addBill(line, today) {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Bills');
  var parsed = parseBillLine(line);
  if (!parsed.ok) return 'Not added. Look at the bill yourself: ' + parsed.problems.join(', ') + '.';
  var bills = readBills(sheet), b = parsed.bill;
  var warning = checkBill(b, bills, Number(sheet.getRange('C2').getValue()) || 0.3);
  if (warning === 'DUPLICATE?') return 'Not added. This bill is already in the ledger.';
  var row = bills.length ? bills[bills.length - 1].row + 1 : FIRST_ROW;
  sheet.getRange(row, COL.LAST4).setNumberFormat('@');
  sheet.getRange(row, 1, 1, 6).setValues([[today, b.payee, b.amount, b.currency, b.due, b.last4]]);
  return 'Added: ' + b.payee + ', ' + b.amount.toFixed(2) + ' ' + b.currency + '. ' + warning;
}

/** Once a day: reminders for open bills, clean-up for paid ones, an alarm for missing ones. */
function dailyCheck() { runDailyCheck(new Date()); }

function runDailyCheck(today) {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Bills');
  if (!isOn(sheet)) return;
  var calendar = CalendarApp.getDefaultCalendar(), bills = readBills(sheet);
  bills.forEach(function (b) {
    var closed = b.paid && Number(b.seen) === Number(b.amount);
    if (closed && b.event) {
      var old = calendar.getEventById(b.event);
      if (old) old.deleteEvent();
      sheet.getRange(b.row, COL.EVENT).setValue('');
    } else if (!closed && !b.event && b.due instanceof Date && dayNumber(b.due) >= dayNumber(today)) {
      var start = new Date(b.due.getFullYear(), b.due.getMonth(), b.due.getDate(), 9, 0);
      var word = /^(STOP|CHECK|LOOK)/.test(b.check || '') ? 'CHECK FIRST, THEN PAY ' : 'PAY ';
      var event = calendar.createEvent(word + b.payee + ' ' + b.amount + ' ' + b.currency, start,
        new Date(start.getTime() + 15 * 60000));
      event.addPopupReminder(5 * 1440);
      event.addPopupReminder(3 * 1440);
      sheet.getRange(b.row, COL.EVENT).setValue(event.getId());
    }
  });
  findMissing(bills, today, 3).forEach(function (payee) {
    var title = 'NO BILL YET from ' + payee;
    var exists = calendar.getEventsForDay(today).some(function (e) { return e.getTitle() === title; });
    if (!exists) calendar.createAllDayEvent(title, today);
  });
}

/** Reads the sheet "Bank export" (Date, Text, Amount out) and lists what repeats. */
function listSubscriptions() {
  var book = SpreadsheetApp.getActive(), source = book.getSheetByName('Bank export');
  if (!source) { SpreadsheetApp.getUi().alert('Add a sheet named "Bank export" with Date, Text, Amount out.'); return; }
  var rows = source.getDataRange().getValues().slice(1).filter(function (v) { return v[0] instanceof Date; })
    .map(function (v) { return {date: v[0], text: v[1], amount: Number(v[2])}; });
  var out = book.getSheetByName('Found') || book.insertSheet('Found');
  out.clear();
  var table = [['Service', 'Cycle', 'First price', 'Price now', 'Cost per year', 'Next payment', 'Note']];
  findRecurring(rows, new Date()).forEach(function (f) {
    table.push([f.merchant, f.cycle, f.first, f.now, f.yearly, f.next,
      f.stopped ? 'seems to have stopped' : f.rise ? 'PRICE WENT UP' : '']);
  });
  out.getRange(1, 1, table.length, 7).setValues(table);
}
