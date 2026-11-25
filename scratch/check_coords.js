const https = require('https');

const query = `[out:json];
(
  way["name"~"Hari Aalay|Gandhinagar Bypass|Capital PG|Aashka|Sargasan",i](23.180,72.610,23.195,72.630);
  node["name"~"Hari Aalay|Gandhinagar Bypass|Capital PG|Aashka|Sargasan",i](23.180,72.610,23.195,72.630);
);
out center;`;

const postData = 'data=' + encodeURIComponent(query);

const req = https.request({
  hostname: 'overpass-api.de',
  path: '/api/interpreter',
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': 'ZeniaFleetApp/1.0',
    'Content-Length': Buffer.byteLength(postData)
  }
}, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    try {
      const parsed = JSON.parse(data);
      console.log('Results count:', parsed.elements.length);
      parsed.elements.forEach(e => {
        console.log(e.tags?.name, '->', e.lat || e.center?.lat, e.lon || e.center?.lon);
      });
    } catch (err) {
      console.error(err, data);
    }
  });
});

req.on('error', console.error);
req.write(postData);
req.end();
