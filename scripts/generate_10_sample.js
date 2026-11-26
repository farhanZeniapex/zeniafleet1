const fs = require('fs');
const ExcelJS = require('D:/ZeniaFleet/admin/node_modules/exceljs');

// Only the data that actually exists in the Excel:
// Landmark 1, Landmark 2, Shift Type/Time, Date
// All non-existent fields (name, emp_code, gender, phone, emergency_phone, department, special_care) are left completely BLANK.

const rawRows = [
  { lm1: 'Manavnagar Society', lm2: 'Chandkheda', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Solitaire Vista 2', lm2: 'Gota', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Suryanarayan Society', lm2: 'Sector 25', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Gandhinagar', lm2: 'Sector 29', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Ekta Colony', lm2: 'Sector 27', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Gandhinagar', lm2: 'Sector 2B', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Siddheshvari Ploting', lm2: 'Pethapur', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Radhe Residency', lm2: 'Nana Chiloda', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Divyajivan City', lm2: 'Nava Naroda', shift: '02:30', date: '11-12-2026' },
  { lm1: 'Satyamev Riviera', lm2: 'Randesan', shift: '02:30', date: '11-12-2026' }
];

const headers = [
  'name * [MANDATORY]',
  'landmark_1 * [MANDATORY]',
  'branch_site * [MANDATORY]',
  'emp_code [RECOMMENDED]',
  'gender (M/F) [SAFETY]',
  'phone [RECOMMENDED]',
  'emergency_phone [SAFETY]',
  'landmark_2 [OPTIONAL AREA]',
  'shift (e.g. 10:00 to 19:00)',
  'department',
  'ride_date (DD-MM-YYYY)',
  'special_care (night_shield/pregnant)'
];

const guide = '"COLOR GUIDE:  SOFT RED = MANDATORY   |   SOFT ORANGE = RECOMMENDED & SAFETY   |   SOFT GREEN = OPTIONAL",,,,,,,,,,,';

const csvRows = rawRows.map(r => [
  '',                // name: BLANK
  r.lm1,             // landmark_1: from Excel
  'Adalaj Corporate Campus', // branch_site: company campus
  '',                // emp_code: BLANK
  '',                // gender: BLANK
  '',                // phone: BLANK
  '',                // emergency_phone: BLANK
  r.lm2,             // landmark_2: from Excel
  r.shift,           // shift: from Excel (02:30)
  '',                // department: BLANK
  r.date,            // ride_date: from Excel (11-12-2026)
  ''                 // special_care: BLANK
].map(val => '"' + String(val).replace(/"/g, '""') + '"').join(','));

const csvContent = [guide, headers.join(','), ...csvRows].join('\n');
fs.writeFileSync('d:/ZeniaFleet/converted_10_passengers.csv', csvContent, 'utf-8');
console.log('CSV written (blanks preserved).');

(async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Passenger Manifest', { views: [{ showGridLines: true }] });
  ws.addRow(['COLOR GUIDE:  SOFT RED = MANDATORY   |   SOFT ORANGE = RECOMMENDED & SAFETY   |   SOFT GREEN = OPTIONAL']);
  ws.mergeCells('A1:L1');
  const g = ws.getCell('A1');
  g.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
  g.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  g.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 24;

  const colTypes = ['m','m','m','r','r','r','r','o','o','o','o','o'];
  const hRow = ws.addRow(headers);
  hRow.height = 28;
  headers.forEach((h, i) => {
    const cell = hRow.getCell(i + 1);
    const t = colTypes[i];
    if (t === 'm') {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      cell.font = { bold: true, size: 10.5, color: { argb: 'FF991B1B' } };
    } else if (t === 'r') {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDD5' } };
      cell.font = { bold: true, size: 10.5, color: { argb: 'FFC2410C' } };
    } else {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
      cell.font = { bold: true, size: 10.5, color: { argb: 'FF15803D' } };
    }
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });

  rawRows.forEach(r => {
    ws.addRow(['', r.lm1, 'Adalaj Corporate Campus', '', '', '', '', r.lm2, r.shift, '', r.date, '']);
  });

  ws.columns = [
    { width: 22 }, { width: 34 }, { width: 30 }, { width: 24 },
    { width: 22 }, { width: 22 }, { width: 26 }, { width: 26 },
    { width: 26 }, { width: 18 }, { width: 22 }, { width: 28 }
  ];

  await wb.xlsx.writeFile('d:/ZeniaFleet/converted_10_passengers.xlsx');
  console.log('XLSX written (blanks preserved).');
  process.exit(0);
})();
