
/* PRE-CHRISTMAS 2026 - LUCKY DRAW
   Public registration - No Google Sign-In
*/

const SHEET_NAME = 'Registrations';

// Registrations sheet contains only the fields required by the form and draw.
const HEADERS = [
  'Timestamp',
  'Full Name',
  'Course Name',
  'Coupon Code'
];


/* =========================================
   PERSISTENT DRAW DIAGNOSTICS
========================================= */

const DIAG_PREFIX = "LUCKY_DRAW_DIAG_";
const DIAG_MAX_RECORDS = 30;

/*
 * Save the latest checkpoint for this request.
 * Each request has its own key, so simultaneous draw
 * requests do not overwrite one another.
 */
function diag_(context, stage) {
  if (!context || !context.id) return;

  try {
    const record = {
      id: context.id,
      action: context.action,
      stage: stage,
      updatedAt: new Date().toISOString(),
      elapsedMs: Date.now() - context.started
    };

    PropertiesService
      .getScriptProperties()
      .setProperty(DIAG_PREFIX + context.id, JSON.stringify(record));

  } catch (error) {
    // Diagnostics must never interrupt the draw operation.
    console.error("Diagnostic write failed: " + error.message);
  }
}

/* Keep the diagnostic store small and return recent records. */
function getRecentDiagnostics_(pin) {
  verifyDrawPin_(pin);

  const store = PropertiesService.getScriptProperties();
  const all = store.getProperties();

  const records = Object.keys(all)
    .filter(key => key.indexOf(DIAG_PREFIX) === 0)
    .map(key => {
      try {
        return {
          key: key,
          record: JSON.parse(all[key])
        };
      } catch (error) {
        return null;
      }
    })
    .filter(item => item && item.record && item.record.updatedAt)
    .sort((a, b) =>
      b.record.updatedAt.localeCompare(a.record.updatedAt)
    );

  // Retain the newest 30 records. A running request may
  // recreate its own key at its next checkpoint.
  records.slice(DIAG_MAX_RECORDS).forEach(item => {
    store.deleteProperty(item.key);
  });

  return records
    .slice(0, DIAG_MAX_RECORDS)
    .map(item => item.record);
}


/* =========================================
   PUBLIC API
========================================= */


function doPost(e) {
  const started = Date.now();
  let action = "unknown";
  const context = {
    id: Utilities.getUuid(),
    action: "unknown",
    started: started
  };

  try {
    const body = JSON.parse(
      e && e.postData && e.postData.contents
        ? e.postData.contents
        : "{}"
    );

    action = body.action || "unknown";
    context.action = action;

    console.log("START action=" + action);

    let result;

    switch (action) {
      case "register":
        result = registerStudent(body.payload);
        break;

      case "recover":
        result = {
          success: false,
          message: "Coupon recovery is not available because registration uses only name and course."
        };
        break;

      case "drawNext":
        diag_(context, "drawNext: request received");
        result = drawNextCoupon_(body.pin, context);
        diag_(context, "drawNext: function returned");
        break;

      case "markDraw":
        diag_(context, "markDraw: request received");
        result = markDrawResult_(
          body.pin,
          body.drawRow,
          body.result,
          context
        );
        diag_(context, "markDraw: function returned");
        break;

      case "drawStatus":
        diag_(context, "drawStatus: request received");
        result = getDrawStatus_(body.pin, context);
        diag_(context, "drawStatus: function returned");
        break;

      case "getDiagnostics":
        result = {
          success: true,
          diagnostics: getRecentDiagnostics_(body.pin)
        };
        break;

      default:
        result = {
          success: false,
          message: "Invalid action."
        };
    }

    if (["drawNext", "markDraw", "drawStatus"].includes(action)) {
      diag_(context, "Request completed");
    }

    console.log(
      "SUCCESS action=" + action +
      " durationMs=" + (Date.now() - started)
    );

    return jsonResponse_(result);

  } catch (err) {
    if (["drawNext", "markDraw", "drawStatus"].includes(action)) {
      diag_(
        context,
        "ERROR: " + String(err && err.message ? err.message : err).substring(0, 300)
      );
    }

    console.error(
      "ERROR action=" + action +
      " durationMs=" + (Date.now() - started) +
      " message=" + (err.message || err) +
      " stack=" + (err.stack || "unavailable")
    );

    return jsonResponse_({
      success: false,
      message: err.message || "Something went wrong."
    });
  }
}


/* =========================================
   REGISTRATION
========================================= */

