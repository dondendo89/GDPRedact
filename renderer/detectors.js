(function (g) {
  const luhn = (s) => {
    const d = s.replace(/\D/g, '');
    if (d.length < 13 || d.length > 19) return false;
    let sum = 0, alt = false;
    for (let i = d.length - 1; i >= 0; i--) {
      let n = +d[i];
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n; alt = !alt;
    }
    return sum % 10 === 0;
  };

  const TYPES = {
    email: { re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi },
    iban:  { re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g },
    cf:    { re: /\b[A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]\b/gi },
    piva:  { re: /\b(?:IT)?\d{11}\b/g },
    card:  { re: /\b(?:\d[ -]?){12,18}\d\b/g, check: luhn },
    phone: { re: /(?:(?:\+|00)39[\s.-]?)?\b3\d{2}[\s.-]?\d{6,7}\b|(?:(?:\+|00)39[\s.-]?)?\b0\d{1,3}[\s.-]?\d{5,8}\b/g },
    date:  { re: /\b\d{1,2}[\/.-]\d{1,2}[\/.-](?:\d{4}|\d{2})\b/g },
    plate: { re: /\b[A-Z]{2} ?\d{3} ?[A-Z]{2}\b/g },
  };

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function run(text, enabled, terms) {
    const out = [];
    for (const k of enabled) {
      const t = TYPES[k];
      const re = new RegExp(t.re.source, t.re.flags);
      let m;
      while ((m = re.exec(text))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (t.check && !t.check(m[0])) continue;
        out.push({ s: m.index, e: m.index + m[0].length, kind: k });
      }
    }
    for (const term of terms) {
      const re = new RegExp(esc(term), 'gi');
      let m;
      while ((m = re.exec(text))) out.push({ s: m.index, e: m.index + m[0].length, kind: 'custom' });
    }
    return out;
  }
  // entities from the NER model: { type, pieces[] } -> matches in the text (all occurrences)
  function runEntities(text, entities, types) {
    const out = [];
    for (const e of entities) {
      if (!types.includes(e.type)) continue;
      const body = e.pieces.map(esc).join('\\s*');
      let re;
      try { re = new RegExp('(?<![\\p{L}\\p{N}])' + body + '(?![\\p{L}\\p{N}])', 'giu'); } catch { continue; }
      let m;
      while ((m = re.exec(text))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        out.push({ s: m.index, e: m.index + m[0].length, kind: 'ai-' + e.type });
      }
    }
    return out;
  }
  g.Detectors = { run, runEntities };
})(window);
