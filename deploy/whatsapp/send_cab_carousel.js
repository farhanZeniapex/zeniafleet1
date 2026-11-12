/*
 * send_cab_carousel.js — the carousel SENDER (Phase 3).
 *
 * WHY THIS EXISTS
 *   ZeniaChat's public /messages API refuses CAROUSEL templates
 *   ("CAROUSEL templates cannot be sent via /messages yet"). So the cab carousel
 *   is sent DIRECTLY through the Meta Graph API using the rider WABA token that
 *   ZeniaOne already holds (encrypted). This script builds the per-card carousel
 *   send payload and posts it via MetaGraphService.sendMessage().
 *
 * HOW IT RUNS (inside the ZeniaOne api container, which has the token + graph):
 *   docker cp deploy/whatsapp/send_cab_carousel.js zenia-api-1:/app/send_cab_carousel.js
 *   docker exec zenia-api-1 node /app/send_cab_carousel.js
 *   # test defaults to +91 97129 92210. Override with a JSON payload:
 *   docker exec zenia-api-1 sh -lc 'CAROUSEL_ARGS=$(cat /app/args.json) node /app/send_cab_carousel.js'
 *
 * ARGS SHAPE (CAROUSEL_ARGS, JSON):
 *   {
 *     "to": "919712992210",
 *     "name": "Jay", "promo": "PULPIT10",
 *     "pickup": "Surat", "drop": "Ahmedabad",
 *     "date": "16-Aug-2026", "time": "05:00 PM",
 *     "prices": { "hatchback": "2,499", "sedan": "2,999", "suv": "3,999" }
 *   }
 *
 * Only APPROVED can send: pulpit_cab_carousel_v2 (metaTemplateId 967334003030054)
 * must be APPROVED at Meta first, else Meta returns #132001.
 */
const { NestFactory } = require('@nestjs/core');

const WABA_ACC = 'cmsg37hru0001mdb23gp1musl';      // rider WhatsAppAccount id
const RIDER_PHONE_NUMBER_ID = '637484659458246';   // Meta phone-number id for +91 80520 80501
const TEMPLATE = 'pulpit_cab_carousel_v2';
const LANG = 'en';
const IMG = {
  hatchback: 'https://rider.pulpitcabs.com/assets/cabs/hatchback.png',
  sedan: 'https://rider.pulpitcabs.com/assets/cabs/sedan.png',
  suv: 'https://rider.pulpitcabs.com/assets/cabs/suv.png',
};
const CARD_ORDER = ['hatchback', 'sedan', 'suv']; // must match template card order

const DEFAULTS = {
  to: '919712992210',
  name: 'Jay', promo: 'PULPIT10',
  pickup: 'Surat', drop: 'Ahmedabad',
  date: '16-Aug-2026', time: '05:00 PM',
  prices: { hatchback: '2,499', sedan: '2,999', suv: '3,999' },
};

function buildTemplate(a) {
  const t = (text) => ({ type: 'text', text: String(text ?? '') });
  return {
    name: TEMPLATE,
    language: { code: LANG },
    components: [
      // main body: 6 vars — name, promo, pickup, drop, date, time
      { type: 'body', parameters: [t(a.name), t(a.promo), t(a.pickup), t(a.drop), t(a.date), t(a.time)] },
      // one carousel card per cab: header image (link) + body price. Buttons are
      // STATIC (rider.pulpitcabs.com/book?cab=…) so they need no send-time params.
      {
        type: 'carousel',
        cards: CARD_ORDER.map((cab, i) => ({
          card_index: i,
          components: [
            { type: 'header', parameters: [{ type: 'image', image: { link: IMG[cab] } }] },
            { type: 'body', parameters: [t((a.prices && a.prices[cab]) || '—')] },
          ],
        })),
      },
    ],
  };
}

(async () => {
  const args = { ...DEFAULTS, ...(process.env.CAROUSEL_ARGS ? JSON.parse(process.env.CAROUSEL_ARGS) : {}) };
  const { AppModule } = require('/app/apps/api/dist/app.module.js');
  const { MetaGraphService } = require('/app/apps/api/dist/modules/meta/meta-graph.service.js');
  const { CryptoService } = require('/app/apps/api/dist/common/crypto/crypto.service.js');
  const { PrismaService } = require('/app/apps/api/dist/modules/prisma/prisma.service.js');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const graph = app.get(MetaGraphService), crypto = app.get(CryptoService), prisma = app.get(PrismaService);
  const acc = await prisma.whatsAppAccount.findFirst({ where: { id: WABA_ACC } });
  const token = crypto.decrypt(acc.accessToken);

  const payload = { to: args.to, type: 'template', template: buildTemplate(args) };
  try {
    const res = await graph.sendMessage(RIDER_PHONE_NUMBER_ID, token, payload);
    console.log('SENT', JSON.stringify(res));
  } catch (e) {
    console.log('SEND_ERR', JSON.stringify(e?.response ?? e?.message ?? String(e)));
    await app.close(); process.exit(1);
  }
  await app.close(); process.exit(0);
})().catch(e => { console.error('FATAL', e?.message || e); process.exit(1); });