/*
 * Register a participant and generate a unique coupon.
 *
 * Safeguards:
 * 1. Requires Full Name and Course Name.
 * 2. Generates a unique coupon number from 1 to 300.
 * 3. Script Lock protects coupon selection and saving.
 *
 * The simplified two-field form has no unique participant identifier,
 * so duplicate registrations cannot be reliably prevented.
 *
 * Performance:
 * 1. Validate sheet before acquiring lock.
 * 2. Read only the existing coupon column.
 * 3. Do not call SpreadsheetApp.flush().
 */


function registerStudent(payload) {
  payload = payload || {};
  const name = clean_(payload.name);
  const courseName = clean_(payload.courseName);

  if (!name || !courseName) {
    return { success: false, message: "Please enter your full name and course name." };
  }
  if (name.length > 100 || courseName.length > 100) {
    return { success: false, message: "Please check the length of your entries." };
  }

  const sheet = getRegistrationSheet_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return {
      success: false,
      message: "The registration system is busy. Please wait a moment and try again."
    };
  }

  try {
    const lastRow = sheet.getLastRow();
    // Coupon Code is column D in the simplified sheet.
    const existingCoupons = lastRow > 1
      ? sheet.getRange(2, 4, lastRow - 1, 1).getDisplayValues().flat()
      : [];
    const usedCoupons = new Set(
      existingCoupons.map(value => String(value || "").trim()).filter(Boolean)
    );
    const coupon = generateCoupon_(usedCoupons);

    if (!coupon) {
      return {
        success: false,
        message: "No coupon numbers are available. Registration is closed."
      };
    }

    sheet.appendRow([
      new Date(),
      safeCell_(name),
      safeCell_(courseName),
      coupon
    ]);

    return {
      success: true,
      name: name,
      courseName: courseName,
      coupon: coupon
    };
  } finally {
    lock.releaseLock();
  }
}

/* =========================================
   REGISTRATION SHEET HELPERS
========================================= */

/* Get and validate the registration sheet. */

function getRegistrationSheet_() {

  const spreadsheet = openConfiguredSpreadsheet_();

  if (!spreadsheet) {
    throw new Error('Could not access the Google Spreadsheet.');
  }

  const sheet = spreadsheet.getSheetByName(SHEET_NAME);

  if (!sheet) {
    throw new Error('Registrations sheet not found.');
  }

  validateHeaders_(sheet);

  return sheet;
}


/*
 * Validate the four required headings.
 * If the sheet still has the previous seven-column layout, reduce it to
 * Timestamp, Full Name, Course Name, Coupon Code and discard obsolete fields.
 */
function validateHeaders_(sheet) {
  const expected = HEADERS;
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();

  if (lastRow === 0 || (lastRow === 1 && lastColumn === 0)) {
    sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
    return;
  }

  const actual = sheet.getRange(1, 1, 1, expected.length)
    .getDisplayValues()[0]
    .map(value => String(value || "").trim());

  if (actual.join("|") !== expected.join("|")) {
    throw new Error(
      "Registrations sheet headers must be: " + expected.join(", ") +
      ". The application will not automatically delete or rewrite existing columns."
    );
  }
}

/*
 * Generate a unique coupon number from 1 to 300.
 * Total possible coupons: 300.
 *
 * Select randomly from the remaining numbers.
 * This guarantees a coupon is found whenever
 * at least one unused number remains.
 */

function isValidCouponCode_(value) {
  const coupon = String(value == null ? "" : value).trim();
  if (!/^\d+$/.test(coupon)) return false;
  const number = Number(coupon);
  return Number.isInteger(number) && number >= 1 && number <= maxCoupons_();
}

function generateCoupon_(usedCoupons) {

  const availableCoupons = [];

  for (let number = 1; number <= maxCoupons_(); number++) {

    const candidate = String(number);

    if (!usedCoupons.has(candidate)) {
      availableCoupons.push(candidate);
    }
  }

  if (availableCoupons.length === 0) {
    return '';
  }

  const randomIndex = Math.floor(
    Math.random() * availableCoupons.length
  );

  return availableCoupons[randomIndex];
}


/* Normalize mobile numbers for duplicate checking. */

function normalizeMobile_(value) {
  return String(value || '').replace(/\D/g, '');
}


/* Trim user input. */

function clean_(value) {
  return String(value == null ? '' : value).trim();
}


/* Prevent spreadsheet formula injection. */

function safeCell_(value) {

  const text = String(value);

  return /^[=+\-@]/.test(text)
    ? "'" + text
    : text;
}


