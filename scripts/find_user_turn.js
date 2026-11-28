const fs = require('fs');
const readline = require('readline');

const rl = readline.createInterface({
  input: fs.createReadStream('C:/Users/kures/.gemini/antigravity/brain/444eb88e-ded2-4284-9143-a211c8f6f285/.system_generated/logs/transcript_full.jsonl'),
  crlfDelay: Infinity
});

rl.on('line', (line) => {
  if (line.includes('Manavnagar Society') && line.includes('Chandkheda') && line.includes('"type":"USER_INPUT"')) {
    console.log('Found user line length:', line.length);
    fs.writeFileSync('d:/ZeniaFleet/scripts/user_raw_turn.json', line);
  }
});
