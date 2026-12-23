// Caption segments [{t: seconds, text}] -> words with start times. Each segment's words are spread over its duration by letter count.
// json3ToWords is a port of parse_json3() in ../arabic/tools/make_lesson.py.
(() => {
  const AR = /[\u0600-\u06FF]/, EDGE = /^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu;
  function segmentsToWords(segs) {
    segs = [...segs].sort((a, b) => a.t - b.t); const words = []; let line = 0;
    segs.forEach((g, i) => {
      const toks = g.text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/\s+/).map((w) => w.replace(EDGE, '')).filter((w) => AR.test(w));
      if (!toks.length) return;
      const dur = Math.min((segs[i + 1]?.t ?? g.t + 4) - g.t, 8) * 0.9 || 2, total = toks.reduce((a, w) => a + w.length, 0); let at = g.t;
      toks.forEach((ar) => { words.push({ ar, t: Math.round(at * 100) / 100, line }); at += (ar.length / total) * dur; });
      line++;
    });
    return words;
  }
  // YouTube json3 captions -> [{ar, t, line}]. Auto captions carry per-word offsets; manual ones are spread by letter count.
  function json3ToWords(data) {
    const words = []; let n = 0;
    for (const ev of data?.events || []) {
      const segs = (ev.segs || []).filter((s) => (s.utf8 || '').trim());
      if (!segs.length) continue;
      const t0 = ev.tStartMs || 0, starts = segs.map((s) => t0 + (s.tOffsetMs || 0)), ends = [...starts.slice(1), t0 + (ev.dDurationMs || 3000)], before = words.length;
      segs.forEach((s, k) => {
        const toks = s.utf8.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/\s+/).map((w) => w.replace(EDGE, '')).filter((w) => AR.test(w));
        const total = toks.reduce((a, w) => a + w.length, 0) || 1, span = Math.max(ends[k] - starts[k], 300) * 0.95; let at = starts[k];
        toks.forEach((ar) => { words.push({ ar, t: Math.round(at / 10) / 100, line: n }); at += (ar.length / total) * span; });
      });
      if (words.length > before) n++;
    }
    words.sort((a, b) => a.t - b.t);
    const ids = new Map(); words.forEach((w) => { if (!ids.has(w.line)) ids.set(w.line, ids.size); w.line = ids.get(w.line); });
    return words;
  }
  globalThis.KalimatWords = { segmentsToWords, json3ToWords };
})();