/* Return JSON to the website. */

function jsonResponse_(data) {

  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}


/* =========================================
   LUCKY DRAW BACKEND

   Registrations sheet is READ ONLY.
   All draw records go into Draw Results.
========================================= */

const DRAW_RESULTS_SHEET = "Draw Results";
const DRAW_REGISTRATION_SHEET = "Registrations";
// Winner target is stored in Script Properties.

/* Organiser PIN */

// Organiser PIN is stored as a salted SHA-256 hash in Script Properties.


/* Verify organiser PIN. */

function verifyDrawPin_(pin) {

  if (hashPin_(String(pin || "").trim(), getConfig_().pinSalt) !== getConfig_().pinHash) {
    throw new Error("Incorrect PIN. Access denied.");
  }
}


/* Get or create Draw Results sheet. */

function getDrawResultsSheet_() {

  const ss = openConfiguredSpreadsheet_();

  if (!ss) {
    throw new Error("Could not access the Google Spreadsheet.");
  }

  let sheet = ss.getSheetByName(DRAW_RESULTS_SHEET);

  if (!sheet) {

    sheet = ss.insertSheet(DRAW_RESULTS_SHEET);

    sheet.appendRow([
      "Draw Number",
      "Coupon Code",
      "Status",
      "Drawn At",
      "Updated At",
      "Winner Number"
    ]);
  }

  return sheet;
}


/* Read current draw state. */

function getDrawStatus_(pin, context) {

  verifyDrawPin_(pin);
  diag_(context, "drawStatus: PIN verified");

  diag_(context, "drawStatus: before getting Draw Results sheet");
  const sheet = getDrawResultsSheet_();
  diag_(context, "drawStatus: Draw Results sheet obtained");

  const lastRow = sheet.getLastRow();
  diag_(context, "drawStatus: last row obtained");

  let winners = 0;
  let winnerCoupons = [];
  let pending = null;
  let drawnCount = 0;

  if (lastRow >= 2) {

    diag_(context, "drawStatus: before reading history");
    const rows = sheet
      .getRange(2, 1, lastRow - 1, 6)
      .getDisplayValues();
    diag_(context, "drawStatus: history read");

    rows.forEach((row, index) => {

      const status = row[2];

      drawnCount++;

      if (status === "Present") {
        winners++;
        winnerCoupons.push(String(row[1]).trim());
      }

      if (status === "Pending") {
        pending = {
          coupon: row[1],
          drawRow: index + 2
        };
      }
    });
  }

  diag_(context, "drawStatus: preparing response");

  return {
    success: true,
    winners: winners,
    winnerCoupons: winnerCoupons,
    requiredWinners: requiredWinners_(),
    drawnCount: drawnCount,
    pending: pending,
    completed: winners >= requiredWinners_()
  };
}


/* =========================================
   DRAW NEXT COUPON
========================================= */

