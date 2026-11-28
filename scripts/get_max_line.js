const fs = require('fs');
const readline = require('readline');

const rl = readline.createInterface({
  input: fs.createReadStream('C:/Users/kures/.gemini/antigravity/brain/444eb88e-ded2-4284-9143-a211c8f6f285/.system_generated/logs/transcript_full.jsonl'),
  crlfDelay: Infinity
});

let maxLine = '';
rl.on('line', (line) => {
  if (line.includes('Vehicle Deployment Schedule') && line.length > maxLine.length) {
    maxLine = line;
  }
});

rl.on('close', () => {
  console.log('Max line length:', maxLine.length);
  fs.writeFileSync('d:/ZeniaFleet/scripts/max_user_line.json', maxLine);
});
