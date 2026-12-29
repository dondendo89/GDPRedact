const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { PDFDocument } = require('pdf-lib');

const API = process.env.REDACTOR_API || 'http://localhost:4000';

// ---------- device identity ----------
const devFile = () => path.join(app.getPath('userData'), 'device.json');
function device() {
  let d;
  try { d = JSON.parse(fs.readFileSync(devFile(), 'utf8')); } catch {}
  if (!d) {
    d = { id: crypto.randomUUID(), secret: crypto.randomBytes(24).toString('hex') };
    fs.mkdirSync(path.dirname(devFile()), { recursive: true });
    fs.writeFileSync(devFile(), JSON.stringify(d));
  }
  return d;
}

async function api(p, method = 'GET', body) {
  const d = device();
  const r = await fetch(API + p, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${d.id}.${d.secret}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 402) throw new Error('INSUFFICIENT_CREDITS');
  if (!r.ok) throw new Error(j.error || `Server error (${r.status})`);
  return j;
}

const handle = (ch, fn) =>
  ipcMain.handle(ch, async (_e, ...a) => {
    try { return { ok: true, data: await fn(...a) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

// ---------- credits ----------
handle('credits:balance', () => api('/register', 'POST'));
handle('credits:checkout', async (packs) => {
  const res = await api('/checkout', 'POST', { packs });
  if (res.url) shell.openExternal(res.url);
  return res;
});

// ---------- AI: free NER from Hugging Face (local, via Transformers.js) ----------
const MODEL = process.env.REDACTOR_MODEL || 'Xenova/bert-base-multilingual-cased-ner-hrl';
let nerPromise = null;
function getNer() {
  if (!nerPromise) {
    nerPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers'); // ESM package
      env.cacheDir = path.join(app.getPath('userData'), 'models');         // downloaded only once
      return pipeline('token-classification', MODEL, {
        dtype: 'q8', // model_quantized.onnx (~178 MB)
        progress_callback: (p) => BrowserWindow.getAllWindows()[0]?.webContents.send('ai:progress', p),
      });
    })().catch((e) => { nerPromise = null; throw e; });
  }
  return nerPromise;
}

function chunkText(text, max = 600) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + max, text.length);
    if (end < text.length) {
      const sp = text.lastIndexOf(' ', end);
      if (sp > i + max / 2) end = sp;
    }
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}

// merges B-/I- tokens into entities: { type, pieces[] } (transformers.js does not return offsets)
function mergeTokens(tokens, minScore = 0.6) {
  const ents = [];
  let cur = null;
  for (const t of tokens.filter((t) => t.entity !== 'O' && t.score >= minScore).sort((a, b) => a.index - b.index)) {
    const [bi, type] = t.entity.includes('-') ? t.entity.split('-') : ['I', t.entity];
    const piece = t.word.replace(/^##/, '');
    if (piece === '[UNK]') { cur = null; continue; }
    if (cur && cur.type === type && bi === 'I' && t.index === cur.last + 1) {
      cur.pieces.push(piece); cur.last = t.index;
    } else {
      cur = { type, pieces: [piece], last: t.index };
      ents.push(cur);
    }
  }
  return ents.map(({ type, pieces }) => ({ type, pieces })).filter((e) => e.pieces.join('').length >= 3);
}

handle('ai:ner', async (text) => {
  const ner = await getNer();
  const seen = new Set(), res = [];
  for (const c of chunkText(text)) {
    if (c.trim().length < 3) continue;
    for (const e of mergeTokens(await ner(c))) {
      const k = e.type + '|' + e.pieces.join('|');
      if (!seen.has(k)) { seen.add(k); res.push(e); }
    }
  }
  return res;
});

// ---------- files ----------
handle('file:open', async () => {
  const r = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled) return [];
  return r.filePaths.map((p) => ({ name: path.basename(p), data: fs.readFileSync(p) }));
});

handle('pdf:export', async ({ name, jobId, pages }) => {
  // 1 token per document, charged upfront (idempotent via jobId)
  await api('/consume', 'POST', { amount: 1, jobId });
  const pdf = await PDFDocument.create();
  for (const p of pages) {
    const img = await pdf.embedJpg(p.jpeg);
    const pg = pdf.addPage([p.w, p.h]);
    pg.drawImage(img, { x: 0, y: 0, width: p.w, height: p.h });
  }
  // no metadata from the original file is copied
  pdf.setTitle(''); pdf.setAuthor(''); pdf.setSubject(''); pdf.setKeywords([]);
  pdf.setProducer('GDPRedact'); pdf.setCreator('GDPRedact');
  const dir = path.join(app.getPath('documents'), 'Redacted PDFs');
  fs.mkdirSync(dir, { recursive: true });
  const base = name.replace(/\.pdf$/i, '');
  let out = path.join(dir, `${base}_redacted.pdf`);
  for (let i = 2; fs.existsSync(out); i++) out = path.join(dir, `${base}_redacted_${i}.pdf`);
  fs.writeFileSync(out, await pdf.save());
  return { path: out };
});

// ---------- sharing ----------
handle('share:reveal', (p) => shell.showItemInFolder(p));
handle('share:mail', (p) => {
  shell.showItemInFolder(p); // drag the file into the email: mailto does not support attachments
  const subject = encodeURIComponent('Document with redacted data');
  const body = encodeURIComponent(`Attached: ${path.basename(p)}\n(drag the file here from the opened folder)`);
  return shell.openExternal(`mailto:?subject=${subject}&body=${body}`);
});
handle('share:saveas', async (p) => {
  const r = await dialog.showSaveDialog({ defaultPath: path.basename(p), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled) return null;
  fs.copyFileSync(p, r.filePath);
  return r.filePath;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1300, height: 860,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.loadFile('renderer/index.html');
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
