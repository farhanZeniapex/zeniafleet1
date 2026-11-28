const fs = require('fs');
const content = fs.readFileSync('d:/ZeniaFleet/scripts/found_chunk.json', 'utf8');

const regex = /(2026-12-11T00:00:00\.000Z[^\r\n\\"]+)/g;
let m;
const rows = [];
while ((m = regex.exec(content)) !== null) {
  let line = m[1].replace(/\\n/g, '').replace(/\\r/g, '').trim();
  rows.push(line);
}

console.log('Total extracted rows from chunk 35:', rows.length);
if (rows.length > 0) {
  fs.writeFileSync('d:/ZeniaFleet/scripts/extracted_369_records.csv', rows.join('\n'));
}
