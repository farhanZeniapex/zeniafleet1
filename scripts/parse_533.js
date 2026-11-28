const fs = require('fs');
const content = fs.readFileSync('d:/ZeniaFleet/scripts/full_533_text.txt', 'utf8');

// Find all lines that match: 2026-12-11T...
const regex = /(2026-12-11T[^\r\n\\"]+)/g;
let m;
const rawRows = [];
while ((m = regex.exec(content)) !== null) {
  let line = m[1].replace(/\\n/g, '').replace(/\\r/g, '').trim();
  rawRows.push(line);
}

console.log('Total extracted rows from 533:', rawRows.length);

// Parse CSV rows into objects
// Format: Date,Vehicle Type,Vehicle Deployment Time,Direction,Shift Type/Time,Planned Pickup Time,Planned Drop Time,Landmark 1,Landmark 2
const parsed = [];
rawRows.forEach((r, idx) => {
  const parts = r.split(',');
  if (parts.length >= 8) {
    const shift = parts[4]?.trim();
    const lm1 = parts[7]?.trim();
    const lm2 = parts[8]?.trim() || '';
    parsed.push({ idx: idx + 1, shift, lm1, lm2, raw: r });
  }
});

console.log('Parsed valid records:', parsed.length);

// Group by shift
const groups = {};
parsed.forEach(p => {
  groups[p.shift] = groups[p.shift] || [];
  groups[p.shift].push(p);
});

console.log('Shifts found:');
Object.keys(groups).sort().forEach(s => {
  console.log(`Shift ${s}: ${groups[s].length} pax`);
});

fs.writeFileSync('d:/ZeniaFleet/scripts/all_parsed_rows.json', JSON.stringify(groups, null, 2));
