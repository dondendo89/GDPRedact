const $ = (s) => document.querySelector(s);
const VIEW = 1.4;   // preview zoom
const EXP = 2;      // export scale (quality)
pdfjsLib.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.js';

const state = { docs: [], cur: -1, page: 0, tool: 'select' };
const canvas = $('#view'), ctx = canvas.getContext('2d');
let base = null, drag = null;

const toast = (m) => ($('#msg').textContent = m || '');

// ---------------- credits ----------------
async function refreshCredits() {
  try { $('#balance').textContent = (await api.balance()).balance; toast(''); }
  catch (e) { $('#balance').textContent = '—'; toast('Credit server unreachable: ' + e.message); }
}
$('#refreshBtn').onclick = refreshCredits;
window.addEventListener('focus', refreshCredits);
$('#packs').oninput = () => {
  const p = Math.max(1, Math.min(100, +$('#packs').value || 1));
  $('#price').textContent = `${p * 100} tokens = €${p}`;
};
$('#buyBtn').onclick = async () => {
  const packs = Math.max(1, Math.min(100, +$('#packs').value || 1));
  try {
    const r = await api.checkout(packs);
    if (r.url) toast('Complete the payment in the browser, then press ↻');
    else { await refreshCredits(); toast('Credits added (test mode)'); }
  } catch (e) { toast(e.message); }
};

// ---------------- loading ----------------
$('#openBtn').onclick = async () => {
  const files = await api.openFiles();
  for (const f of files) {
    const pdf = await pdfjsLib.getDocument({ data: f.data, isEvalSupported: false }).promise;
    state.docs.push({
      name: f.name, pdf, detected: false, out: null,
      pages: Array.from({ length: pdf.numPages }, () => ({ boxes: [] })),
    });
  }
  renderList();
  if (state.cur < 0 && state.docs.length) select(0);
};

function renderList() {
  $('#list').innerHTML = state.docs.map((d, i) => {
    const n = d.pages.reduce((a, p) => a + p.boxes.filter((b) => b.on).length, 0);
    return `<li data-i="${i}" class="${i === state.cur ? 'sel' : ''}">
      <div>${d.name}</div>
      <div class="meta">${d.pdf.numPages} pages · ${n} boxes${d.out ? ' · ✔ exported' : ''}</div>
      ${d.out ? `<div class="acts">
        <button data-a="reveal" data-i="${i}">Show</button>
        <button data-a="mail" data-i="${i}">Email</button>
        <button data-a="saveas" data-i="${i}">Save as</button></div>` : ''}
    </li>`;
  }).join('');
}
$('#list').onclick = async (e) => {
  const btn = e.target.closest('button');
  if (btn) {
    const d = state.docs[+btn.dataset.i];
    try { await api[{ reveal: 'reveal', mail: 'mail', saveas: 'saveAs' }[btn.dataset.a]](d.out); } catch (err) { toast(err.message); }
    return;
  }
  const li = e.target.closest('li');
  if (li) select(+li.dataset.i);
};

async function select(i) { state.cur = i; state.page = 0; renderList(); await showPage(); }

// ---------------- viewing ----------------
async function showPage() {
  const doc = state.docs[state.cur];
  if (!doc) return;
  const page = await doc.pdf.getPage(state.page + 1);
  const vp = page.getViewport({ scale: VIEW });
  base = document.createElement('canvas');
  base.width = canvas.width = vp.width;
  base.height = canvas.height = vp.height;
  await page.render({ canvasContext: base.getContext('2d'), viewport: vp }).promise;
  $('#pageInfo').textContent = `${state.page + 1} / ${doc.pdf.numPages}`;
  draw();
}
function draw() {
  if (!base) return;
  ctx.drawImage(base, 0, 0);
  const doc = state.docs[state.cur];
  for (const b of doc.pages[state.page].boxes) {
    ctx.lineWidth = 1.5;
    if (b.on) { ctx.fillStyle = 'rgba(220,0,0,.40)'; ctx.strokeStyle = '#c00'; ctx.setLineDash([]); ctx.fillRect(b.x * VIEW, b.y * VIEW, b.w * VIEW, b.h * VIEW); }
    else { ctx.strokeStyle = '#888'; ctx.setLineDash([4, 3]); }
    ctx.strokeRect(b.x * VIEW, b.y * VIEW, b.w * VIEW, b.h * VIEW);
  }
  ctx.setLineDash([]);
  if (drag) {
    ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 2;
    ctx.strokeRect(drag.x0 * VIEW, drag.y0 * VIEW, (drag.x1 - drag.x0) * VIEW, (drag.y1 - drag.y0) * VIEW);
  }
}
$('#prev').onclick = () => { if (state.page > 0) { state.page--; showPage(); } };
$('#next').onclick = () => { const d = state.docs[state.cur]; if (d && state.page < d.pdf.numPages - 1) { state.page++; showPage(); } };
$('#toolSelect').onclick = () => setTool('select');
$('#toolDraw').onclick = () => setTool('draw');
function setTool(t) {
  state.tool = t;
  $('#toolSelect').classList.toggle('active', t === 'select');
  $('#toolDraw').classList.toggle('active', t === 'draw');
  canvas.style.cursor = t === 'draw' ? 'crosshair' : 'pointer';
}