function drawNextCoupon_(pin, context) {

  verifyDrawPin_(pin);
  diag_(context, "drawNext: PIN verified");

  const lock = LockService.getScriptLock();

  diag_(context, "drawNext: before lock");
  if (!lock.tryLock(20000)) {
    throw new Error("Another draw operation is in progress. Try again.");
  }

  try {
    diag_(context, "drawNext: lock acquired");

    diag_(context, "drawNext: before opening spreadsheet");
    const ss = openConfiguredSpreadsheet_();
    diag_(context, "drawNext: spreadsheet opened");

    const registrations = ss.getSheetByName(
      DRAW_REGISTRATION_SHEET
    );

    if (!registrations) {
      throw new Error("Registrations sheet not found.");
    }

    // Ensure the Registrations tab uses the four-column layout before reading coupons.
    validateHeaders_(registrations);
    diag_(context, "drawNext: Registrations headers validated");

    diag_(context, "drawNext: before getting Draw Results sheet");
    const results = getDrawResultsSheet_();
    diag_(context, "drawNext: Draw Results sheet obtained");

    // Read existing draw history.
    const resultLastRow = results.getLastRow();
    diag_(context, "drawNext: Draw Results last row obtained");

    const usedCoupons = new Set();

    let winners = 0;
    let pending = null;

    if (resultLastRow >= 2) {

      diag_(context, "drawNext: before Draw Results read");
      const history = results
        .getRange(2, 1, resultLastRow - 1, 6)
        .getDisplayValues();
      diag_(context, "drawNext: Draw Results read");

      history.forEach((row, index) => {

        const coupon = String(row[1] || '').trim();

        if (coupon) {
          usedCoupons.add(coupon);
        }

        if (row[2] === "Present") {
          winners++;
        }

        if (row[2] === "Pending") {
          pending = {
            coupon: coupon,
            drawRow: index + 2
          };
        }
      });
    }

    // Stop after the maximum of 20 confirmed winners.
    if (winners >= requiredWinners_()) {
      return {
        success: true,
        completed: true,
        winners: winners,
        message: "All 20 winners have already been confirmed."
      };
    }

    // Resume an unfinished draw.
    if (pending) {
      return {
        success: true,
        coupon: pending.coupon,
        drawRow: pending.drawRow,
        winners: winners,
        resumed: true
      };
    }

    /*
     * Read coupon codes from Registrations column D.
     * This is a read-only operation.
     */

    diag_(context, "drawNext: before Registrations last row read");
    const registrationLastRow = registrations.getLastRow();
    diag_(context, "drawNext: Registrations last row obtained");

    if (registrationLastRow < 2) {
      throw new Error("No registered coupon codes found.");
    }

    diag_(context, "drawNext: before Registrations coupon read");
    const couponValues = registrations
      .getRange(2, 4, registrationLastRow - 1, 1)
      .getDisplayValues()
      .flat()
      .map(value => String(value).trim())
      .filter(value => value !== "");
    diag_(context, "drawNext: Registrations coupons read");

    // Remove duplicates and previously drawn coupons.
    const uniqueCoupons = [...new Set(couponValues)];

    const availableCoupons = uniqueCoupons.filter(
      coupon => isValidCouponCode_(coupon) && !usedCoupons.has(coupon)
    );

    if (availableCoupons.length === 0) {
      throw new Error("No unused coupon codes remain.");
    }

    // Random selection.
    const randomIndex = Math.floor(
      Math.random() * availableCoupons.length
    );

    const selectedCoupon = availableCoupons[randomIndex];

    // Write only to Draw Results.
    diag_(context, "drawNext: before determining Pending row");
    const newRow = results.getLastRow() + 1;
    diag_(context, "drawNext: Pending row number determined");

    diag_(context, "drawNext: before Pending row write");
    results.getRange(newRow, 1, 1, 6).setValues([[
      newRow - 1,
      selectedCoupon,
      "Pending",
      new Date(),
      new Date(),
      ""
    ]]);
    diag_(context, "drawNext: Pending row written");

    return {
      success: true,
      coupon: selectedCoupon,
      drawRow: newRow,
      winners: winners,
      resumed: false
    };

  } finally {
    lock.releaseLock();
  }
}


/* =========================================
   MARK DRAW RESULT
========================================= */

function markDrawResult_(pin, drawRow, result, context) {

  verifyDrawPin_(pin);
  diag_(context, "markDraw: PIN verified");

  if (!["Present", "Absent"].includes(result)) {
    throw new Error("Invalid draw result.");
  }

  const lock = LockService.getScriptLock();

  diag_(context, "markDraw: before lock");
  if (!lock.tryLock(20000)) {
    throw new Error("Another draw operation is in progress. Try again.");
  }

  try {
    diag_(context, "markDraw: lock acquired");

    diag_(context, "markDraw: before getting Draw Results sheet");
    const sheet = getDrawResultsSheet_();
    diag_(context, "markDraw: Draw Results sheet obtained");

    const rowNumber = Number(drawRow);

    if (
      !Number.isInteger(rowNumber) ||
      rowNumber < 2 ||
      rowNumber > sheet.getLastRow()
    ) {
      throw new Error("Invalid draw record.");
    }

    diag_(context, "markDraw: before reading draw row");
    const row = sheet
      .getRange(rowNumber, 1, 1, 6)
      .getValues()[0];
    diag_(context, "markDraw: draw row read");

    if (row[2] !== "Pending") {
      throw new Error("This coupon has already been processed.");
    }

    diag_(context, "markDraw: before counting winners");
    const winnerLastRow = sheet.getLastRow();
    const existingWinners = winnerLastRow >= 2
      ? sheet.getRange(2, 3, winnerLastRow - 1, 1)
          .getDisplayValues()
          .flat()
          .filter(status => status === "Present").length
      : 0;
    diag_(context, "markDraw: winner count completed");

    if (
      result === "Present" &&
      existingWinners >= requiredWinners_()
    ) {
      throw new Error("All 20 winners have already been confirmed.");
    }

    const winnerNumber = result === "Present"
      ? existingWinners + 1
      : "";

    // Update Status, Drawn At, Updated At and Winner Number.
    diag_(context, "markDraw: before updating row");
    sheet.getRange(rowNumber, 3, 1, 4).setValues([[
      result,
      row[3],
      new Date(),
      winnerNumber
    ]]);
    diag_(context, "markDraw: row updated");

    return {
      success: true,
      result: result,
      winnerNumber: winnerNumber,
      winners: result === "Present"
        ? existingWinners + 1
        : existingWinners,
      completed: result === "Present"
        ? existingWinners + 1 >= requiredWinners_()
        : existingWinners >= requiredWinners_()
    };

  } finally {
    lock.releaseLock();
  }
}

