require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const PORT = process.env.PORT || 4000;
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
const FREE = +process.env.FREE_TOKENS || 100;      // initial free tokens
const PACK_TOKENS = +process.env.PACK_TOKENS || 100; // tokens per pack
const PACK_CENTS = +process.env.PACK_CENTS || 100;   // pack price: 100 cents = €1
const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;

const db = new Database('credits.db');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, balance INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ledger(ref TEXT PRIMARY KEY, device_id TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT, ts INTEGER NOT NULL);
`);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const getDev = db.prepare('SELECT * FROM devices WHERE id=?');
const addLedger = db.prepare('INSERT INTO ledger(ref,device_id,delta,reason,ts) VALUES(?,?,?,?,?)');
const setBal = db.prepare('UPDATE devices SET balance=balance+? WHERE id=?');
const hasRef = db.prepare('SELECT 1 FROM ledger WHERE ref=?');

const credit = db.transaction((deviceId, delta, ref, reason) => {
  if (hasRef.get(ref)) return false;        // idempotent
  addLedger.run(ref, deviceId, delta, reason, Date.now());
  setBal.run(delta, deviceId);
  return true;
});

const app = express();

// ---- Stripe webhook (raw body, before express.json) ----
app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  if (!stripe) return res.sendStatus(404);
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (e) { return res.status(400).send('Invalid signature'); }
  if (event.type === 'checkout.session.completed') {
    const s = event.data.object;
    if (s.payment_status === 'paid' && s.metadata?.deviceId) {
      const tokens = (+s.metadata.packs || 0) * PACK_TOKENS;
      if (tokens > 0 && getDev.get(s.metadata.deviceId)) credit(s.metadata.deviceId, tokens, 'stripe:' + s.id, 'purchase');
    }
  }
  res.json({ received: true });
});

app.use(express.json());

// ---- auth: Bearer <deviceId>.<secret> ----
function auth(req, res, next) {
  const [id, secret] = (req.headers.authorization || '').replace('Bearer ', '').split('.');
  if (!id || !secret) return res.status(401).json({ error: 'Unauthorized' });
  req.deviceId = id;
  const dev = getDev.get(id);
  if (!dev) {
    if (req.path !== '/register') return res.status(401).json({ error: 'Device not registered' });
    db.prepare('INSERT INTO devices(id,secret_hash,balance,created_at) VALUES(?,?,0,?)').run(id, sha(secret), Date.now());
    credit(id, FREE, 'free:' + id, 'free_tokens');
  } else if (dev.secret_hash !== sha(secret)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  next();
}

app.post('/register', auth, (req, res) => res.json({ balance: getDev.get(req.deviceId).balance }));

app.post('/consume', auth, (req, res) => {
  const amount = Math.floor(+req.body.amount);
  const jobId = String(req.body.jobId || '');
  if (!(amount >= 1 && amount <= 50) || !jobId) return res.status(400).json({ error: 'Invalid request' });
  const tx = db.transaction(() => {
    if (hasRef.get('job:' + jobId)) return 'dup';
    if (getDev.get(req.deviceId).balance < amount) return 'low';
    credit(req.deviceId, -amount, 'job:' + jobId, 'usage');
    return 'ok';
  });
  const r = tx();
  const balance = getDev.get(req.deviceId).balance;
  if (r === 'low') return res.status(402).json({ error: 'Insufficient credits', balance });
  res.json({ balance });
});

app.post('/checkout', auth, async (req, res) => {
  const packs = Math.floor(+req.body.packs);
  if (!(packs >= 1 && packs <= 100)) return res.status(400).json({ error: 'Invalid packs' });
  if (!stripe) { // test mode: credit immediately
    credit(req.deviceId, packs * PACK_TOKENS, 'mock:' + crypto.randomUUID(), 'mock_purchase');
    return res.json({ url: null, balance: getDev.get(req.deviceId).balance });
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: packs,
      price_data: { currency: 'eur', unit_amount: PACK_CENTS, product_data: { name: `${PACK_TOKENS} GDPRedact tokens` } },
    }],
    metadata: { deviceId: req.deviceId, packs: String(packs) },
    success_url: `${PUBLIC_URL}/thanks`,
    cancel_url: `${PUBLIC_URL}/thanks?cancel=1`,
  });
  res.json({ url: session.url });
});

app.get('/thanks', (_req, res) => res.send('<h2>Thank you!</h2><p>You can go back to the app and press ↻ to refresh your balance.</p>'));

app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: 'Internal error' }); });
app.listen(PORT, () => console.log(`Credit server on :${PORT} (${stripe ? 'Stripe' : 'TEST MODE'})`));
