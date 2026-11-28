const fs = require('fs');
const ExcelJS = require('D:/ZeniaFleet/admin/node_modules/exceljs');

// 15 Distinct Shifts, up to 4 employees per shift (1 where only 1 exists, 4 where only 4 exist)
// Fields: name (blank), landmark_1, branch_site, emp_code (blank), gender (blank), phone (blank), emergency_phone (blank), landmark_2, shift (9-hr window), department (blank), ride_date, special_care (blank)

const records = [
  // 1. Shift 02:30 (Window: 17:30 to 02:30) - 4 pax
  { lm1: 'Manavnagar Society', lm2: 'Chandkheda', shift: '17:30 to 02:30', shiftOrig: '02:30' },
  { lm1: 'Solitaire Vista 2', lm2: 'Gota', shift: '17:30 to 02:30', shiftOrig: '02:30' },
  { lm1: 'Suryanarayan Society', lm2: 'Sector 25', shift: '17:30 to 02:30', shiftOrig: '02:30' },
  { lm1: 'Gandhinagar', lm2: 'Sector 29', shift: '17:30 to 02:30', shiftOrig: '02:30' },

  // 2. Shift 03:30 (Window: 18:30 to 03:30) - 4 pax
  { lm1: 'Veer Savarkar Heights', lm2: 'Gota', shift: '18:30 to 03:30', shiftOrig: '03:30' },
  { lm1: 'Akshaj Caladium', lm2: 'Bhadaj', shift: '18:30 to 03:30', shiftOrig: '03:30' },
  { lm1: 'Brahmani Nagar Society', lm2: 'Ognaj', shift: '18:30 to 03:30', shiftOrig: '03:30' },
  { lm1: 'Swati Chrysenta', lm2: 'Shela', shift: '18:30 to 03:30', shiftOrig: '03:30' },

  // 3. Shift 04:30 (Window: 19:30 to 04:30) - 4 pax
  { lm1: 'Vedika Happy Valley', lm2: 'Randesan', shift: '19:30 to 04:30', shiftOrig: '04:30' },
  { lm1: 'Madhuvan Glory', lm2: 'Naroda', shift: '19:30 to 04:30', shiftOrig: '04:30' },
  { lm1: 'Mariyam Manzil', lm2: 'Kalol', shift: '19:30 to 04:30', shiftOrig: '04:30' },
  { lm1: 'Pramukhnagar', lm2: 'Randheja', shift: '19:30 to 04:30', shiftOrig: '04:30' },

  // 4. Shift 05:30 (Window: 20:30 to 05:30) - 4 pax
  { lm1: 'Jannat Residency', lm2: 'Vavol', shift: '20:30 to 05:30', shiftOrig: '05:30' },
  { lm1: 'Shalvik Shukan', lm2: 'Vavol', shift: '20:30 to 05:30', shiftOrig: '05:30' },
  { lm1: 'Aditya Apartment', lm2: 'Aditya Apartment', shift: '20:30 to 05:30', shiftOrig: '05:30' },
  { lm1: 'Vivian Infinity', lm2: 'Zundal', shift: '20:30 to 05:30', shiftOrig: '05:30' },

  // 5. Shift 06:30 (Window: 21:30 to 06:30) - 4 pax
  { lm1: 'Pramukh Glory', lm2: 'Sargasan', shift: '21:30 to 06:30', shiftOrig: '06:30' },
  { lm1: 'Green City Society', lm2: 'Vavol', shift: '21:30 to 06:30', shiftOrig: '06:30' },
  { lm1: 'Gandhinagar', lm2: 'Sector 4B', shift: '21:30 to 06:30', shiftOrig: '06:30' },
  { lm1: 'Hotel Grand View', lm2: 'Sargasan', shift: '21:30 to 06:30', shiftOrig: '06:30' },

  // 6. Shift 07:30 (Window: 22:30 to 07:30) - 4 pax
  { lm1: 'Suyash Status Society', lm2: 'Randesan', shift: '22:30 to 07:30', shiftOrig: '07:30' },
  { lm1: 'Shree Rang Oasis', lm2: 'Randesan', shift: '22:30 to 07:30', shiftOrig: '07:30' },
  { lm1: 'Vedika Happy Valley', lm2: 'Randesan', shift: '22:30 to 07:30', shiftOrig: '07:30' },
  { lm1: 'Pramukh Elegance', lm2: 'Raysan', shift: '22:30 to 07:30', shiftOrig: '07:30' },

  // 7. Shift 08:30 (Window: 23:30 to 08:30) - 4 pax (exactly 4 exist)
  { lm1: 'Pushpak City', lm2: 'Hathijan', shift: '23:30 to 08:30', shiftOrig: '08:30' },
  { lm1: 'Pushpak City', lm2: 'Hathijan', shift: '23:30 to 08:30', shiftOrig: '08:30' },
  { lm1: 'Sunshine Residency', lm2: 'Airport Road', shift: '23:30 to 08:30', shiftOrig: '08:30' },
  { lm1: 'Kailash Shivalay', lm2: 'Kotarpur', shift: '23:30 to 08:30', shiftOrig: '08:30' },

  // 8. Shift 09:30 (Window: 00:30 to 09:30) - 4 pax
  { lm1: 'Pramukh Lotus', lm2: 'Sargasan', shift: '00:30 to 09:30', shiftOrig: '09:30' },
  { lm1: 'Dev Green', lm2: 'Moti Shiholi', shift: '00:30 to 09:30', shiftOrig: '09:30' },
  { lm1: 'Like A Homes PG', lm2: 'Gayatrinagar', shift: '00:30 to 09:30', shiftOrig: '09:30' },
  { lm1: 'Gandhinagar', lm2: 'Sector 4A', shift: '00:30 to 09:30', shiftOrig: '09:30' },

  // 9. Shift 10:30 (Window: 01:30 to 10:30) - 4 pax
  { lm1: 'Shivay Housing', lm2: 'Vavol', shift: '01:30 to 10:30', shiftOrig: '10:30' },
  { lm1: 'Madhuram Greens', lm2: 'Sargasan', shift: '01:30 to 10:30', shiftOrig: '10:30' },
  { lm1: 'Sahjanand Homes', lm2: 'Sargasan', shift: '01:30 to 10:30', shiftOrig: '10:30' },
  { lm1: 'Capital Flora', lm2: 'Sargasan', shift: '01:30 to 10:30', shiftOrig: '10:30' },

  // 10. Shift 11:30 (Window: 02:30 to 11:30) - 4 pax
  { lm1: 'Motinagar Society', lm2: 'Kalol', shift: '02:30 to 11:30', shiftOrig: '11:30' },
  { lm1: 'Sigma Nest', lm2: 'Sabarmati', shift: '02:30 to 11:30', shiftOrig: '11:30' },
  { lm1: 'Vallabh Park Society', lm2: 'Sabarmati', shift: '02:30 to 11:30', shiftOrig: '11:30' },
  { lm1: 'Vrundavan Vihar Society', lm2: 'Ghodasar', shift: '02:30 to 11:30', shiftOrig: '11:30' },

  // 11. Shift 15:30 (Window: 06:30 to 15:30) - 4 pax (exactly 4 exist)
  { lm1: 'Shiv Shaligram Serenity', lm2: 'New Ranip', shift: '06:30 to 15:30', shiftOrig: '15:30' },
  { lm1: 'Sun Rising Homes', lm2: 'Jagatpur', shift: '06:30 to 15:30', shiftOrig: '15:30' },
  { lm1: 'Shagun 108', lm2: 'Zundal', shift: '06:30 to 15:30', shiftOrig: '15:30' },
  { lm1: 'Devkrupa 4', lm2: 'Nikol', shift: '06:30 to 15:30', shiftOrig: '15:30' },

  // 12. Shift 18:30 (Window: 09:30 to 18:30) - 1 pax (only 1 exists)
  { lm1: 'Sharan Residency 2', lm2: 'Chandkheda', shift: '09:30 to 18:30', shiftOrig: '18:30' },

  // 13. Shift 19:30 (Window: 10:30 to 19:30) - 4 pax
  { lm1: 'Malabar County', lm2: 'Malabar County', shift: '10:30 to 19:30', shiftOrig: '19:30' },
  { lm1: 'Sai Baba Mandir', lm2: 'Hansol', shift: '10:30 to 19:30', shiftOrig: '19:30' },
  { lm1: 'Amrapalli Flats', lm2: 'Bapunagar', shift: '10:30 to 19:30', shiftOrig: '19:30' },
  { lm1: 'Alok Apartment', lm2: 'Isanpur', shift: '10:30 to 19:30', shiftOrig: '19:30' },

  // 14. Shift 22:30 (Window: 13:30 to 22:30) - 1 pax (only 1 exists)
  { lm1: 'Iffco Nagar Society', lm2: 'Panchvati', shift: '13:30 to 22:30', shiftOrig: '22:30' },

  // 15. Shift 23:30 (Window: 14:30 to 23:30) - 4 pax
  { lm1: 'Satyamev Chavanni V', lm2: 'Sughad', shift: '14:30 to 23:30', shiftOrig: '23:30' },
  { lm1: 'Akshar Paradise', lm2: 'Sargasan', shift: '14:30 to 23:30', shiftOrig: '23:30' },
  { lm1: 'Anant Sky', lm2: 'Ranip', shift: '14:30 to 23:30', shiftOrig: '23:30' },
  { lm1: 'Manavnagar Society', lm2: 'Chandkheda', shift: '14:30 to 23:30', shiftOrig: '23:30' }
];

