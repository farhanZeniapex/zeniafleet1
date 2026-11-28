const fs = require('fs');
const readline = require('readline');

const rl = readline.createInterface({
  input: fs.createReadStream('C:/Users/kures/.gemini/antigravity/brain/444eb88e-ded2-4284-9143-a211c8f6f285/.system_generated/logs/transcript_full.jsonl'),
  crlfDelay: Infinity
});

let lineNum = 0;
rl.on('line', (line) => {
  lineNum++;
  if (line.includes('Manavnagar Society') && line.includes('Solitaire Vista 2') && line.includes('Suryanarayan Society')) {
    console.log(`Line ${lineNum} matches, length: ${line.length}`);
    fs.writeFileSync(`d:/ZeniaFleet/scripts/match_${lineNum}.json`, line);
  }
});
