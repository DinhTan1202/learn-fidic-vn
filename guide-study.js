import { GUIDE_GLOSSARY } from './data/guide/glossary.js';

const GUIDE_TITLES = {
  '1999': 'FIDIC Contracts Guide (2000) – 1999 Books',
  '2017': 'FIDIC Contracts Guide (2022) – 2017 Books'
};

const BOOK_NAMES = {
  RB: 'Red Book',
  YB: 'Yellow Book',
  SB: 'Silver Book'
};

const TIME_RE = /\b((?:\d+|one|two|three|four|five|six|seven|ten|fourteen|twenty-one|twenty-eight|thirty|forty-two|fifty-six|seventy|eighty-four|ninety|hundred)\s*(?:\(\d+\)\s*)?(?:calendar\s+)?(?:days?|months?|years?|hours?|weeks?))\b|\b\d+(?:\.\d+)?\s?%|\bper cent\b/gi;
const KEY_RE = /\b(important|should be noted|it is essential|essential|must\b|time-bar|time bar|time-barred|deemed|shall be deemed|lapse|lapsed|not be entitled|not entitled|shall be entitled|is entitled|no later than|immediately|failure to|fails to|recommended|it is advisable|significant|final and binding|without delay|as soon as practicable|condition precedent)\b/i;
const TIME_VN_RE = /(\b\d+\s*(?:\(\d+\)\s*)?(?:ngày|tháng|năm|giờ|tuần)\b|\b\d+(?:[.,]\d+)?\s?%)/gi;
const SENT_SPLIT_RE = /(?<=[.;:])\s+/;

const GL = GUIDE_GLOSSARY.map(([en, vn]) => ({
  en,
  vn,
  k: en.toLowerCase()
})).sort((a, b) => b.k.length - a.k.length);

const storage = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }
};

const guideState = {
  route: 'home',
  query: '',
  pendingGo: null,
  ed: '2017',
  hl: true,
  diff: true,
  notes: true,
  gpq: null,
  fc: { i: 0, flip: false },
  autoTranslate: false,
  ...(() => {
    const saved = storage.get('fg-view', {});
    return {
      ed: saved.ed === '1999' ? '1999' : '2017',
      hl: saved.hl !== undefined ? Boolean(saved.hl) : true,
      diff: saved.diff !== undefined ? Boolean(saved.diff) : true,
      notes: saved.notes !== undefined ? Boolean(saved.notes) : true
    };
  })()
};

const cache = {
  ed: {},
  vi: {},
  sum: {},
  notes: null
};

let depsRef = null;
let hostRef = null;
let globalBound = false;
let currentWordSelection = null;
let autoTrSession = (() => {
  try {
    return sessionStorage.getItem('fg-auto') === '1';
  } catch {
    return false;
  }
})();

function esc(v) {
  return depsRef ? depsRef.escapeHtml(v) : String(v ?? '');
}

function getLang() {
  return depsRef?.getLang?.() || 'bi';
}

function trGuide(ed, rawEn) {
  const key = String(rawEn || '').trim();
  if (!key) return '';
  return (cache.vi[ed] && cache.vi[ed][key]) || '';
}

function formatBiLabel(vi, en, sep = ' · ') {
  const lang = getLang();
  if (lang === 'en') return esc(en || vi || '');
  if (lang === 'vi') return esc(vi || en || '');
  if (vi && en && vi !== en) return `${esc(vi)}${sep}${esc(en)}`;
  return esc(vi || en || '');
}

function saveViewPrefs() {
  storage.set('fg-view', {
    ed: guideState.ed,
    hl: guideState.hl,
    diff: guideState.diff,
    notes: guideState.notes
  });
}

function wordsOf(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^a-z0-9' -]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function sid(k, no, i) {
  return `fg-s-${k}-${String(no).replace(/\W+/g, '-')}-${i}`;
}

async function fetchJsonAsset(filename, onProgress) {
  const v = depsRef?.assetVersion || '43';
  const url = `./data/guide/${filename}?v=${v}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${filename}`);
  if (!onProgress || !res.body || !res.body.getReader) {
    return res.json();
  }
  const total = Number(res.headers.get('Content-Length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(got, total);
  }
  const buf = new Uint8Array(got);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.length;
  }
  return JSON.parse(new TextDecoder().decode(buf));
}

async function loadEd(ed, showProg) {
  const lang = getLang();
  const tasks = [];
  if (!cache.ed[ed]) {
    const file = ed === '1999' ? 'g99.json' : 'g17.json';
    tasks.push(
      fetchJsonAsset(file, showProg ? (got, total) => {
        const $lp = document.getElementById('fgLoadPct');
        const $lb = document.getElementById('fgLoadBar');
        if ($lp) {
          $lp.textContent = `${(got / 1048576).toFixed(1)} MB${total ? ` / ${(total / 1048576).toFixed(1)} MB` : ''}`;
        }
        if ($lb) {
          $lb.style.width = `${total ? (got / total) * 100 : Math.min(95, got / 25000)}%`;
        }
      } : null).then((data) => {
        cache.ed[ed] = data;
      })
    );
  }
  if (lang !== 'en' && !cache.vi[ed]) {
    const viFile = ed === '1999' ? 'g99-vi.json' : 'g17-vi.json';
    tasks.push(
      fetchJsonAsset(viFile)
        .then((m) => {
          cache.vi[ed] = m || {};
        })
        .catch(() => {
          cache.vi[ed] = {};
        })
    );
  }
  if (tasks.length) await Promise.all(tasks);
  return cache.ed[ed];
}

async function loadNotes() {
  if (!cache.notes) {
    cache.notes = await fetchJsonAsset('notes.json');
  }
  return cache.notes;
}

async function loadSum(ed) {
  if (!cache.sum[ed]) {
    cache.sum[ed] = await fetchJsonAsset(ed === '1999' ? 's99.json' : 's17.json');
  }
  return cache.sum[ed];
}