console.log('Total records to export:', records.length);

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

const csvRows = records.map(r => [
  '',                // name: BLANK
  r.lm1,             // landmark_1: from Excel
  'Adalaj Corporate Campus', // branch_site: company campus
  '',                // emp_code: BLANK
  '',                // gender: BLANK
  '',                // phone: BLANK
  '',                // emergency_phone: BLANK
  r.lm2,             // landmark_2: from Excel
  r.shift,           // shift: 9-hour window
  '',                // department: BLANK
  '11-12-2026',      // ride_date: from Excel
  ''                 // special_care: BLANK
].map(val => '"' + String(val).replace(/"/g, '""') + '"').join(','));

const csvContent = [guide, headers.join(','), ...csvRows].join('\n');
fs.writeFileSync('d:/ZeniaFleet/zeniafleet_15_shifts_sample_54_passengers.csv', csvContent, 'utf-8');
console.log('CSV created successfully.');

(async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Passenger Manifest', { views: [{ showGridLines: true }] });
  ws.addRow(['COLOR GUIDE:  SOFT RED = MANDATORY   |   SOFT ORANGE = RECOMMENDED & SAFETY   |   SOFT GREEN = OPTIONAL (Can Leave Blank)']);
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

  records.forEach(r => {
    ws.addRow(['', r.lm1, 'Adalaj Corporate Campus', '', '', '', '', r.lm2, r.shift, '', '11-12-2026', '']);
  });

  ws.columns = [
    { width: 22 }, { width: 34 }, { width: 30 }, { width: 24 },
    { width: 22 }, { width: 22 }, { width: 26 }, { width: 26 },
    { width: 26 }, { width: 18 }, { width: 22 }, { width: 28 }
  ];

  await wb.xlsx.writeFile('d:/ZeniaFleet/zeniafleet_15_shifts_sample_54_passengers.xlsx');
  console.log('XLSX created successfully.');
  process.exit(0);
})();