function testLogging() {
  console.log("TEST: Console logging is working.");
  Logger.log("TEST: Logger logging is working.");
  console.error("TEST: Error logging is working.");
}


/* =========================================================
   PER-CUSTOMER CONFIGURATION
   Run initializeLuckyDraw() once from the Apps Script editor.
   ========================================================= */

function initializeLuckyDraw(spreadsheetId, organiserPin, maxCoupons, requiredWinners) {
  const id = String(spreadsheetId || "").trim();
  const pin = String(organiserPin || "").trim();
  const max = Number(maxCoupons || 300);
  const target = Number(requiredWinners || 20);

  if (!/^[a-zA-Z0-9-_]{20,}$/.test(id)) throw new Error("Invalid Google Spreadsheet ID.");
  if (pin.length < 8 || pin.length > 128) throw new Error("PIN must be 8–128 characters.");
  if (!Number.isInteger(max) || max < 1 || max > 100000) throw new Error("Coupon limit must be 1–100000.");
  if (!Number.isInteger(target) || target < 1 || target > max) throw new Error("Winner target must be between 1 and the coupon limit.");

  const salt = Utilities.getUuid() + Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({
    LUCKY_DRAW_SPREADSHEET_ID: id,
    LUCKY_DRAW_PIN_SALT: salt,
    LUCKY_DRAW_PIN_HASH: hashPin_(pin, salt),
    LUCKY_DRAW_MAX_COUPONS: String(max),
    LUCKY_DRAW_REQUIRED_WINNERS: String(target)
  }, true);

  const ss = SpreadsheetApp.openById(id);
  let registrations = ss.getSheetByName("Registrations");
  if (!registrations) registrations = ss.insertSheet("Registrations");
  if (registrations.getLastRow() === 0) {
    registrations.getRange(1, 1, 1, 4).setValues([["Timestamp", "Full Name", "Course Name", "Coupon Code"]]);
  }

  let results = ss.getSheetByName("Draw Results");
  if (!results) results = ss.insertSheet("Draw Results");
  if (results.getLastRow() === 0) {
    results.getRange(1, 1, 1, 6).setValues([["Draw Number", "Coupon Code", "Status", "Drawn At", "Updated At", "Winner Number"]]);
  }
  return "Setup complete. Deploy this Apps Script project as a Web App.";
}

function getConfig_() {
  const p = PropertiesService.getScriptProperties();
  const c = {
    spreadsheetId: p.getProperty("LUCKY_DRAW_SPREADSHEET_ID"),
    pinSalt: p.getProperty("LUCKY_DRAW_PIN_SALT"),
    pinHash: p.getProperty("LUCKY_DRAW_PIN_HASH")
  };
  if (!c.spreadsheetId || !c.pinSalt || !c.pinHash) {
    throw new Error("Backend is not configured. Run initializeLuckyDraw() first.");
  }
  return c;
}

function openConfiguredSpreadsheet_() {
  return SpreadsheetApp.openById(getConfig_().spreadsheetId);
}

function hashPin_(pin, salt) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + ":" + String(pin),
    Utilities.Charset.UTF_8
  );
  return bytes.map(b => {
    const n = (b + 256) % 256;
    return ("0" + n.toString(16)).slice(-2);
  }).join("");
}

function maxCoupons_() {
  const n = Number(PropertiesService.getScriptProperties().getProperty("LUCKY_DRAW_MAX_COUPONS") || 300);
  return Number.isInteger(n) && n > 0 ? n : 300;
}

function requiredWinners_() {
  const n = Number(PropertiesService.getScriptProperties().getProperty("LUCKY_DRAW_REQUIRED_WINNERS") || 20);
  return Number.isInteger(n) && n > 0 ? n : 20;
}