canvas.onmousedown = (e) => {
  const doc = state.docs[state.cur]; if (!doc) return;
  const x = e.offsetX / VIEW, y = e.offsetY / VIEW;
  if (state.tool === 'draw') { drag = { x0: x, y0: y, x1: x, y1: y }; return; }
  const boxes = doc.pages[state.page].boxes;
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i];
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) { b.on = !b.on; draw(); renderList(); return; }
  }
};
canvas.onmousemove = (e) => { if (drag) { drag.x1 = e.offsetX / VIEW; drag.y1 = e.offsetY / VIEW; draw(); } };
window.onmouseup = () => {
  if (!drag) return;
  const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
  const w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
  drag = null;
  if (w > 3 && h > 3) state.docs[state.cur].pages[state.page].boxes.push({ x, y, w, h, kind: 'manual', on: true });
  draw(); renderList();
};

// ---------------- detection ----------------
const enabledTypes = () => [...document.querySelectorAll('.t:checked')].map((c) => c.value);
const customTerms = () => $('#terms').value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);

async function findBoxes(tc, vp, enabled, terms, aiTypes) {
  let text = '';
  const ranges = [];
  for (const item of tc.items) {
    const start = text.length;
    text += item.str;
    ranges.push({ item, start, end: text.length });
    text += ' ';
  }
  let matches = Detectors.run(text, enabled, terms);
  if (aiTypes.length && text.trim().length > 2) {
    const ents = await api.ner(text); // Hugging Face model (main process)
    matches = matches.concat(Detectors.runEntities(text, ents, aiTypes));
  }
  const boxes = [];
  for (const m of matches) {
    for (const r of ranges) {
      const len = r.end - r.start;
      if (!len || r.end <= m.s || r.start >= m.e) continue;
      const a = Math.max(m.s, r.start) - r.start;
      const b = Math.min(m.e, r.end) - r.start;
      const tr = pdfjsLib.Util.transform(vp.transform, r.item.transform);
      const h = Math.hypot(tr[2], tr[3]);
      const fullW = r.item.width * vp.scale;
      boxes.push({
        x: tr[4] + (fullW * a) / len - 1,
        y: tr[5] - h * 0.95,
        w: (fullW * (b - a)) / len + 2,
        h: h * 1.25,
        kind: m.kind, on: true,
      });
    }
  }
  return boxes;
}

const aiTypes = () => [...document.querySelectorAll('.ai:checked')].map((c) => c.value);

api.onProgress((p) => {
  if (p.status === 'progress' && p.file) toast(`Downloading the AI model (first time only)… ${Math.round(p.progress || 0)}%`);
  else if (p.status === 'ready') toast('AI model ready');
});

async function detect(doc) {
  const en = enabledTypes(), tm = customTerms(), ai = aiTypes();
  for (let i = 0; i < doc.pdf.numPages; i++) {
    toast(`Analyzing page ${i + 1}/${doc.pdf.numPages}…`);
    const page = await doc.pdf.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const auto = await findBoxes(tc, vp, en, tm, ai);
    doc.pages[i].boxes = doc.pages[i].boxes.filter((b) => b.kind === 'manual').concat(auto);
  }
  doc.detected = true;
  toast('');
}
$('#detectBtn').onclick = async () => {
  const doc = state.docs[state.cur]; if (!doc) return;
  try { await detect(doc); } catch (e) { toast('AI error: ' + e.message); }
  renderList(); draw();
};

// ---------------- export ----------------
async function exportDoc(doc) {
  if (!doc.detected) await detect(doc);
  const pages = [];
  for (let i = 0; i < doc.pdf.numPages; i++) {
    const page = await doc.pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: EXP });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    const cx = c.getContext('2d');
    await page.render({ canvasContext: cx, viewport: vp }).promise;
    cx.fillStyle = '#000';
    for (const b of doc.pages[i].boxes) if (b.on) cx.fillRect(b.x * EXP, b.y * EXP, b.w * EXP, b.h * EXP);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: vp1.width, h: vp1.height });
    c.width = 0;
  }
  const out = await api.exportPdf({ name: doc.name, jobId: crypto.randomUUID(), pages });
  doc.out = out.path;
}

async function runExport(docs) {
  for (const d of docs) {
    try { toast(`Exporting ${d.name}…`); await exportDoc(d); }
    catch (e) {
      toast(e.message === 'INSUFFICIENT_CREDITS' ? 'Out of credits: buy more credits to continue.' : e.message);
      break;
    }
  }
  renderList(); refreshCredits();
  if (!$('#msg').textContent.includes('Out of credits')) toast('Done. Use Show / Email / Save as to share.');
}
$('#exportOne').onclick = () => { const d = state.docs[state.cur]; if (d) runExport([d]); };
$('#exportAll').onclick = () => runExport(state.docs.filter((d) => !d.out));

setTool('select');
refreshCredits();