function hl(t, isCm) {
  if (!guideState.hl) return esc(t);
  const sents = isCm ? String(t).split(/(?<=[.;:!?])\s+(?=[A-Z“"(•])/) : [String(t)];
  return sents
    .map((x) => {
      TIME_RE.lastIndex = 0;
      let h = esc(x).replace(TIME_RE, (m) => `<mark class="fg-tl">${m}</mark>`);
      if (KEY_RE.test(x)) h = `<span class="fg-kp">${h}</span>`;
      return h;
    })
    .join(' ');
}

function hv(t) {
  let h = esc(t);
  if (!guideState.hl) return h;
  h = h.replace(TIME_VN_RE, (m) => `<mark class="fg-tl">${m}</mark>`);
  h = h.replace(TIME_RE, (m) => (/<|>/.test(m) ? m : `<mark class="fg-tl">${m}</mark>`));
  TIME_RE.lastIndex = 0;
  h = h.replace(/^(Khác RB 2017:|Khác RB 1999:|📌 Tóm tắt:|⏱[^:]*:)/, '<b>$1</b>');
  if (/⏱|⚠|🚩|time-bar|time bar|mất quyền|bắt buộc|condition precedent|deemed|coi như|mặc nhiên/i.test(t)) {
    h = `<span class="fg-kp">${h}</span>`;
  }
  return h;
}

const btBadge = (b) => (b ? `<span class="fg-bt ${b}">${b === 'RB99' ? 'RB 1999' : esc(b)}</span>` : '');
const vxBadge = (v) => {
  const val = (v || '').trim();
  if (!val) return '';
  const y = /^(V|CÓ|Có|✓|Yes)/.test(val);
  const n = /^(X|KHÔNG|Không|—|-)$/.test(val);
  return `<span class="fg-vx ${y ? 'y' : n ? 'n' : ''}">${esc(val)}</span>`;
};
const isSameNote = (v) => /^(Giống|= ?YB|=)/.test((v || '').trim());
const noteCell = (v) => (isSameNote(v) || !v ? `<td class="fg-same">${esc(v || '')}</td>` : `<td>${hv(v)}</td>`);
const matrixCell = (v) => {
  const val = v || '';
  const c = isSameNote(val) ? 'fg-same' : /^(❌|⛔)/.test(val) ? 'fg-bad' : /^✅/.test(val) ? 'fg-good' : '';
  return `<td class="${c}">${hv(val)}</td>`;
};

function bestMatch(p, arr) {
  let best = null;
  let bs = 0;
  const A = new Set(wordsOf(p));
  for (const q of arr) {
    const B = new Set(wordsOf(q));
    let n = 0;
    for (const w of A) if (B.has(w)) n += 1;
    const sc = n / Math.max(1, Math.max(A.size, B.size));
    if (sc > bs) {
      bs = sc;
      best = q;
    }
  }
  return bs > 0.35 ? best : null;
}

function diffP(p, others) {
  if (!guideState.diff || !others.length) return null;
  const ms = others.map((o) => bestMatch(p, o)).filter(Boolean);
  if (!ms.length) return `<span class="fg-dx">${hl(p, false)}</span>`;
  const sets = ms.map((m) => new Set(wordsOf(m)));
  return p
    .split(/(\s+)/)
    .map((tok) => {
      const w = wordsOf(tok)[0];
      if (!w || /^\s+$/.test(tok)) return esc(tok);
      const miss = sets.every((S) => !S.has(w));
      const e = hl(tok, false);
      return miss ? `<u class="fg-df">${e}</u>` : e;
    })
    .join('');
}

function timeRows(c) {
  const out = [];
  c.subs.forEach((s, j) => {
    const seen = new Map();
    for (const b of ['RB', 'YB', 'SB']) {
      for (const p of s.gc[b] || []) {
        for (const x of p.split(/(?<=[.;:])\s+/)) {
          TIME_RE.lastIndex = 0;
          if (TIME_RE.test(x)) {
            const k = wordsOf(x).join(' ');
            if (seen.has(k)) seen.get(k).b.push(b);
            else {
              const r = { s, j, b: [b], t: x };
              seen.set(k, r);
              out.push(r);
            }
          }
        }
      }
    }
  });
  TIME_RE.lastIndex = 0;
  return out;
}

function noteMarks(ed, key, no, j) {
  const M = {};
  if (!cache.notes) return M;
  const L = ((ed === '1999' ? cache.notes.n99 : cache.notes.n17)[key] || {})[no] || [];
  L.forEach((it, i) =>
    (it.m || []).forEach(([jj, b, pi, si]) => {
      if (jj !== j) return;
      const k = `${b}|${pi}|${si}`;
      M[k] = M[k] || [];
      if (!M[k].includes(i)) M[k].push(i);
    })
  );
  return M;
}

function gcP(p, others, MK, b, pi, key, no) {
  const keys = Object.keys(MK).filter((k) => k.startsWith(`${b}|${pi}|`));
  if (!keys.length || !guideState.notes) return diffP(p, others) ?? hl(p, false);
  let sets = null;
  let nomatch = false;
  if (guideState.diff && others.length) {
    const ms = others.map((o) => bestMatch(p, o)).filter(Boolean);
    if (ms.length) sets = ms.map((m) => new Set(wordsOf(m)));
    else nomatch = true;
  }
  const tok = (t) =>
    sets
      ? t
          .split(/(\s+)/)
          .map((x) => {
            const w = wordsOf(x)[0];
            if (!w || /^\s+$/.test(x)) return esc(x);
            const e = hl(x, false);
            return sets.every((S) => !S.has(w)) ? `<u class="fg-df">${e}</u>` : e;
          })
          .join('')
      : hl(t, false);
  const L = ((guideState.ed === '1999' ? cache.notes.n99 : cache.notes.n17)[key] || {})[no] || [];
  const html = p
    .split(SENT_SPLIT_RE)
    .map((x, si) => {
      const ids = MK[`${b}|${pi}|${si}`];
      const h = tok(x);
      if (!ids) return h;
      const tip = ids.map((i) => L[i]?.t || '').join('\n');
      return `<span class="fg-xn" title="${esc(tip)}">${h}</span><button type="button" class="fg-nb" data-fg-nk="${esc(key)}|${esc(no)}|${ids.join(',')}" aria-label="Xem ghi chú">📒</button>`;
    })
    .join(' ');
  return nomatch ? `<span class="fg-dx">${html}</span>` : html;
}

function kbBox(ed, key, s) {
  if (!cache.notes) return '';
  const L = ((ed === '1999' ? cache.notes.n99 : cache.notes.n17)[key] || {})[s.no];
  if (!L || !L.length) return '';
  const by = (k) => L.filter((x) => x.k === k);
  const out = [];

  const tm = by('time');
  if (tm.length) {
    out.push(
      `<h5>⏱ MỐC THỜI GIAN</h5><div class="fg-scroll"><table class="fg-table"><thead><tr><th>Nội dung</th>${
        ed === '1999'
          ? '<th class="RB">RB 1999</th><th>RB 2017 (để so)</th>'
          : '<th class="RB">RB 2017</th><th class="YB">YB 2017</th><th class="SB">SB 2017</th>'
      }</tr></thead><tbody>${tm
        .map(
          (r) =>
            `<tr${r.diff === 'Có' ? ' class="fg-hlrow"' : ''}><td><b>${esc(r.no)}</b> ${esc(r.topic)}${r.note ? `<div class="fg-small fg-muted">${esc(r.note)}</div>` : ''}</td>${
              ed === '1999' ? noteCell(r.RB99) + noteCell(r.RB) : noteCell(r.RB) + noteCell(r.YB) + noteCell(r.SB)
            }</tr>`
        )
        .join('')}</tbody></table></div>`
    );
  }

  const en = by('ent');
  const eo = by('eot');
  if (en.length || eo.length) {
    out.push(
      `<h5>⚖️ QUYỀN KHIẾU NẠI (Entitlement)</h5><div class="fg-scroll"><table class="fg-table"><thead><tr><th>Đoạn / sự kiện</th><th>Bên</th><th>EOT</th><th>Cost</th><th>Profit</th><th>Ghi chú</th></tr></thead><tbody>${en
        .map(
          (r) =>
            `<tr><td>${esc(r.h)}${r.para ? ` <span class="fg-muted fg-small">(${esc(r.para)})</span>` : ''}</td><td>${esc(r.party)}</td><td>${vxBadge(r.eot)}</td><td>${vxBadge(r.cost)}</td><td>${vxBadge(r.profit)}</td><td>${hv(r.rem)}</td></tr>`
        )
        .join('')}${eo
        .map(
          (r) =>
            `<tr><td>${hv(r.ev)}</td><td>Contractor</td><td>${vxBadge(r.eot)}</td><td>${vxBadge(r.cost)}</td><td>${vxBadge(r.profit)}</td><td>${hv(r.rem)}</td></tr>`
        )
        .join('')}</tbody></table></div>`
    );
  }

  const c17 = by('cmp17');
  if (c17.length) {
    out.push(
      `<h5>🔀 KHÁC BIỆT RB – YB – SB 2017</h5><ul>${c17
        .map(
          (r) =>
            `<li class="sub">${esc(r.topic)}</li>${r.YBv || r.YB ? `<li>${btBadge('YB')}${hv(r.YBv || r.YB)}</li>` : ''}${r.SBv || r.SB ? `<li>${btBadge('SB')}${hv(r.SBv || r.SB)}</li>` : ''}`
        )
        .join('')}</ul>`
    );
  }

  const c99 = by('cmp99');
  if (c99.length) {
    out.push(
      `<h5>🔀 KHÁC BIỆT RB – YB – SB 1999</h5><div class="fg-scroll"><table class="fg-table"><thead><tr><th>Chủ đề</th><th class="RB">RB 1999</th><th class="YB">YB 1999</th><th class="SB">SB 1999</th></tr></thead><tbody>${c99
        .map((r) => `<tr><td><b>${esc(r.topic)}</b>${r.note ? `<div>${hv(r.note)}</div>` : ''}</td>${noteCell(r.RB)}${noteCell(r.YB)}${noteCell(r.SB)}</tr>`)
        .join('')}</tbody></table></div>`
    );
  }

  const vs = by('vs');
  if (vs.length) {
    out.push(
      `<h5>🕰️ THAY ĐỔI 1999 → 2017</h5><div class="fg-scroll"><table class="fg-table"><thead><tr><th>Quyển · Sub-Clause</th><th>1999</th><th>2017</th><th>Điểm khác</th></tr></thead><tbody>${vs
        .map(
          (r) =>
            `<tr><td>${btBadge(r.b)}<b>${esc(r.no99)} → ${esc(r.no17)}</b><div class="fg-small fg-muted">${esc(r.topic)}</div></td><td>${hv(r.o)}</td><td>${hv(r.n)}</td><td>${hv(r.d)}</td></tr>`
        )
        .join('')}</tbody></table></div>`
    );
  }

  const cm = L.filter((x) => x.k === 'cm' || x.k === 'cmn');
  if (cm.length) {
    out.push(
      `<h5>🧩 COMPARATIVE MATRIX (YB là gốc)</h5><div class="fg-scroll"><table class="fg-table"><thead><tr><th>Feature</th><th class="RB">Δ RB</th><th class="YB">YB 2017</th><th class="SB">Δ SB</th></tr></thead><tbody>${cm
        .map((r) =>
          r.k === 'cmn'
            ? `<tr class="fg-trap"><td colspan="4">${hv(r.t)}</td></tr>`
            : `<tr><td><b>${esc(r.f)}</b></td>${matrixCell(r.RB)}${matrixCell(r.YB)}${matrixCell(r.SB)}</tr>`
        )
        .join('')}</tbody></table></div>`
    );
  }

  const nt = L.filter((x) => x.k === 'n' || x.k === 'h' || x.k === 'tr');
  if (nt.length) {
    const star = nt.filter((x) => x.k === 'n' && /⏱|📌|⚠|🚩|\d+\s*(ngày|tháng|năm)|time-bar|mất quyền/i.test(x.t));
    const li = (x) =>
      x.k === 'h'
        ? `<li class="sub">${esc(x.t)}</li>`
        : x.k === 'tr'
        ? `<li>${x.b ? btBadge(x.b) : ''}<b>${esc(x.c[0])}</b>: ${x.c.slice(1).map(hv).join(' · ')}</li>`
        : `<li>${x.b && x.b !== 'RB' ? btBadge(x.b) : ''}${hv(x.t)}</li>`;
    if (star.length) out.push(`<h5>⭐ ĐIỂM NHẤN</h5><ul>${star.map(li).join('')}</ul>`);
    out.push(`<details><summary>Ghi chú chi tiết từ file tổng hợp (${nt.filter((x) => x.k !== 'h').length} ý)</summary><ul>${nt.map(li).join('')}</ul></details>`);
  }

  return `<details class="fg-kb" open><summary>📒 Ghi chú ôn tập · ${ed === '1999' ? 'bản 1999' : 'bản 2017'} (từ file Tổng hợp kiến thức)</summary>${out.join('')}</details>`;
}

function clauseNotes(ed, key) {
  if (!cache.notes) return '';
  const C = (ed === '1999' ? cache.notes.c99 : cache.notes.c17)[key];
  if (!C) return '';
  return C.map(
    (t) =>
      `<details class="fg-kb"><summary>📊 ${esc(t.title)}</summary><div class="fg-scroll"><table class="fg-table"><thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows
        .map((r) => `<tr>${r.map((x, i) => (i ? `<td>${hv(x)}</td>` : `<td><b>${esc(x)}</b></td>`)).join('')}</tr>`)
        .join('')}</tbody></table></div></details>`
  ).join('');
}

const hashFor = (k) => `e${guideState.ed.slice(2)}-c${k}`;
const jumpLink = (ed, no, book) =>
  no && /\d+\.\d+/.test(no) ? `<a href="javascript:void(0)" data-fg-jump="${ed}|${esc(no)}|${book || ''}"><b>${esc(no)}</b></a>` : `<b>${esc(no || '')}</b>`;

function renderHomeView() {
  return `
    <h2>Ôn tập FIDIC theo hai cuốn Contract Guide (1999 & 2017)</h2>
    <p class="fg-lead">Mỗi Clause đặt điều kiện chung của <b>Red, Yellow và Silver Book</b> cạnh nhau kèm giải thích của Guide. <mark class="fg-tl">Mốc thời gian</mark> tô đỏ, <span class="fg-kp">câu lưu ý</span> tô vàng, <u class="fg-df">chữ khác nhau giữa các quyển</u> gạch chân, <span class="fg-xn">ghi chú từ file Tổng hợp Excel</span> tô xanh (bấm 📒 để xem). <b>Bấm vào từ tiếng Anh hoặc bôi đen câu bất kỳ</b> để tra nghĩa FIDIC &amp; dịch nhanh bằng AI.</p>
    <div class="fg-grid">
      ${['1999', '2017']
        .map(
          (ed) => `<div class="fg-gcard"><h3>${esc(GUIDE_TITLES[ed])}</h3>
            <a class="fg-bk" href="javascript:void(0)" data-fg-route="e${ed.slice(2)}">
              <span class="fg-spine s-RB"></span><span class="fg-spine s-YB" style="margin-left:-8px"></span><span class="fg-spine s-SB" style="margin-left:-8px"></span>
              <span><b>Red · Yellow · Silver ${ed}</b><small>Mở danh sách Clause (${ed === '1999' ? '22' : '23'} Clauses)</small></span>
            </a></div>`
        )
        .join('')}
    </div>
    <div class="fg-tiles">
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="sum99"><b>📝 1999 Summary</b><small>Ý chính ngắn gọn bản 1999, theo Clause</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="sum17"><b>📝 2017 Summary</b><small>Ý chính ngắn gọn bản 2017, theo Clause</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="time"><b>⏱ 88 Mốc thời gian</b><small>Đối chiếu RB 2017 với RB 1999, YB 2017, SB 2017</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="ent"><b>⚖️ Entitlement Summary</b><small>EOT, Cost, Profit theo từng Sub-Clause</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="matrix"><b>🧩 Comparative Matrix</b><small>Clause 9–12: ΔRB, YB, ΔSB (124 dòng)</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="gp"><b>🏅 Golden Principles (2019)</b><small>5 nguyên tắc vàng, thẻ và trắc nghiệm nhanh</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="terms"><b>📖 ${GL.length} Thuật ngữ Anh–Việt</b><small>Tra cứu nhanh bộ thuật ngữ chuẩn FIDIC</small></a>
      <a class="fg-tile" href="javascript:void(0)" data-fg-route="vocab"><b>🃏 Danh sách từ (${storage.get('fg-vocab', []).length})</b><small>Ôn tập Flashcards &amp; Xuất/Nhập từ vựng</small></a>
    </div>`;
}

function renderGuideParaBlock(ed, rawEn, renderedEnHtml, isCm = false) {
  const lang = getLang();
  const vi = trGuide(ed, rawEn);
  if (lang === 'en' || !vi) return `<p>${renderedEnHtml}</p>`;
  if (lang === 'vi') return `<p class="fg-vi-only">${hv(vi)}</p>`;
  return `<div class="fg-bi-block"><p class="fg-en-p">${renderedEnHtml}</p><p class="fg-vi-p">${hv(vi)}</p></div>`;
}

function renderListView() {
  const g = cache.ed[guideState.ed];
  const ed = guideState.ed;
  return `<h2>${esc(GUIDE_TITLES[ed])}</h2>
    <p class="fg-lead">Chọn một Clause để đọc đối chiếu 3 sách. Mỗi dòng đếm số mốc thời gian có trong điều kiện chung.</p>
    <div class="fg-clist">
      ${g.clauses
        .map((c) => {
          const n = timeRows(c).length;
          const cTitle = formatBiLabel(trGuide(ed, c.t), c.t);
          return `<a class="fg-ci" href="javascript:void(0)" data-fg-route="${hashFor(c.key)}">
            <span class="n">Clause ${esc(c.no)}</span>${cTitle}${n ? ` <span class="fg-tlc">${n} mốc thời gian</span>` : ''}
            <small>${c.subs.map((s) => `${esc(s.no)} ${formatBiLabel(trGuide(ed, s.t), s.t, ' / ')}`).slice(0, 6).join(' · ')}${c.subs.length > 6 ? ' …' : ''}</small>
          </a>`;
        })
        .join('')}
    </div>`;
}

function renderClauseView(key) {
  const g = cache.ed[guideState.ed];
  const ed = guideState.ed;
  const c = g.clauses.find((x) => x.key === key) || g.clauses.find((x) => x.no === key);
  if (!c) return renderListView();
  const i = g.clauses.indexOf(c);
  const tr = timeRows(c);
  const BK = c.books;
  return `<div class="fg-small fg-muted" style="margin-bottom:6px"><a href="javascript:void(0)" data-fg-route="e${ed.slice(2)}">← ${esc(GUIDE_TITLES[ed])}</a></div>
    <h2>Clause ${esc(c.no)}: ${formatBiLabel(trGuide(ed, c.t), c.t)}</h2>
    <div class="fg-tools">
      <button type="button" class="fg-chip ${guideState.hl ? 'on' : ''}" id="fgToggleHl" aria-pressed="${guideState.hl}">🎨 Tô mốc thời gian &amp; câu lưu ý</button>
      <button type="button" class="fg-chip ${guideState.diff ? 'on' : ''}" id="fgToggleDiff" aria-pressed="${guideState.diff}">📐 Gạch chân khác biệt 3 quyển</button>
      <button type="button" class="fg-chip ${guideState.notes ? 'on' : ''}" id="fgToggleNotes" aria-pressed="${guideState.notes}">📒 Tô ghi chú Excel</button>
      <span class="fg-small fg-muted">💡 Bấm hoặc bôi đen chữ tiếng Anh để tra nghĩa</span>
    </div>
    ${
      tr.length
        ? `<details class="fg-intro" open><summary>⏱ Mốc thời gian trong Clause ${esc(c.no)} (${tr.length})</summary><div class="fg-scroll"><table class="fg-table"><thead><tr><th>Sub-Clause</th><th>Quyển</th><th>Nội dung</th></tr></thead><tbody>${tr
            .map(
              (r) =>
                `<tr><td><a href="javascript:void(0)" data-fg-go="${sid(c.key, r.s.no, r.j)}"><b>${esc(r.s.no)}</b></a></td><td style="white-space:nowrap">${r.b.length === 3 ? 'RB · YB · SB' : r.b.join(' · ')}</td><td class="fg-rdt">${esc(r.t).replace(TIME_RE, (m) => `<mark class="fg-tl">${m}</mark>`)}</td></tr>`
            )
            .join('')}</tbody></table></div></details>`
        : ''
    }
    <div class="fg-cl">
      <aside class="fg-rail">${c.subs.map((s, j) => `<a href="javascript:void(0)" data-fg-go="${sid(c.key, s.no, j)}"><b>${esc(s.no)}</b><span>${formatBiLabel(trGuide(ed, s.t), s.t, ' · ')}</span></a>`).join('')}</aside>
      <div class="fg-rd">
        ${clauseNotes(ed, c.key)}
        ${c.intro.length ? `<details class="fg-intro" open><summary>${getLang() === 'en' ? `Guide: introduction to Clause ${esc(c.no)}` : `Giới thiệu Chương ${esc(c.no)} (Guide Introduction)`}</summary>${c.intro.map((t) => renderGuideParaBlock(ed, t, hl(t, true), true)).join('')}</details>` : ''}
        ${c.subs
          .map((s, j) => {
            const showCols = BK.filter((b) => s.gc[b] && s.gc[b].length);
            const MK = noteMarks(ed, c.key, s.no, j);
            const gcHtml = showCols.length
              ? `<div class="fg-gcs n${showCols.length}">${showCols
                  .map((b) => {
                    const others = showCols.filter((o) => o !== b).map((o) => s.gc[o]);
                    const label =
                      ed === '1999'
                        ? { RB: 'CONS – Red Book', YB: 'P&DB – Yellow Book', SB: 'EPCT – Silver Book' }[b]
                        : `${BOOK_NAMES[b]} 2017`;
                    return `<div class="fg-gc ${b}"><h4>${label}</h4>${s.gc[b].map((p, pi) => renderGuideParaBlock(ed, p, gcP(p, others, MK, b, pi, c.key, s.no), false)).join('')}</div>`;
                  })
                  .join('')}</div>`
              : '';
            return `<section class="fg-sc" id="${sid(c.key, s.no, j)}">
              <div class="fg-sch"><span class="no">${esc(s.no)}</span><h3>${formatBiLabel(trGuide(ed, s.t), s.t)}</h3>${s.books.length < 3 ? `<span class="pg">(${s.books.join(', ')})</span>` : ''}${s.pg ? `<span class="pg">Guide p. ${esc(s.pg)}</span>` : ''}</div>
              ${kbBox(ed, c.key, s)}
              ${gcHtml}
              ${s.ref ? `<div class="fg-ref">Earlier FIDIC equivalents: ${esc(s.ref)}</div>` : ''}
              ${s.cm.length ? `<div class="fg-lbl">${getLang() === 'en' ? 'Guide commentary' : 'Bình luận của Contract Guide (Guide commentary)'}</div>${s.cm.map((t) => renderGuideParaBlock(ed, t, hl(t, true), true)).join('')}` : ''}
            </section>`;
          })
          .join('')}
      </div>
    </div>
    <div class="fg-pn">
      ${i > 0 ? `<button type="button" class="act-btn" data-fg-route="${hashFor(g.clauses[i - 1].key)}">← Clause ${esc(g.clauses[i - 1].no)}</button>` : '<span></span>'}
      ${i < g.clauses.length - 1 ? `<button type="button" class="act-btn saved" data-fg-route="${hashFor(g.clauses[i + 1].key)}">Clause ${esc(g.clauses[i + 1].no)} →</button>` : ''}
    </div>`;
}

function renderSummaryView(ed, key) {
  const S = cache.sum[ed];
  const c = S.clauses.find((x) => x.key === key) || S.clauses[0];
  const e2 = ed.slice(2);
  const ci = S.clauses.indexOf(c);
  const lang = getLang();
  const hlt = (t) => (guideState.hl ? esc(t).replace(TIME_RE, (m) => `<mark class="fg-tl">${m}</mark>`) : esc(t));
  return `<h2>📝 ${ed} Summary</h2>
    <p class="fg-lead">Ý chính từng Sub-Clause (${lang === 'bi' ? 'Song ngữ Việt – Anh' : lang === 'vi' ? 'Tiếng Việt' : 'Tiếng Anh'})${
      ed === '2017'
        ? ' · dòng đầu là Red Book 2017; nhãn YB/SB là điểm khác; ⚖️ là quyền khiếu nại'
        : ' · Red Book 1999; Clause 5 và 12 có thêm bản YB/SB'
    }.</p>
    <div class="fg-filt">${S.clauses
      .map(
        (x) =>
          `<button type="button" class="fg-chip ${x.key === c.key ? 'on' : ''}" data-fg-route="sum${e2}-c${x.key}" title="${esc(x.tVi || x.t)}">${esc(x.no)}${x.key.endsWith('b') ? ' YB/SB' : ''}</button>`
      )
      .join('')}</div>
    <h3 style="margin:12px 0 8px">Clause ${esc(c.no)}: ${formatBiLabel(c.tVi, c.t)} <a class="fg-small" href="javascript:void(0)" data-fg-route="e${e2}-c${c.key}">Mở đối chiếu Guide đầy đủ →</a></h3>
    <div class="fg-scroll"><table class="fg-table sumt"><thead><tr><th style="width:230px">Sub-Clause</th><th>Key points</th></tr></thead><tbody>${c.subs
      .map(
        (s) =>
          `<tr><td><a href="javascript:void(0)" data-fg-jump="${ed}|${esc(s.no)}|"><b>${esc(s.no)}</b></a> ${formatBiLabel(s.tVi, s.t)}${s.books.length < 3 ? ` <span class="pg">(${s.books.join(', ')})</span>` : ''}</td><td class="fg-rd" style="font-size:15px">${s.pts
            .map((p) => {
              const badge = p.b ? btBadge(p.b) : '';
              const viHtml = p.tVi ? `<div class="fg-sum-vi">${badge}${hv(p.tVi)}</div>` : '';
              const enHtml = `<div class="${lang === 'bi' && p.tVi ? 'fg-sum-en' : ''}">${lang === 'bi' && p.tVi ? '' : badge}${hlt(p.t)}</div>`;
              if (lang === 'en') return `<div style="margin:2px 0 8px">${badge}${hlt(p.t)}</div>`;
              if (lang === 'vi') return `<div style="margin:2px 0 8px">${viHtml || `${badge}${hlt(p.t)}`}</div>`;
              return `<div style="margin:2px 0 10px">${viHtml}${enHtml}</div>`;
            })
            .join('')}${
            s.ent || s.entVi
              ? `<div class="fg-small" style="margin-top:4px">⚖️ ${
                  lang === 'en'
                    ? esc(s.ent || s.entVi)
                    : lang === 'vi'
                    ? hv(s.entVi || s.ent)
                    : s.entVi && s.ent && s.entVi !== s.ent
                    ? `<span>${hv(s.entVi)}</span> <span class="fg-muted">(${esc(s.ent)})</span>`
                    : esc(s.entVi || s.ent)
                }</div>`
              : ''
          }</td></tr>`
      )
      .join('')}</tbody></table></div>
    <div class="fg-pn">
      ${ci > 0 ? `<button type="button" class="act-btn" data-fg-route="sum${e2}-c${S.clauses[ci - 1].key}">← Clause ${esc(S.clauses[ci - 1].no)}</button>` : '<span></span>'}
      ${ci < S.clauses.length - 1 ? `<button type="button" class="act-btn saved" data-fg-route="sum${e2}-c${S.clauses[ci + 1].key}">Clause ${esc(S.clauses[ci + 1].no)} →</button>` : ''}
    </div>`;
}

function renderTimeView() {
  const t = cache.notes.time;
  return `<h2>⏱ Mốc thời gian (${t.rows.length} mốc)</h2>
    <p class="fg-lead">Đối chiếu Red Book 2017 với Red Book 1999, Yellow Book 2017 và Silver Book 2017. Ô tô đỏ là chỗ khác RB 2017. Bấm số Sub-Clause để nhảy thẳng vào Guide.</p>
    <div class="fg-filt">
      <input class="fg-inp" id="fgTableFilter" type="search" placeholder="Lọc: 28, Notice, Claim, thanh toán…" aria-label="Lọc mốc thời gian" />
      <button type="button" class="fg-chip" id="fgDiffOnly" aria-pressed="false">Chỉ dòng có khác biệt</button>
      <span class="fg-small fg-muted" id="fgFilterCount"></span>
    </div>
    <div class="fg-scroll"><table class="fg-table ft"><thead><tr><th>Sub-Clause</th><th>Nội dung</th><th class="RB">Red Book 2017</th><th class="RB">Red Book 1999</th><th class="YB">Yellow Book 2017</th><th class="SB">Silver Book 2017</th><th>Ghi chú</th></tr></thead><tbody>${t.rows
      .map(
        (r) =>
          `<tr data-k="${esc(r.join(' ').toLowerCase())}" data-d="${r[7] === 'Có' ? 1 : 0}"><td>${jumpLink('2017', r[1], /\(YB/.test(r[1]) ? 'YB' : '')}</td><td><b>${esc(r[2])}</b></td><td>${hv(r[3])}</td>${[4, 5, 6]
            .map((i) => (isSameNote(r[i]) ? `<td class="fg-same">${esc(r[i])}</td>` : `<td class="fg-dif">${hv(r[i])}</td>`))
            .join('')}<td class="fg-small">${hv(r[8])}</td></tr>`
      )
      .join('')}</tbody></table></div>`;
}

function renderEntView() {
  const t = cache.notes.ent;
  const e = cache.notes.eot;
  return `<h2>⚖️ Entitlement Summary</h2>
    <p class="fg-lead">${esc(t.note)}</p>
    <div class="fg-filt">
      <input class="fg-inp" id="fgTableFilter" type="search" placeholder="Lọc theo tên, số Sub-Clause…" aria-label="Lọc entitlement" />
      <button type="button" class="fg-chip on" data-fg-party="">Tất cả</button>
      <button type="button" class="fg-chip" data-fg-party="contractor">Contractor</button>
      <button type="button" class="fg-chip" data-fg-party="employer">Employer</button>
      <span class="fg-small fg-muted" id="fgFilterCount"></span>
    </div>
    <div class="fg-scroll"><table class="fg-table ft"><thead><tr><th class="RB">RB 2017</th><th class="YB">YB 2017</th><th class="SB">SB 2017</th><th>Heading</th><th>Paragraph</th><th>Bên khiếu nại</th><th>EOT</th><th>Cost</th><th>Profit</th><th>Remark</th></tr></thead><tbody>${t.rows
      .map(
        (r) =>
          `<tr data-k="${esc(r.join(' ').toLowerCase())}" data-p="${esc(String(r[5] || '').toLowerCase())}"><td>${jumpLink('2017', r[0], 'RB')}</td><td>${jumpLink('2017', r[1], 'YB')}</td><td>${jumpLink('2017', r[2], 'SB')}</td><td><b>${esc(r[3])}</b></td><td>${esc(r[4])}</td><td>${esc(r[5])}</td><td>${vxBadge(r[6])}</td><td>${vxBadge(r[7])}</td><td>${vxBadge(r[8])}</td><td class="fg-small">${hv(r[9])}</td></tr>`
      )
      .join('')}</tbody></table></div>
    <h3 style="margin-top:26px">${esc(e.title)}</h3>
    <p class="fg-lead">${esc(e.note)}</p>
    <div class="fg-scroll"><table class="fg-table ft"><thead><tr><th class="RB">RB 2017</th><th class="YB">YB 2017</th><th class="SB">SB 2017</th><th>Sub-Clause</th><th>Sự kiện / căn cứ</th><th>EOT</th><th>Cost</th><th>Profit</th><th>Ghi chú</th></tr></thead><tbody>${e.rows
      .map(
        (r) =>
          `<tr data-k="${esc(r.join(' ').toLowerCase())}" data-p="contractor"><td>${jumpLink('2017', r[0], 'RB')}</td><td>${jumpLink('2017', r[1], 'YB')}</td><td>${jumpLink('2017', r[2], 'SB')}</td><td><b>${esc(r[3])}</b></td><td>${hv(r[4])}</td><td>${vxBadge(r[5])}</td><td>${vxBadge(r[6])}</td><td>${vxBadge(r[7])}</td><td class="fg-small">${hv(r[8])}</td></tr>`
      )
      .join('')}</tbody></table></div>`;
}

function renderMatrixView() {
  const t = cache.notes.cm;
  return `<h2>🧩 ${esc(t.title)}</h2>
    <p class="fg-lead" style="white-space:pre-line">${esc(t.note)}</p>
    <div class="fg-filt">
      <input class="fg-inp" id="fgTableFilter" type="search" placeholder="Lọc: 9.4, deemed, Performance Damages…" aria-label="Lọc matrix" />
      <span class="fg-small fg-muted" id="fgFilterCount"></span>
    </div>
    <div class="fg-scroll"><table class="fg-table ft"><thead><tr><th>Sub-Clause</th><th>Feature</th><th class="RB">Δ RB 2017</th><th class="YB">YB 2017 (gốc)</th><th class="SB">Δ SB 2017</th></tr></thead><tbody>${t.rows
      .map((r) => {
        const k = esc(r.join(' ').toLowerCase());
        if (r[0] && !r.slice(1).some(Boolean)) {
          return /^(🚩|⚠|✅|💡)/.test(r[0])
            ? `<tr class="fg-trap" data-k="${k}"><td colspan="5">${hv(r[0])}</td></tr>`
            : `<tr class="fg-sec" data-k="${k}" data-sec="1"><td colspan="5">${esc(r[0])}</td></tr>`;
        }
        return `<tr data-k="${k}"><td>${jumpLink('2017', r[0], 'YB')}</td><td><b>${esc(r[1])}</b></td>${matrixCell(r[2])}${matrixCell(r[3])}${matrixCell(r[4])}</tr>`;
      })
      .join('')}</tbody></table></div>`;
}

function getGpCards() {
  const s = cache.notes.gp.secs.find((x) => /Mục 4/.test(x.no));
  if (!s) return [];
  const out = [];
  let c = null;
  for (const [en, vn] of s.rows) {
    const m = en && en === vn && en.match(/GP\s*(\d)/);
    if (m) {
      c = { n: +m[1], t: vn.replace(/^\S+\s*GP\d:\s*/, ''), en: '', vn: '' };
      out.push(c);
      continue;
    }
    if (c && !c.en && en) {
      c.en = en.replace(/^GP\d:\s*/, '');
      c.vn = vn.replace(/^Nội dung cốt lõi:\s*/, '');
    }
  }
  return out;
}

function renderGpView() {
  const cards = getGpCards();
  const g = cache.notes.gp;
  if (!guideState.gpq && cards.length) {
    guideState.gpq = { i: Math.floor(Math.random() * cards.length), ans: null, score: 0, n: 0 };
  }
  const q = cards[guideState.gpq?.i || 0];
  const lang = getLang();
  return `<h2>🏅 FIDIC Golden Principles (2019)</h2>
    <p class="fg-lead">Năm Nguyên tắc Vàng mà Điều kiện Riêng không được vi phạm. Ôn bằng thẻ, làm câu hỏi nhanh bên dưới, rồi đọc bản song ngữ đầy đủ.</p>
    <div class="fg-gpgrid">${cards
      .map(
        (c) =>
          `<div class="fg-gpc fg-rd" style="font-size:15px"><b>GP${c.n}</b> · <span style="font-size:13.5px">${esc(c.t)}</span>${
            lang === 'vi'
              ? `<p class="fg-vi-only" style="margin:6px 0 0">${esc(c.vn)}</p>`
              : lang === 'en'
              ? `<p style="margin:6px 0 0">${esc(c.en)}</p>`
              : `<p style="margin:6px 0 4px">${esc(c.en)}</p><p class="fg-vi-p">${esc(c.vn)}</p>`
          }</div>`
      )
      .join('')}</div>
    ${
      q
        ? `<h3>Câu hỏi nhanh: đây là GP nào?</h3>
           <div class="fg-card fg-qz" style="cursor:default;min-height:170px;margin-bottom:16px">
             <span class="fg-small fg-muted">Điểm: ${guideState.gpq.score}/${guideState.gpq.n}</span>
             <div class="q" style="font-size:clamp(17px,2.1vw,21px)">${lang === 'vi' ? esc(q.vn) : esc(q.en)}</div>
             ${lang === 'bi' ? `<div class="fg-vi-p" style="font-size:14px">${esc(q.vn)}</div>` : ''}
             <div class="fg-ctr">${cards
               .map(
                 (c) =>
                   `<button type="button" class="act-btn ${guideState.gpq.ans != null ? (c.n === q.n ? 'fg-ok-btn' : c.n === guideState.gpq.ans ? 'fg-no-btn' : '') : ''}" data-fg-gpa="${c.n}">GP${c.n}</button>`
               )
               .join('')}</div>
             ${
               guideState.gpq.ans != null
                 ? `<div style="font-size:14.5px"><b>GP${q.n}: ${esc(q.t)}</b><br>${esc(q.vn)}</div>
                    <div class="fg-ctr"><button type="button" class="act-btn saved" data-fg-gpa="next">Câu tiếp →</button></div>`
                 : ''
             }
           </div>`
        : ''
    }
    ${g.secs
      .map(
        (s) =>
          `<details class="fg-intro" ${/Mục 4/.test(s.no) ? 'open' : ''}><summary>${esc(/^\d/.test(s.no) ? `Mục ${s.no}` : s.no)}: ${esc(s.t)}</summary><div class="fg-scroll"><table class="fg-table fg-two"><tbody>${s.rows
            .map(([en, vn]) =>
              en && en === vn
                ? `<tr class="fg-sec"><td colspan="2">${esc(en)}</td></tr>`
                : `<tr${/^GP\d/.test(en) ? ' class="fg-hlrow"' : ''}><td>${en ? hl(en, true) : ''}</td><td>${hv(vn)}</td></tr>`
            )
            .join('')}</tbody></table></div></details>`
      )
      .join('')}`;
}

function renderTermsView() {
  const sorted = [...GL].sort((a, b) => a.k.localeCompare(b.k));
  return `<h2>📖 Thuật ngữ FIDIC Anh – Việt (${GL.length})</h2>
    <p class="fg-lead">${GL.length} thuật ngữ chuẩn dùng trong hợp đồng FIDIC và khi bấm tra nhanh trong bài đọc Guide.</p>
    <input class="fg-inp" id="fgTermsFilter" type="search" placeholder="Lọc thuật ngữ (Anh hoặc Việt)…" aria-label="Lọc thuật ngữ" />
    <div class="fg-scroll" style="margin-top:12px"><table class="fg-table"><thead><tr><th>English</th><th>Tiếng Việt</th></tr></thead><tbody id="fgTermsBody">${sorted
      .map((t) => `<tr data-k="${esc(`${t.en} ${t.vn}`.toLowerCase())}"><td><b>${esc(t.en)}</b></td><td>${esc(t.vn)}</td></tr>`)
      .join('')}</tbody></table></div>`;
}

function renderVocabView() {
  const V = storage.get('fg-vocab', []);
  if (guideState.fc.i >= V.length) guideState.fc.i = 0;
  const c = V[guideState.fc.i];
  return `<h2>🃏 Danh sách từ vựng (${V.length})</h2>
    ${
      !V.length
        ? `<p class="fg-lead">Chưa có từ nào. Khi đọc Contract Guide, hãy bấm vào từ tiếng Anh hoặc bôi đen cụm từ, sau đó bấm <b>“＋ Thêm vào danh sách từ”</b> để ôn bằng Flashcard.</p>`
        : `<p class="fg-lead">Bấm vào thẻ (hoặc phím Space) để lật mặt. Dùng mũi tên ← → để chuyển thẻ.</p>
           <div class="fg-card" id="fgFlashCard" role="button" tabindex="0">
             <span class="fg-small fg-muted">${guideState.fc.i + 1} / ${V.length}${c.src ? ` · ${esc(c.src)}` : ''}</span>
             ${
               guideState.fc.flip
                 ? `<div style="font-size:18px;white-space:pre-line">${esc(c.vn || '(chưa có nghĩa)')}</div>${c.ctx ? `<div class="fg-small fg-muted" style="font-family:'Source Serif 4',serif">“${esc(c.ctx)}”</div>` : ''}`
                 : `<div class="q">${esc(c.en)}</div>`
             }
           </div>
           <div class="fg-ctr">
             <button type="button" class="act-btn" data-fg-v="prev">← Trước</button>
             <button type="button" class="act-btn saved" data-fg-v="flip">🔄 Lật thẻ</button>
             <button type="button" class="act-btn" data-fg-v="next">Sau →</button>
             <button type="button" class="act-btn" data-fg-v="shuf">🔀 Xáo</button>
             <button type="button" class="act-btn" data-fg-v="copy">📋 Sao chép danh sách</button>
           </div>
           <div class="fg-scroll" style="margin-top:18px"><table class="fg-table"><thead><tr><th>English</th><th>Tiếng Việt</th><th>Nguồn</th><th></th></tr></thead><tbody>${V.map(
             (v, i) => `<tr><td><b>${esc(v.en)}</b></td><td style="white-space:pre-line">${esc(v.vn)}</td><td class="fg-small fg-muted">${esc(v.src || '')}</td><td><button type="button" class="fg-chip" data-fg-del="${i}">Xóa</button></td></tr>`
           ).join('')}</tbody></table></div>`
    }
    <details class="fg-intro" style="margin-top:18px" ${V.length ? '' : 'open'}>
      <summary>📤 Xuất / 📥 Nhập danh sách từ</summary>
      <div class="fg-filt">
        <button type="button" class="act-btn" id="fgVocabExpBtn" ${V.length ? '' : 'disabled'}>📤 Xuất (${V.length} từ)</button>
        <button type="button" class="act-btn" id="fgVocabExpCopyBtn" hidden>Sao chép</button>
        <span class="fg-small fg-muted" id="fgVocabExpMsg"></span>
      </div>
      <textarea id="fgVocabExpTxt" class="fg-inp" style="width:100%;height:80px;padding:8px;font-size:12.5px" readonly hidden></textarea>
      <textarea id="fgVocabImpTxt" class="fg-inp" style="width:100%;height:80px;padding:8px;font-size:12.5px;margin-top:8px" placeholder="Dán chuỗi FIDIC-VOCAB… hoặc danh sách tab Anh[Tab]Việt…"></textarea>
      <div class="fg-filt">
        <button type="button" class="act-btn saved" id="fgVocabImpBtn">📥 Nhập danh sách</button>
        <span class="fg-small" id="fgVocabImpMsg"></span>
      </div>
    </details>`;
}

function renderSearchView() {
  const q = guideState.query.trim();
  if (q.length < 3) {
    return `<h2>🔍 Tìm trong Contract Guide</h2><p class="fg-lead">Gõ ít nhất 3 ký tự tiếng Anh hoặc tiếng Việt (VD: <code>time-bar</code>, <code>DAAB</code>, <code>Taking-Over</code>, <code>Thông báo Khiếu nại</code>) vào ô tìm kiếm phía trên để tra xuyên suốt hai cuốn Guide 1999 &amp; 2017.</p>`;
  }
  const ql = q.toLowerCase();
  const hits = [];
  for (const ed of ['1999', '2017']) {
    for (const c of cache.ed[ed]?.clauses || []) {
      c.subs.forEach((s, j) => {
        const texts = [...Object.values(s.gc || {}).flat(), ...(s.cm || [])];
        for (const t of texts) {
          const vi = trGuide(ed, t);
          const iEn = t.toLowerCase().indexOf(ql);
          const iVi = vi ? vi.toLowerCase().indexOf(ql) : -1;
          if (iEn >= 0 || iVi >= 0) {
            const src = iVi >= 0 ? vi : t;
            const i = iVi >= 0 ? iVi : iEn;
            const alt = iVi >= 0 ? t : vi;
            hits.push({ ed, c, s, j, t: src, alt, i });
            break;
          }
        }
      });
    }
  }
  return `<h2>🔍 Kết quả Guide cho “${esc(q)}”</h2>
    <p class="fg-small fg-muted">${hits.length} Sub-Clause phù hợp (hiển thị tối đa 250)</p>
    <div class="fg-res">${
      hits
        .slice(0, 250)
        .map((h) => {
          const a = Math.max(0, h.i - 90);
          const b = Math.min(h.t.length, h.i + q.length + 140);
          const subTitle = formatBiLabel(trGuide(h.ed, h.s.t), h.s.t);
          return `<a href="javascript:void(0)" data-fg-jump="${h.ed}|${esc(h.s.no)}|">
            <small>${h.ed} · Clause ${esc(h.c.no)} · ${esc(h.s.no)} ${subTitle}</small>
            <div>${a ? '…' : ''}${esc(h.t.slice(a, h.i))}<mark class="fg-hit">${esc(h.t.slice(h.i, h.i + q.length))}</mark>${esc(h.t.slice(h.i + q.length, b))}…</div>
            ${h.alt && getLang() === 'bi' ? `<div class="fg-small fg-muted" style="margin-top:3px">${esc(h.alt.slice(0, 180))}${h.alt.length > 180 ? '…' : ''}</div>` : ''}
          </a>`;
        })
        .join('') || '<p>Không tìm thấy trong hai cuốn Guide.</p>'
    }</div>`;
}

function ensurePopups() {
  if (!document.getElementById('fgWordPop')) {
    const pop = document.createElement('div');
    pop.id = 'fgWordPop';
    pop.className = 'fg-pop';
    pop.hidden = true;
    pop.innerHTML = `<button type="button" class="fg-pop-x" id="fgPopClose" aria-label="Đóng">×</button>
      <div class="fg-pop-en" id="fgPopEn"></div>
      <div class="fg-pop-g" id="fgPopGloss"></div>
      <div class="fg-pop-ai" id="fgPopAi" hidden></div>
      <div class="fg-pop-row">
        <button type="button" class="act-btn saved" id="fgAskAiBtn">🤖 Dịch bằng AI</button>
        <button type="button" class="act-btn" id="fgSaveWordBtn">＋ Thêm vào danh sách từ</button>
      </div>`;
    document.body.appendChild(pop);
  }
  if (!document.getElementById('fgNotePop')) {
    const npop = document.createElement('div');
    npop.id = 'fgNotePop';
    npop.className = 'fg-pop fg-npop';
    npop.hidden = true;
    document.body.appendChild(npop);
  }
}

export function hideGuidePopups() {
  const wp = document.getElementById('fgWordPop');
  const np = document.getElementById('fgNotePop');
  if (wp) wp.hidden = true;
  if (np) np.hidden = true;
  currentWordSelection = null;
}

function glossFor(text) {
  const k = text.toLowerCase().replace(/[’']/g, "'").replace(/[.,;:]+$/, '').trim();
  const exact = GL.filter((g) => g.k.replace(/[’']/g, "'") === k);
  if (exact.length) return exact;
  const out = [];
  let rest = ` ${k} `;
  for (const g of GL) {
    const gk = g.k.replace(/[’']/g, "'");
    const re = new RegExp(`[^a-z]${gk.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}s?[^a-z]`);
    if (re.test(rest)) {
      out.push(g);
      rest = rest.replace(re, ' # ');
      if (out.length >= 5) break;
    }
  }
  return out;
}

async function translateWordWithAi() {
  if (!currentWordSelection) return;
  const $ai = document.getElementById('fgPopAi');
  const $btn = document.getElementById('fgAskAiBtn');
  if (!depsRef?.getGeminiKey?.()) {
    if ($ai) {
      $ai.hidden = false;
      $ai.textContent = 'Nhập Gemini API Key trong Trợ lý AI để dịch theo ngữ cảnh.';
    }
    depsRef?.openAiSettings?.();
    return;
  }
  const mine = currentWordSelection;
  $ai.hidden = false;
  $ai.textContent = '⏳ Đang dịch bằng Gemini…';
  if ($btn) $btn.disabled = true;
  const short = mine.text.split(/\s+/).length <= 6;
  const prompt = `You translate English from the FIDIC Contracts Guide into Vietnamese for a Vietnamese engineer preparing for a FIDIC/FCCM exam.
Selected text: """${mine.text}"""
Sentence it appears in: """${(mine.ctx || '').slice(0, 600)}"""
Use standard Vietnamese FIDIC terminology: Employer = Chủ đầu tư; Contractor = Nhà thầu; Engineer = Kỹ sư; Employer's Representative = Đại diện Chủ đầu tư; Notice = Thông báo; Claim = Khiếu nại; Variation = Thay đổi; Time for Completion = Thời gian hoàn thành; Taking-Over Certificate = Chứng chỉ Bàn giao; Performance Security = Bảo đảm thực hiện hợp đồng; Cost = Chi phí; Contract Price = Giá Hợp đồng.
${short ? 'Line 1: Vietnamese meaning (keep English in brackets if defined FIDIC term). Line 2: one short Vietnamese sentence explaining its meaning in this context.' : 'Give an accurate, natural Vietnamese translation of the selected text only.'}
Plain text only, no markdown.`;

  try {
    const res = await depsRef.askGemini(prompt);
    const out = String(res || '').trim();
    if (!autoTrSession) {
      autoTrSession = true;
      try {
        sessionStorage.setItem('fg-auto', '1');
      } catch {}
    }
    if (currentWordSelection === mine && $ai) {
      $ai.textContent = out;
      mine.vn = out;
    }
    const cacheMap = storage.get('fg-tr', {});
    cacheMap[mine.text.toLowerCase()] = out;
    const keys = Object.keys(cacheMap);
    if (keys.length > 600) delete cacheMap[keys[0]];
    storage.set('fg-tr', cacheMap);
  } catch (err) {
    if (currentWordSelection === mine && $ai) {
      $ai.textContent = `⚠️ ${err.message || 'Không dịch được'}`;
    }
  } finally {
    if ($btn) $btn.disabled = false;
  }
}

function showWordPop(text, rect, ctx, src) {
  ensurePopups();
  const pop = document.getElementById('fgWordPop');
  const gl = glossFor(text);
  currentWordSelection = {
    text,
    ctx,
    src,
    vn: gl.length && gl[0].k === text.toLowerCase().trim() ? gl[0].vn : ''
  };
  document.getElementById('fgPopEn').textContent = text;
  document.getElementById('fgPopGloss').innerHTML = gl.length
    ? gl.map((g) => `<div><b>${esc(g.en)}</b>: ${esc(g.vn)}</div>`).join('')
    : '<div class="fg-muted fg-small">Không có trong bảng thuật ngữ.</div>';
  const $ai = document.getElementById('fgPopAi');
  const cached = storage.get('fg-tr', {})[text.toLowerCase()];
  if (cached) {
    $ai.hidden = false;
    $ai.textContent = cached;
    currentWordSelection.vn = cached;
  } else {
    $ai.hidden = true;
    $ai.textContent = '';
  }
  const hasWord = storage.get('fg-vocab', []).some((v) => v.en.toLowerCase() === text.toLowerCase());
  document.getElementById('fgSaveWordBtn').textContent = hasWord ? 'Đã có trong danh sách ✓' : '＋ Thêm vào danh sách từ';
  pop.hidden = false;
  if (window.innerWidth > 700 && rect) {
    const w = pop.offsetWidth || 340;
    const hh = pop.offsetHeight || 180;
    const x = Math.min(window.innerWidth - w - 12, Math.max(12, rect.left));
    let y = rect.bottom + 8;
    if (y + hh > window.innerHeight - 8) y = Math.max(8, rect.top - hh - 8);
    pop.style.left = `${x}px`;
    pop.style.top = `${y}px`;
  }
  if (!cached && autoTrSession && depsRef?.getGeminiKey?.()) {
    translateWordWithAi();
  }
}

function showNotePop(btn) {
  ensurePopups();
  const npop = document.getElementById('fgNotePop');
  const [key, no, ids] = btn.dataset.fgNk.split('|');
  const L = ((guideState.ed === '1999' ? cache.notes.n99 : cache.notes.n17)[key] || {})[no] || [];
  npop.innerHTML = `<button type="button" class="fg-pop-x" data-fg-npx="1" aria-label="Đóng">×</button>
    <div class="fg-lbl" style="margin-top:0">📒 Ghi chú ôn tập · ${esc(no)}</div>
    ${ids
      .split(',')
      .map((i) => L[Number(i)])
      .filter(Boolean)
      .map((it) => `<div style="margin:6px 0">${it.b && it.b !== 'RB' ? btBadge(it.b) : ''}${hv(it.t)}</div>`)
      .join('')}`;
  npop.hidden = false;
  if (window.innerWidth > 700) {
    const r = btn.getBoundingClientRect();
    const w = npop.offsetWidth || 380;
    const h = npop.offsetHeight || 200;
    const x = Math.min(window.innerWidth - w - 12, Math.max(12, r.left - w / 2));
    let y = r.bottom + 6;
    if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 6);
    npop.style.left = `${x}px`;
    npop.style.top = `${y}px`;
  }
}

function handleTextSelection() {
  if (!document.getElementById('fgRoot')) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  if (!text || text.length > 500 || !/[A-Za-z]/.test(text)) return;
  const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  if (!node || !node.closest('.fg-rd,.fg-two,.fg-qz') || node.closest('.fg-pop')) return;
  const wp = document.getElementById('fgWordPop');
  if (currentWordSelection && currentWordSelection.text === text && wp && !wp.hidden) return;
  const p = node.closest('p,li,td') || node;
  const sec = node.closest('section');
  const src = sec ? `${guideState.ed} · SC ${sec.querySelector('.no')?.textContent || ''}` : '';
  const para = p.textContent || '';
  const i = para.indexOf(text);
  let ctx = para;
  if (i >= 0) {
    const a = Math.max(para.lastIndexOf('. ', i) + 1, 0);
    let b = para.indexOf('. ', i + text.length);
    b = b < 0 ? para.length : b + 1;
    ctx = para.slice(a, b).trim();
  }
  showWordPop(text, sel.getRangeAt(0).getBoundingClientRect(), ctx, src);
}

function caretAtPoint(x, y) {
  if (document.caretPositionFromPoint) {
    const c = document.caretPositionFromPoint(x, y);
    return c && { node: c.offsetNode, off: c.offset };
  }
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    return r && { node: r.startContainer, off: r.startOffset };
  }
  return null;
}

function bindGlobalGuideListeners() {
  if (globalBound) return;
  globalBound = true;
  ensurePopups();

  let selTimer;
  const debouncedSel = () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(handleTextSelection, 220);
  };

  document.addEventListener('mouseup', (e) => {
    if (!document.getElementById('fgRoot')) return;
    if (!e.target.closest('.fg-pop')) debouncedSel();
  });
  document.addEventListener('touchend', (e) => {
    if (!document.getElementById('fgRoot')) return;
    if (!e.target.closest('.fg-pop')) setTimeout(handleTextSelection, 280);
  });
  document.addEventListener('mousedown', (e) => {
    const wp = document.getElementById('fgWordPop');
    const np = document.getElementById('fgNotePop');
    if (wp && !wp.hidden && !e.target.closest('#fgWordPop')) wp.hidden = true;
    if (np && !np.hidden && !e.target.closest('#fgNotePop,.fg-nb')) np.hidden = true;
  });

  document.getElementById('fgPopClose')?.addEventListener('click', hideGuidePopups);
  document.getElementById('fgAskAiBtn')?.addEventListener('click', translateWordWithAi);
  document.getElementById('fgSaveWordBtn')?.addEventListener('click', () => {
    if (!currentWordSelection) return;
    const V = storage.get('fg-vocab', []);
    if (!V.some((v) => v.en.toLowerCase() === currentWordSelection.text.toLowerCase())) {
      const glossText = [...document.querySelectorAll('#fgPopGloss div')].map((d) => d.textContent).join('\n');
      V.unshift({
        en: currentWordSelection.text,
        vn: currentWordSelection.vn || document.getElementById('fgPopAi')?.textContent || glossText,
        ctx: (currentWordSelection.ctx || '').slice(0, 300),
        src: currentWordSelection.src,
        at: Date.now()
      });
      storage.set('fg-vocab', V);
    }
    const btn = document.getElementById('fgSaveWordBtn');
    if (btn) btn.textContent = 'Đã thêm vào danh sách ✓';
    const navVoc = document.querySelector('#fgRoot [data-fg-route="vocab"]');
    if (navVoc) navVoc.textContent = `🃏 Danh sách từ (${V.length})`;
  });

  document.addEventListener('click', (e) => {
    const npBtn = e.target.closest('[data-fg-npx]');
    if (npBtn) {
      const np = document.getElementById('fgNotePop');
      if (np) np.hidden = true;
      return;
    }
    if (!document.getElementById('fgRoot')) return;
    if (e.target.closest('a,button,input,select,summary,.fg-pop,#fgFlashCard')) return;
    if (!e.target.closest('.fg-rd,.fg-two,.fg-qz')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const c = caretAtPoint(e.clientX, e.clientY);
    if (!c || !c.node || c.node.nodeType !== 3) return;
    const t = c.node.data;
    const W = /[A-Za-z’'-]/;
    let a = c.off;
    let b = c.off;
    while (a > 0 && W.test(t[a - 1])) a -= 1;
    while (b < t.length && W.test(t[b])) b += 1;
    if (b - a < 2) return;
    let best = [a, b];
    const wr = /[A-Za-z’'-]+/g;
    const toks = [];
    let m;
    while ((m = wr.exec(t))) toks.push([m.index, m.index + m[0].length]);
    const k = toks.findIndex((x) => x[0] === a);
    if (k >= 0) {
      for (let i = Math.max(0, k - 3); i <= k; i += 1) {
        for (let j = k; j < Math.min(toks.length, i + 4); j += 1) {
          if (i === j) continue;
          const ph = t.slice(toks[i][0], toks[j][1]).replace(/\s+/g, ' ').toLowerCase().replace(/’/g, "'");
          if (GL.some((g) => g.k === ph) && toks[j][1] - toks[i][0] > best[1] - best[0]) {
            best = [toks[i][0], toks[j][1]];
          }
        }
      }
    }
    const r = document.createRange();
    r.setStart(c.node, best[0]);
    r.setEnd(c.node, best[1]);
    sel.removeAllRanges();
    sel.addRange(r);
    handleTextSelection();
  });

  document.addEventListener('keydown', (e) => {
    if (!document.getElementById('fgRoot')) return;
    if (e.key === 'Escape') {
      hideGuidePopups();
      return;
    }
    if (guideState.route === 'vocab' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
      if (e.key === ' ') {
        e.preventDefault();
        vocabAction('flip');
      } else if (e.key === 'ArrowRight') {
        vocabAction('next');
      } else if (e.key === 'ArrowLeft') {
        vocabAction('prev');
      }
    }
  });
}

function vocabAction(act) {
  const V = storage.get('fg-vocab', []);
  if (!V.length) return;
  if (act === 'flip') guideState.fc.flip = !guideState.fc.flip;
  else if (act === 'next') {
    guideState.fc.i = (guideState.fc.i + 1) % V.length;
    guideState.fc.flip = false;
  } else if (act === 'prev') {
    guideState.fc.i = (guideState.fc.i - 1 + V.length) % V.length;
    guideState.fc.flip = false;
  } else if (act === 'shuf') {
    for (let i = V.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [V[i], V[j]] = [V[j], V[i]];
    }
    storage.set('fg-vocab', V);
    guideState.fc.i = 0;
    guideState.fc.flip = false;
  } else if (act === 'copy') {
    const txt = V.map((v) => `${v.en}\t${(v.vn || '').replace(/\n/g, ' ')}`).join('\n');
    navigator.clipboard?.writeText(txt).then(() => depsRef?.showToast?.('Đã sao chép danh sách từ!')).catch(() => {});
    return;
  }
  renderCurrentRoute();
}

function bindTopBarEventsOnce(root) {
  if (!root || root.dataset.topBound === '1') return;
  root.dataset.topBound = '1';

  let qTimer;
  const $sq = document.getElementById('fgSearchInp');
  $sq?.addEventListener('input', () => {
    guideState.query = $sq.value;
    clearTimeout(qTimer);
    qTimer = setTimeout(async () => {
      guideState.route = 'search';
      if (guideState.query.trim().length >= 3) {
        await Promise.all([loadEd('1999'), loadEd('2017')]);
      }
      renderCurrentRoute(true);
    }, 320);
  });

  root.querySelectorAll('[data-fg-ed]').forEach((b) =>
    b.addEventListener('click', () => {
      guideState.ed = b.dataset.fgEd;
      saveViewPrefs();
      const m = guideState.route.match(/^e(99|17)(?:-c(\w+))?$/);
      guideState.route = `e${guideState.ed.slice(2)}${m && m[2] ? `-c${m[2]}` : ''}`;
      renderCurrentRoute();
    })
  );

  root.querySelectorAll('.fg-nav [data-fg-route]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      hideGuidePopups();
      guideState.route = el.dataset.fgRoute;
      renderCurrentRoute();
    })
  );
}

function bindMainContentEvents() {
  const main = document.getElementById('fgMain');
  if (!main) return;

  // Live filter for Time / Entitlement / Matrix tables
  const ff = document.getElementById('fgTableFilter');
  if (ff) {
    let party = '';
    let diffOnly = false;
    const run = () => {
      const q = ff.value.trim().toLowerCase();
      let n = 0;
      main.querySelectorAll('table.ft tbody tr').forEach((tr) => {
        const ok =
          (!q || (tr.dataset.k || '').includes(q)) &&
          (!party || (tr.dataset.p || '').includes(party)) &&
          (!diffOnly || tr.dataset.d === '1') &&
          !(q && tr.dataset.sec);
        tr.hidden = !ok;
        if (ok && !tr.dataset.sec) n += 1;
      });
      const $cnt = document.getElementById('fgFilterCount');
      if ($cnt) $cnt.textContent = `${n} dòng`;
    };
    ff.addEventListener('input', run);
    main.querySelectorAll('[data-fg-party]').forEach((b) =>
      b.addEventListener('click', () => {
        party = b.dataset.fgParty;
        main.querySelectorAll('[data-fg-party]').forEach((x) => x.classList.toggle('on', x === b));
        run();
      })
    );
    document.getElementById('fgDiffOnly')?.addEventListener('click', (e) => {
      diffOnly = !diffOnly;
      e.target.classList.toggle('on', diffOnly);
      e.target.setAttribute('aria-pressed', String(diffOnly));
      run();
    });
    run();
  }

  // Filter terms table
  document.getElementById('fgTermsFilter')?.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim();
    main.querySelectorAll('#fgTermsBody tr').forEach((tr) => {
      tr.hidden = Boolean(q) && !(tr.dataset.k || '').includes(q);
    });
  });

  main.querySelectorAll('[data-fg-route]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      hideGuidePopups();
      guideState.route = el.dataset.fgRoute;
      renderCurrentRoute();
    })
  );

  main.querySelectorAll('[data-fg-go]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById(el.dataset.fgGo)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    })
  );

  main.querySelectorAll('[data-fg-jump]').forEach((el) =>
    el.addEventListener('click', async (e) => {
      e.preventDefault();
      const [ed, no, book] = el.dataset.fgJump.split('|');
      await loadEd(ed, true);
      const g = cache.ed[ed];
      const n = (no.match(/\d+\.\d+/) || [])[0];
      if (!n || !g) return;
      let hit = null;
      for (const c of g.clauses) {
        c.subs.forEach((s, j) => {
          if (!hit && s.no === n && (!book || s.books.includes(book))) hit = { c, s, j };
        });
      }
      if (!hit) return;
      guideState.ed = ed;
      saveViewPrefs();
      guideState.pendingGo = sid(hit.c.key, hit.s.no, hit.j);
      guideState.route = `e${ed.slice(2)}-c${hit.c.key}`;
      renderCurrentRoute();
    })
  );

  main.querySelectorAll('[data-fg-nk]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.preventDefault();
      showNotePop(b);
    })
  );

  document.getElementById('fgToggleHl')?.addEventListener('click', () => {
    guideState.hl = !guideState.hl;
    saveViewPrefs();
    renderCurrentRoute(true);
  });
  document.getElementById('fgToggleDiff')?.addEventListener('click', () => {
    guideState.diff = !guideState.diff;
    saveViewPrefs();
    renderCurrentRoute(true);
  });
  document.getElementById('fgToggleNotes')?.addEventListener('click', () => {
    guideState.notes = !guideState.notes;
    saveViewPrefs();
    renderCurrentRoute(true);
  });

  main.querySelectorAll('[data-fg-gpa]').forEach((b) =>
    b.addEventListener('click', () => {
      const cards = getGpCards();
      if (!cards.length) return;
      const val = b.dataset.fgGpa;
      if (val === 'next') {
        let idx;
        do {
          idx = Math.floor(Math.random() * cards.length);
        } while (cards.length > 1 && idx === guideState.gpq.i);
        guideState.gpq.i = idx;
        guideState.gpq.ans = null;
      } else if (guideState.gpq.ans == null) {
        guideState.gpq.ans = Number(val);
        guideState.gpq.n += 1;
        if (guideState.gpq.ans === cards[guideState.gpq.i].n) guideState.gpq.score += 1;
      }
      renderCurrentRoute(true);
    })
  );

  document.getElementById('fgFlashCard')?.addEventListener('click', () => vocabAction('flip'));
  main.querySelectorAll('[data-fg-v]').forEach((b) => b.addEventListener('click', () => vocabAction(b.dataset.fgV)));
  main.querySelectorAll('[data-fg-del]').forEach((b) =>
    b.addEventListener('click', () => {
      const V = storage.get('fg-vocab', []);
      V.splice(Number(b.dataset.fgDel), 1);
      storage.set('fg-vocab', V);
      renderCurrentRoute();
    })
  );

  document.getElementById('fgVocabExpBtn')?.addEventListener('click', () => {
    const V = storage.get('fg-vocab', []);
    const txt = document.getElementById('fgVocabExpTxt');
    const cbtn = document.getElementById('fgVocabExpCopyBtn');
    const msg = document.getElementById('fgVocabExpMsg');
    if (txt) {
      txt.value = `FIDIC-VOCAB${JSON.stringify(V)}`;
      txt.hidden = false;
      txt.select();
    }
    if (cbtn) cbtn.hidden = false;
    if (msg) msg.textContent = 'Đã tạo chuỗi xuất. Bấm Sao chép.';
  });
  document.getElementById('fgVocabExpCopyBtn')?.addEventListener('click', () => {
    const txt = document.getElementById('fgVocabExpTxt');
    const msg = document.getElementById('fgVocabExpMsg');
    if (!txt) return;
    navigator.clipboard?.writeText(txt.value).then(() => {
      if (msg) msg.textContent = 'Đã sao chép ✓';
    }).catch(() => {
      txt.select();
    });
  });
  document.getElementById('fgVocabImpBtn')?.addEventListener('click', () => {
    const raw = (document.getElementById('fgVocabImpTxt')?.value || '').trim();
    const msg = document.getElementById('fgVocabImpMsg');
    let L;
    try {
      L = JSON.parse(raw.replace(/^FIDIC-VOCAB/, ''));
    } catch {
      L = null;
    }
    if (!Array.isArray(L)) {
      L = raw
        .split(/\n+/)
        .map((x) => x.split('\t'))
        .filter((x) => x[0] && x[0].trim())
        .map((x) => ({ en: x[0].trim(), vn: (x[1] || '').trim() }));
      if (!L.length) {
        if (msg) msg.textContent = 'Không đọc được nội dung nhập.';
        return;
      }
    }
    const V = storage.get('fg-vocab', []);
    const have = new Set(V.map((v) => (v.en || '').toLowerCase()));
    let added = 0;
    for (const v of L) {
      if (!v || !v.en) continue;
      const k = String(v.en).toLowerCase();
      if (have.has(k)) continue;
      have.add(k);
      V.push({
        en: String(v.en),
        vn: String(v.vn || ''),
        ctx: String(v.ctx || '').slice(0, 300),
        src: String(v.src || ''),
        at: v.at || Date.now()
      });
      added += 1;
    }
    storage.set('fg-vocab', V);
    renderCurrentRoute().then(() => {
      const m2 = document.getElementById('fgVocabImpMsg');
      if (m2) m2.textContent = `Đã nhập ${added} từ mới (tổng ${V.length} từ).`;
      const det = m2?.closest('details');
      if (det) det.open = true;
    });
  });
}

async function renderCurrentRoute(preserveScroll = false) {
  if (!hostRef) return;
  const scrollBefore = window.scrollY;
  const searchWasFocused = document.activeElement?.id === 'fgSearchInp';
  const h = guideState.route || 'home';
  const vocabLen = storage.get('fg-vocab', []).length;

  const navItems = [
    ['home', '🏠 Tổng quan'],
    [`e${guideState.ed.slice(2)}`, '📖 Clauses'],
    ['sum99', '📝 Summary 1999'],
    ['sum17', '📝 Summary 2017'],
    ['time', '⏱ Mốc thời gian'],
    ['ent', '⚖️ Entitlement'],
    ['matrix', '🧩 Matrix 9–12'],
    ['gp', '🏅 Golden Principles'],
    ['terms', `📘 Thuật ngữ (${GL.length})`],
    ['vocab', `🃏 Danh sách từ${vocabLen ? ` (${vocabLen})` : ''}`]
  ];

  const isClauseMatch = h.match(/^e(99|17)(?:-c(\w+))?$/);
  const shellHeader = `
    <div class="fg-root" id="fgRoot">
      <div class="fg-top">
        <div class="fg-bar">
          <div class="fg-sw" role="group" aria-label="Phiên bản Guide">
            <button type="button" class="${guideState.ed === '1999' ? 'on' : ''}" data-fg-ed="1999">1999</button>
            <button type="button" class="${guideState.ed === '2017' ? 'on' : ''}" data-fg-ed="2017">2017</button>
          </div>
          <nav class="fg-nav">${navItems
            .map(([id, label]) => {
              const active =
                h === id ||
                (id.startsWith('e') && Boolean(isClauseMatch)) ||
                (id === 'sum99' && h.startsWith('sum99')) ||
                (id === 'sum17' && h.startsWith('sum17'));
              return `<button type="button" class="${active ? 'on' : ''}" data-fg-route="${id}">${label}</button>`;
            })
            .join('')}</nav>
          <div class="fg-sx">
            <input id="fgSearchInp" type="search" placeholder="Tìm trong Guide 99/17…" value="${esc(guideState.query)}" aria-label="Tìm trong Guide" autocomplete="off" />
          </div>
        </div>
      </div>
      <div class="fg-main" id="fgMain">
        <div class="fg-load">Đang tải dữ liệu ôn tập… <span id="fgLoadPct"></span><b><i id="fgLoadBar"></i></b></div>
      </div>
    </div>`;

  if (!document.getElementById('fgRoot')) {
    hostRef.innerHTML = shellHeader;
  } else {
    const root = document.getElementById('fgRoot');
    root.querySelectorAll('[data-fg-ed]').forEach((b) => b.classList.toggle('on', b.dataset.fgEd === guideState.ed));
    const clBtn = root.querySelector('.fg-nav button:nth-child(2)');
    if (clBtn) clBtn.dataset.fgRoute = `e${guideState.ed.slice(2)}`;
    const vocBtn = root.querySelector('[data-fg-route="vocab"]');
    if (vocBtn) vocBtn.textContent = `🃏 Danh sách từ${vocabLen ? ` (${vocabLen})` : ''}`;
    root.querySelectorAll('.fg-nav [data-fg-route]').forEach((b) => {
      const id = b.dataset.fgRoute;
      const active =
        h === id ||
        (id.startsWith('e') && Boolean(isClauseMatch)) ||
        (id === 'sum99' && h.startsWith('sum99')) ||
        (id === 'sum17' && h.startsWith('sum17'));
      b.classList.toggle('on', active);
    });
  }
  bindTopBarEventsOnce(document.getElementById('fgRoot'));

  const $main = document.getElementById('fgMain');
  let bodyHtml = '';
  try {
    if (isClauseMatch) {
      guideState.ed = isClauseMatch[1] === '99' ? '1999' : '2017';
      saveViewPrefs();
      if (!cache.ed[guideState.ed] || (getLang() !== 'en' && !cache.vi[guideState.ed])) {
        $main.innerHTML = `<div class="fg-load">Đang tải ${esc(GUIDE_TITLES[guideState.ed])}… <span id="fgLoadPct"></span><b><i id="fgLoadBar"></i></b></div>`;
        await loadEd(guideState.ed, true);
      }
      if (isClauseMatch[2]) await loadNotes();
      bodyHtml = isClauseMatch[2] ? renderClauseView(isClauseMatch[2]) : renderListView();
    } else if (/^sum(99|17)/.test(h)) {
      const mm = h.match(/^sum(99|17)(?:-c(\w+))?/);
      const ed = mm[1] === '99' ? '1999' : '2017';
      if (!cache.sum[ed]) {
        $main.innerHTML = '<div class="fg-load">Đang tải bản tóm tắt Clause…</div>';
        await loadSum(ed);
      }
      bodyHtml = renderSummaryView(ed, mm[2] || cache.sum[ed].clauses[0].key);
    } else if (['time', 'ent', 'matrix', 'gp'].includes(h)) {
      if (!cache.notes) {
        $main.innerHTML = '<div class="fg-load">Đang tải bảng tổng hợp kiến thức…</div>';
        await loadNotes();
      }
      bodyHtml = { time: renderTimeView, ent: renderEntView, matrix: renderMatrixView, gp: renderGpView }[h]();
    } else if (h === 'terms') {
      bodyHtml = renderTermsView();
    } else if (h === 'vocab') {
      bodyHtml = renderVocabView();
    } else if (h === 'search') {
      if (guideState.query.trim().length >= 3 && (!cache.ed['1999'] || !cache.ed['2017'] || (getLang() !== 'en' && (!cache.vi['1999'] || !cache.vi['2017'])))) {
        $main.innerHTML = '<div class="fg-load">Đang tải toàn văn hai cuốn Guide để tìm kiếm…</div>';
        await Promise.all([loadEd('1999', false), loadEd('2017', false)]);
      }
      bodyHtml = renderSearchView();
    } else {
      bodyHtml = renderHomeView();
    }
  } catch (err) {
    bodyHtml = `<div class="card-box" style="color:var(--red)">⚠️ Không tải được dữ liệu: ${esc(err.message)}</div>`;
  }

  const activeMain = document.getElementById('fgMain');
  if (!activeMain) return;
  activeMain.innerHTML = bodyHtml;
  bindMainContentEvents();

  if (searchWasFocused) {
    const inp = document.getElementById('fgSearchInp');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  } else if (guideState.pendingGo) {
    const targetEl = document.getElementById(guideState.pendingGo);
    guideState.pendingGo = null;
    if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (preserveScroll) {
    window.scrollTo(0, scrollBefore);
  }
}

export function mountGuideStudy(hostEl, deps, initialRoute) {
  hostRef = hostEl;
  depsRef = deps;
  if (initialRoute) guideState.route = initialRoute;
  bindGlobalGuideListeners();
  return renderCurrentRoute(false);
}

export function setGuideRoute(subRoute) {
  guideState.route = subRoute || 'home';
  if (document.getElementById('fgRoot')) renderCurrentRoute(false);
}
