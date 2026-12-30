// Bảng lệnh tra cứu L1–L7: sinh lệnh từ nhãn hiệu, gộp thành MỘT câu Lucene, và so khớp lại trên máy
// để gán ký hiệu cho từng nhãn tìm được (không tốn lượt).
import { stripDiacritics } from './vnt.mjs';

/** Trọng số quyết định thứ tự trong trang kết quả: L1 luôn đứng đầu, lệnh quét rộng đứng cuối. */
export const CODE_DEFS = [
  { code: 'L1', type: 'Tra trùng hoặc gần trùng', scope: 'all', boost: 100 },
  { code: 'L2', type: 'Tra cấu trúc', scope: 'related', boost: 10 },
  { code: 'L3', type: 'Tra tương tự ngữ âm', scope: 'related', boost: 1 },
  { code: 'L4', type: 'Tra gần giống/Lỗi chính tả', scope: 'related', boost: 10 },
  { code: 'L5', type: 'Tra tiền tố/hậu tố\nTra kết hợp tiền tố & hậu tố\nTra gốc từ', scope: 'related', boost: 1 },
  { code: 'L6', type: 'Tra nghĩa từ', scope: 'related', boost: 1 },
  { code: 'L7', type: 'Tra tương tự ngữ âm/cấu trúc trên VietnamTrademark, WIPO Publish của nước tương ứng (đối chiếu)', scope: 'related', boost: 5 },
];
const DEF_BY_CODE = new Map(CODE_DEFS.map((d) => [d.code, d]));

const words = (s) => stripDiacritics(s).split(/[^a-z0-9]+/).filter(Boolean);
const uniq = (arr) => [...new Set(arr)];
const fixedChars = (p) => p.replace(/[*?]/g, '').length;

// ---------- Sinh bảng lệnh ----------
// Các quy tắc dưới đây gộp từ năm bảng lệnh mẫu (withât, shoebot, master andongsoju, la derma, jadu).
// Mỗi quy tắc ghi kèm lệnh mẫu mà nó tái tạo.

// Cặp âm dễ nhầm (theo thực hành tra cứu nhãn hiệu tiếng Việt/Anh).
const SOUND_PAIRS = [
  ['w', 'v'], ['v', 'w'], ['w', 'wh'], ['i', 'y'], ['y', 'i'], ['i', 'ee'], ['ee', 'i'], ['c', 'k'], ['k', 'c'],
  ['k', 'q'], ['q', 'k'], ['ph', 'f'], ['f', 'ph'], ['s', 'x'], ['x', 's'], ['s', 'z'], ['z', 's'], ['d', 'z'],
  ['gi', 'd'], ['ch', 'tr'], ['tr', 'ch'], ['oo', 'u'], ['u', 'oo'], ['th', 't'], ['ng', 'nh'], ['nh', 'ng'],
  // nguyên âm ghép đọc giống nhau (shoe, shoo, shu, shue)
  ['oe', 'oo'], ['oe', 'u'], ['oe', 'ue'], ['ue', 'oo'], ['ue', 'u'], ['ea', 'ee'], ['ee', 'ea'], ['ai', 'ay'], ['ay', 'ai'], ['ck', 'k'],
];
/** Nhầm phụ âm đầu trong tiếng Việt: chỉ đổi ở đầu từ hoặc đầu thành phần (la, na, ra; du, yu, ju, giu, ru). */
const INITIAL_PAIRS = [['l', 'n'], ['n', 'l'], ['l', 'r'], ['r', 'l'], ['d', 'y'], ['d', 'j'], ['d', 'gi'], ['d', 'r']];
/** Phụ âm ghép: không đổi riêng một chữ đang nằm trong các cụm này (s trong "sh" không thành x). */
const CONSONANT_CLUSTERS = ['sh', 'ch', 'th', 'ph', 'wh', 'kh', 'gh', 'ng', 'nh', 'tr', 'gi', 'qu', 'ck'];
const isVowel = (c) => !!c && 'aeiouy'.includes(c);
const isPlainVowel = (c) => !!c && 'aeiou'.includes(c);

/**
 * Từ mô tả hoặc chỉ dẫn chung hay gặp: mặc định không coi là thành phần chính của nhãn nhiều từ.
 * Chỉ là gợi ý ban đầu; người tra cứu chọn lại được ở bước 1.
 */
const GENERIC_WORDS = new Set([
  'the', 'la', 'le', 'de', 'du', 'and', 'of', 'by', 'for',
  'coffee', 'cafe', 'tea', 'food', 'foods', 'drink', 'drinks', 'bakery', 'restaurant', 'hotel', 'spa', 'beauty', 'cosmetic', 'cosmetics',
  'shop', 'store', 'mart', 'market', 'house', 'group', 'holdings', 'pharma', 'pharmacy', 'fashion', 'tech', 'studio', 'express',
  'co', 'ltd', 'jsc', 'inc', 'corp', 'company', 'viet', 'nam', 'vietnam', 'vn',
]);
/** Số lệnh gửi đi tối đa trong một câu trước khi lược bớt các lệnh quét rộng. */
export const DEFAULT_MAX_TERMS = 80;

/**
 * Gợi ý cách tách một nhãn viết liền thành hai phần, lấy ranh giới âm tiết gần giữa từ nhất
 * (marunaka thành "maru naka", shoebot thành "shoe bot"). Không có từ điển nên chỉ là gợi ý:
 * từ đơn như "master" cũng bị tách, người tra cứu tự quyết có dùng hay không.
 */
export function suggestSplits(word) {
  const w = words(word).join('');
  const n = w.length;
  if (n < 4) return [];
  const units = [];
  for (let i = 0; i < n;) {
    if (isVowel(w[i])) {
      let k = i;
      while (k < n && isVowel(w[k])) k++;
      units.push({ start: i, vowel: true });
      i = k;
    } else {
      units.push({ start: i, vowel: false });
      i += CONSONANT_CLUSTERS.includes(w.slice(i, i + 2)) ? 2 : 1;
    }
  }
  const cuts = new Set();
  for (let u = 0; u < units.length; u++) {
    if (!units[u].vowel) continue;
    let k = u + 1;
    while (k < units.length && !units[k].vowel) k++;
    if (k >= units.length || k === u + 1) continue;
    cuts.add(units[k - 1].start); // trước phụ âm cuối của cụm:  ma|ru  shoe|bot
    cuts.add(units[k].start); //     sau cả cụm phụ âm:           with|at
  }
  const usable = [...cuts].filter((c) => c >= 2 && n - c >= 2);
  if (!usable.length) return [];
  const best = Math.min(...usable.map((c) => Math.abs(c - n / 2)));
  return usable.filter((c) => Math.abs(c - n / 2) === best).sort((a, b) => a - b).map((c) => `${w.slice(0, c)} ${w.slice(c)}`);
}

/** Tách nhãn thành từng từ và gợi ý từ nào là thành phần chính. */
export function analyzeMark(mark) {
  const all = words(mark);
  const list = uniq(all).map((word) => ({ word, generic: GENERIC_WORDS.has(word), short: word.length < 3 }));
  const picked = list.filter((w) => !w.generic).map((w) => w.word);
  return {
    words: list,
    multi: all.length > 1,
    splits: all.length === 1 ? suggestSplits(all[0]) : [],
    main: { words: picked.length ? picked : list.map((w) => w.word), mode: 'together' },
  };
}

/** Các chỗ trong từ có thể đổi sang cách viết đọc giống: [{ i, len, to, vowel }]. */
const soundSites = (w) => {
  const sites = [];
  for (const [from, to] of SOUND_PAIRS) {
    for (let i = w.indexOf(from); i !== -1; i = w.indexOf(from, i + 1)) {
      if (from.length === 1) {
        const inCluster = CONSONANT_CLUSTERS.includes(w.slice(i, i + 2)) || (i > 0 && CONSONANT_CLUSTERS.includes(w.slice(i - 1, i + 1)));
        const inVowelGroup = isVowel(from) && (isVowel(w[i - 1]) || isVowel(w[i + 1]));
        if (inCluster || inVowelGroup) continue;
      }
      sites.push({ i, len: from.length, to, vowel: [...from].every(isVowel) });
    }
  }
  for (const [from, to] of INITIAL_PAIRS) {
    if (w.startsWith(from) && !CONSONANT_CLUSTERS.includes(w.slice(0, 2))) sites.push({ i: 0, len: from.length, to, vowel: false });
  }
  return sites;
};
const applySites = (w, sites) => [...sites].sort((a, b) => b.i - a.i).reduce((acc, s) => `${acc.slice(0, s.i)}${s.to}${acc.slice(s.i + s.len)}`, w);
/** Biến âm một bước: đổi một chỗ (with thành vith, wit, weeth...). */
const soundVariants = (w) => uniq(soundSites(w).map((s) => applySites(w, [s]))).filter((v) => v !== w);
/** Biến âm một bước chỉ ở nguyên âm (jadu thành jadoo). */
const vowelVariants = (w) => uniq(soundSites(w).filter((s) => s.vowel).map((s) => applySites(w, [s]))).filter((v) => v !== w);
/** Biến âm hai bước: đổi cùng lúc hai chỗ không chồng nhau (with thành weet, vit, whit; du thành zoo, roo). */
const soundVariants2 = (w) => {
  const sites = soundSites(w);
  const one = new Set([w, ...soundVariants(w)]);
  const out = [];
  for (let a = 0; a < sites.length; a++) {
    for (let b = a + 1; b < sites.length; b++) {
      const [x, y] = [sites[a], sites[b]];
      if (x.i + x.len <= y.i || y.i + y.len <= x.i) out.push(applySites(w, [x, y]));
    }
  }
  return uniq(out).filter((v) => !one.has(v));
};
/** Thành phần ngắn một nguyên âm: đổi nguyên âm (hat thành hut, hot, het) và đổi phụ âm cuối vô thanh/hữu thanh (hat thành had). */
const VOICING = { t: 'd', d: 't', p: 'b', b: 'p', k: 'g', g: 'k', c: 'g', s: 'z', z: 's', f: 'v', v: 'f' };
const nearSpellings = (w) => {
  const out = [];
  const vowels = [...w].map((c, i) => (isPlainVowel(c) ? i : -1)).filter((i) => i >= 0);
  if (w.length <= 5 && vowels.length === 1) for (const v of 'aeiou') if (v !== w[vowels[0]]) out.push(`${w.slice(0, vowels[0])}${v}${w.slice(vowels[0] + 1)}`);
  const lastChar = w[w.length - 1];
  if (w.length >= 3 && VOICING[lastChar]) out.push(`${w.slice(0, -1)}${VOICING[lastChar]}`);
  return out;
};
/** Khung phụ âm: giữ chữ đầu, nguyên âm còn lại thành ? (master thành m?st?r, jadu thành j?d?). */
const consonantFrame = (w) => `${w[0]}${[...w.slice(1)].map((c) => (isPlainVowel(c) ? '?' : c)).join('')}`;
/** Khung nguyên âm: phụ âm thành ? (jadu thành ?a?u). */
const vowelFrame = (w) => [...w].map((c) => (isPlainVowel(c) ? c : '?')).join('');
const fuzzyOf = (w) => `${w}~${w.length >= 6 ? 2 : 1}`;
const allOf = (parts) => (parts.length === 1 ? parts[0] : `(${parts.map((p) => `+${p}`).join(' ')})`);

/**
 * Lệnh theo thành phần cho một cách tách ghép lại đúng bằng nhãn viết liền (shoe + bot, ja + du, la + derma).
 * Các nhóm quy tắc chỉ bật khi độ dài thành phần giống mẫu đã dùng chúng, để không sinh lệnh quá rộng.
 */
function splitRules(parts) {
  const r = { L2: [], L3: [], L5: [] };
  const first = parts[0];
  const last = parts[parts.length - 1];
  // tiền tố, hậu tố theo thành phần:  shoe*  *bot
  // và đổi vai: phần sau đứng đầu, phần trước đứng cuối:  naka*  *maru
  if (first.length >= 3) r.L5.push(`${first}*`);
  if (last.length >= 3) r.L5.push(`${last}*`);
  if (first.length >= 3) r.L5.push(`*${first}`);
  if (last.length >= 3) r.L5.push(`*${last}`);

  for (let i = 0; i + 1 < parts.length; i++) {
    const a = parts[i];
    const b = parts[i + 1];
    if (a.length < 2 || b.length < 2) continue;
    const aVariants = soundVariants(a);

    if (a.length >= 3) {
      // chữ đầu + khoảng trống ngắn dần + đầu phần sau:  *s???bo*  *s??bo*  *s?bo*
      for (let k = a.length - 1; k >= 1; k--) r.L2.push(`*${a[0]}${'?'.repeat(k)}${b.slice(0, 2)}*`);
      // phần trước (và biến âm của nó) + phần sau thay 1 ký tự:  *shoeb?*  *shoob?*  *shoe?o*  *shoo?o*
      r.L2.push(`*${a}${b[0]}?*`, `*${a}?${b[1]}*`);
      for (const v of aVariants) r.L3.push(`*${v}${b[0]}?*`);
      for (const v of aVariants) r.L3.push(`*${v}?${b[1]}*`);
    }
    // chữ đầu + * + phần sau thay ký tự cuối:  *s*bo?
    r.L2.push(`*${a[0]}*${b.slice(0, -1)}?`);
    // mảnh nối giữa hai phần:  *oe*bo*
    r.L2.push(`*${a.slice(-2)}*${b.slice(0, 2)}*`);

    if (a.length <= 3) {
      // chữ đầu + * + phần sau:  *j*du*
      r.L2.push(`*${a[0]}*${b}*`);
    }
    if (a.length <= 3 && b.length <= 3 && !isPlainVowel(a[0])) {
      // phụ âm đầu thành ? hoặc ??, phần sau và biến âm của nó:  ?a*du*  ??a*du*  ?a*doo*  ?a*yu*  ?a*zoo*
      const tail = a.slice(1);
      for (const v of [b, ...soundVariants(b), ...soundVariants2(b)]) r.L3.push(`?${tail}*${v}*`, `??${tail}*${v}*`);
    }
    if (a.length <= 3 && b.length >= 4) {
      const mid = b.length - 3;
      const end = b.slice(-2);
      // khung phần sau: chữ đầu + khoảng trống + 2 chữ cuối, bản thiếu một chữ và bản đủ:  d?ma  d??ma
      const skels = uniq([mid >= 2 ? `${b[0]}${'?'.repeat(mid - 1)}${end}` : '', `${b[0]}${'?'.repeat(mid)}${end}`].filter(Boolean));
      const gap = '?'.repeat(a.length - 1);
      const letters = uniq(soundSites(a[0]).map((s) => s.to).filter((t) => t.length === 1));
      // phần trước giữ chữ đầu (và chữ đầu dễ nhầm) + khung phần sau:  *l?*d?ma*  *l?*d??ma*  *n?*d?ma*
      for (const sk of skels) r.L2.push(`*${a[0]}${gap}*${sk}*`);
      for (const x of letters) for (const sk of skels) r.L3.push(`*${x}${gap}*${sk}*`);
      // phần trước (và biến âm) + lõi phần sau:  *la*erm*  *la*em*  *ra*erm*  *na*em*
      const cores = uniq([b.slice(1, -1), b.length >= 5 ? `${b[1]}${b[b.length - 2]}` : ''].filter((c) => c.length >= 2));
      for (const c of cores) r.L2.push(`*${a}*${c}*`);
      for (const v of aVariants) for (const c of cores) r.L3.push(`*${v}*${c}*`);
      // phần trước + khung phụ âm phần sau:  *la*d*m*
      r.L2.push(`*${a}*${b[0]}*${b[b.length - 2]}*`);
      // bỏ chữ đầu phần trước:  *a*d?ma*  *a*d??ma*  ?a*d*m*
      for (const sk of skels) r.L2.push(`*${a.slice(1)}*${sk}*`);
      r.L2.push(`?${a.slice(1)}*${b[0]}*${b[b.length - 2]}*`);
    }
  }
  return r;
}

/**
 * Lệnh cho cách tách hoặc cách đọc chính (with + hat), ghép lại không cần đúng bằng nhãn:
 *  - biến âm của phần trước, giữ phần sau:   *vith*hat*  *wit*hat*  và hai bước  *weet*hat*  *vit*hat*  *whit*hat*
 *  - biến âm hai bước của phần trước + phần còn lại của nhãn:   weetat*  vitat*
 *  - giữ phần trước, phần sau gần giống:     *with*hut*  *with*hot*  *with*het*  *with*had*
 * `low` mức 4 = biến âm hai bước, lược đầu tiên khi câu quá dài.
 */
function readingRules(parts, j, low) {
  const r = { L3: [], L4: [] };
  if (parts.length !== 2) return r;
  const [a, b] = parts;
  if (a.length < 3 || b.length < 2) return r;
  for (const v of soundVariants(a)) r.L3.push(`*${v}*${b}*`);
  for (const v of soundVariants2(a)) { const t = `*${v}*${b}*`; r.L3.push(t); low.set(t, 4); }
  if (j.startsWith(a) && j.length > a.length) {
    for (const v of soundVariants2(a)) { const t = `${v}${j.slice(a.length)}*`; r.L3.push(t); low.set(t, 4); }
  }
  for (const v of nearSpellings(b)) r.L4.push(`*${a}*${v}*`);
  return r;
}

/**
 * Lệnh L2–L5, L7 cho MỘT từ (không có khoảng trắng).
 * `low`: lệnh quét rộng để lược trước khi câu quá dài (2 = đảo 2 ký tự kề nhau).
 * `shortOk`: lệnh chỉ có 2 ký tự cố định nhưng vẫn giữ vì nhãn chỉ có 4 chữ (mẫu jadu: *j??u*  *j?d?*  ?a?u).
 */
function singleWordRules(j, low, shortOk) {
  const n = j.length;
  const r = { L2: [], L3: [], L4: [], L5: [], L7: [] };
  const short = (t) => { if (n === 4) shortOk.add(t); return t; };
  const withQ = (idxs) => [...j].map((c, i) => (idxs.includes(i) ? '?' : c)).join('');
  const alternating = [...j].map((c, i) => (i % 2 === 1 && i < n - 2 ? '?' : c)).join('');

  // L2: cấu trúc
  //   chèn * ở từng vị trí tách:  *wi*that*  *wit*hat*  *with*at*  *jad*u*
  for (let k = 2; k <= n - 1; k++) r.L2.push(`*${j.slice(0, k)}*${j.slice(k)}*`);
  //   thay 1 ký tự bằng ?:  *w?that*  *mas?er*
  for (let i = 1; i <= n - 2; i++) r.L2.push(`*${withQ([i])}*`);
  //   thay 2 ký tự kề nhau bằng ??:  *w??hat*  *wi??at*  *ma??er*  *mas??r*  *mast??*  *j??u*
  for (let i = 1; i <= n - 2; i++) {
    if (n <= 4 && i + 1 === n - 1) continue; // nhãn 4 chữ: giữ chữ cuối, không thì còn mỗi 2 chữ đầu
    r.L2.push(short(`*${withQ([i, i + 1])}*`));
  }
  //   thay xen kẽ:  *w?t?at*
  if (n >= 6) r.L2.push(`*${alternating}*`);
  //   khung phụ âm (nguyên âm thành ?):  *m?st?r*  *j?d?*
  const frame = consonantFrame(j);
  if ((frame.match(/\?/g) || []).length >= 2) r.L2.push(short(`*${frame}*`));
  //   bỏ chữ đầu rồi thay 2 ký tự:  *a??er*
  if (n >= 6) r.L2.push(`*${j[1]}??${j.slice(4)}*`);
  //   nhãn ngắn: khung phụ âm của phần bỏ chữ cuối:  *j?d*
  if (n === 4 || n === 5) {
    const head = consonantFrame(j.slice(0, -1));
    if (head.includes('?')) r.L2.push(short(`*${head}*`));
  }

  // L3: ngữ âm
  //   khung giữ đầu-cuối:  ?w?t?at*  ?w???at*
  if (n >= 5) {
    r.L3.push(`?${alternating}*`);
    r.L3.push(`?${j[0]}${'?'.repeat(n - 3)}${j.slice(-2)}*`);
  }
  //   đổi cặp âm dễ nhầm:  vithat*  witat*
  for (const v of soundVariants(j)) r.L3.push(`${v}*`);
  //   nhãn ngắn: khung nguyên âm, kể cả khi nguyên âm viết cách khác:  ?a?u  ?a?oo
  if (n <= 5) for (const v of [j, ...vowelVariants(j)]) r.L3.push(short(vowelFrame(v)));

  // L4: lỗi chính tả
  //   bớt 1 ký tự:  *ithat*  *mster*  *jad*
  for (let i = 0; i < n; i++) r.L4.push(`*${j.slice(0, i)}${j.slice(i + 1)}*`);
  //   đảo 2 ký tự kề nhau:  *matser*  *mastre*  *msater*
  for (let i = 0; i < n - 1; i++) {
    if (j[i] === j[i + 1]) continue;
    const t = `*${j.slice(0, i)}${j[i + 1]}${j[i]}${j.slice(i + 2)}*`;
    r.L4.push(t);
    low.set(t, 2);
  }
  //   nhãn ngắn: chèn ký tự vào bất kỳ chỗ nào:  *j*a*d*u*
  if (n >= 3 && n <= 5) r.L4.push(`*${[...j].join('*')}*`);

  // L5: tiền tố, hậu tố:  witha*  *ithat
  if (n >= 5) r.L5.push(`${j.slice(0, n - 1)}*`, `*${j.slice(1)}`, `*${j.slice(0, n - 1)}*`, `*${j.slice(1)}*`);

  // L7: gần đúng. Các bảng mẫu viết "từ~" (mặc định sai tối đa 2 ký tự): WITHAT~  master~  jadu~
  if (n >= 4) r.L7.push(`${j}~2`);
  return r;
}

/**
 * Sinh bảng lệnh gợi ý từ nhãn hiệu. Đây là điểm khởi đầu để người tra cứu sửa, không phải kết luận.
 *
 * Nhãn một từ: mọi quy tắc áp trên chính từ đó.
 * Nhãn nhiều từ: L1 là cụm đầy đủ và dạng viết liền của cả nhãn; L2–L5, L7 áp cho thành phần chính.
 *   - mode "together": các từ chính là một cụm, biến thể nào cũng đòi mọi từ chính cùng có mặt: (+a +b).
 *   - mode "separate": mỗi từ chính tự là một dấu hiệu, áp quy tắc nhãn một từ cho từng từ.
 *   - nhãn hai từ ngắn (viết liền không quá 10 chữ, như LA DERMA): thêm lệnh theo thành phần cho dạng viết liền.
 * Ký tự đại diện chỉ chạy trong một từ, nên lệnh có * và ? chỉ bắt được nhãn viết liền; nhãn viết cách do cụm
 * trong ngoặc kép và nhóm (+a +b) bắt.
 *
 * Cách tách, cách đọc (readings) của nhãn viết liền:
 *   - mọi cách đều thêm lệnh trùng/chứa ở L1;
 *   - cách đầu tiên là cách chính: thêm biến âm phần trước và dạng gần giống của phần sau (L3, L4);
 *   - cách nào ghép lại đúng bằng nhãn (shoe + bot = shoebot) thì thêm lệnh theo thành phần (L2, L3, L5).
 *
 * @param {{mark:string, readings?:string[], meanings?:string[], main?:{words?:string[], mode?:string}, maxTerms?:number}} input
 *   readings: các cách tách/đọc của nhãn, ví dụ ["shoe bot"] hoặc ["with hat", "with that"]
 *   meanings: từ đồng nghĩa hoặc bản dịch nếu nhãn có nghĩa
 * @returns {{rows:object[], notes:string[], main:{words:string[], mode:string}|null}}
 */
export function generateCommandTable({ mark, readings = [], meanings = [], main, maxTerms = DEFAULT_MAX_TERMS } = {}) {
  const ws = words(mark);
  const j = ws.join('');
  const n = j.length;
  const rows = Object.fromEntries(CODE_DEFS.map((d) => [d.code, []]));
  const low = new Map();
  const shortOk = new Set();
  const notes = [];
  const add = (r) => { for (const [code, terms] of Object.entries(r)) rows[code].push(...terms); };
  if (!n) return { rows: CODE_DEFS.map((d) => ({ ...d, terms: '' })), notes, main: null };
  const splits = [];

  // L1: trùng, gần trùng (cả nhãn)
  rows.L1.push(ws.length > 1 ? `"${ws.join(' ')}"` : `"${j}"`, `*${j}*`);
  if (ws.length > 1) rows.L1.push(j, `*${ws.join('*')}*`, `*${[...ws].reverse().join('*')}*`);
  let primary = true;
  for (const r of readings) {
    const rw = words(r);
    if (rw.length < 2) continue;
    const rj = rw.join('');
    rows.L1.push(`"${rj}"`, `*${rj}*`, `*${rw.join('*')}*`, `*${[...rw].reverse().join('*')}*`, `"${rw.join(' ')}"`);
    // Cách tách ghép lại đúng bằng nhãn (shoe + bot = shoebot) thì sinh thêm lệnh theo thành phần.
    if (rj === j) splits.push(rw);
    // Biến âm theo thành phần chỉ áp cho cách đầu tiên (cách đọc chính), để bảng không phình theo số cách đọc.
    if (primary) add(readingRules(rw, j, low));
    primary = false;
  }
  // Nhãn hai từ ngắn: coi dạng viết liền như một từ tách sẵn theo hai từ đó (LA DERMA = la + derma).
  if (ws.length === 2 && n <= 10 && !splits.some((s) => s.join(' ') === ws.join(' '))) splits.push(ws);

  let used = null;
  for (const parts of splits) add(splitRules(parts));
  if (ws.length === 1) {
    add(singleWordRules(j, low, shortOk));
    if (!splits.length && n >= 5) {
      const hint = suggestSplits(j);
      notes.push(
        `Chưa có cách tách nào ghép lại đúng bằng "${j}", nên bảng thiếu các lệnh theo thành phần: cụm tách rời và đảo ở L1, tiền tố, hậu tố, khung chữ đầu.`
        + (hint.length ? ` Gợi ý: ${hint.map((h) => `"${h}"`).join(' hoặc ')}. Điền vào ô "Cách tách nhãn" ở bước 1 rồi sinh lại bảng.` : ''),
      );
    }
  } else {
    const fallback = analyzeMark(mark).main;
    const wanted = main && Array.isArray(main.words) ? new Set(main.words.flatMap((w) => words(w))) : new Set(fallback.words);
    const mode = main && main.mode === 'separate' ? 'separate' : 'together';
    const seq = ws.filter((w) => wanted.has(w));
    used = { words: uniq(seq), mode };

    // L7 cho cả nhãn: dạng viết liền gần đúng và khoảng cách cụm (2 từ ~2, từ 3 từ ~3)
    if (n >= 4) rows.L7.push(`${j}~2`);
    rows.L7.push(`"${ws.join(' ')}"~${ws.length >= 3 ? 3 : 2}`);

    const addWord = (w) => {
      if (w.length < 3) { notes.push(`Từ "${w}" ngắn hơn 3 ký tự nên không tra riêng được.`); return; }
      rows.L2.push(`"${w}"`, `*${w}*`);
      add(singleWordRules(w, low, shortOk));
    };
    const addPhrase = (cw) => {
      const g = cw.join('');
      const u = uniq(cw);
      const whole = cw.length === ws.length;
      if (!whole) rows.L2.push(`"${cw.join(' ')}"`, `*${g}*`, `*${cw.join('*')}*`, `*${[...cw].reverse().join('*')}*`);
      if (u.length > 1) rows.L2.push(allOf(u));
      if (cw.length >= 3) for (let i = 0; i + 1 < cw.length; i++) rows.L2.push(`"${cw[i]} ${cw[i + 1]}"`);
      u.forEach((w, i) => { for (const v of soundVariants(w)) rows.L3.push(allOf(u.map((x, k) => (k === i ? v : x)))); });
      // Sai 1 ký tự ở một từ, các từ còn lại giữ nguyên. Từ 3 ký tự đứng một mình thì ~1 quá rộng, nhưng ở đây
      // các từ kia bắt buộc có mặt nên vẫn hẹp; âm tiết tiếng Việt phần lớn chỉ 3–4 chữ nên không bỏ được.
      u.forEach((w, i) => { if (w.length >= 3) rows.L4.push(allOf(u.map((x, k) => (k === i ? `${x}~1` : x)))); });
      if (u.some((w) => w.length >= 3)) rows.L5.push(allOf(u.map((x) => (x.length >= 3 ? `${x}*` : x))));
      if (g.length >= 5) rows.L5.push(`${g.slice(0, -1)}*`, `*${g.slice(1)}`, `*${g.slice(0, -1)}*`, `*${g.slice(1)}*`);
      if (!whole) {
        rows.L7.push(`"${cw.join(' ')}"~${cw.length >= 3 ? 3 : 2}`);
        if (g.length >= 4) rows.L7.push(fuzzyOf(g));
      }
    };

    if (!seq.length) notes.push('Chưa chọn thành phần chính: chỉ tra cụm đầy đủ và dạng viết liền của cả nhãn.');
    else if (mode === 'separate' || used.words.length === 1) used.words.forEach(addWord);
    else addPhrase(seq);

    // Từ còn lại của nhãn (không phải thành phần chính, không phải từ mô tả) vẫn tra nguyên từ:  andongsoju
    for (const w of uniq(ws)) {
      if (!used.words.includes(w) && w.length >= 4 && !GENERIC_WORDS.has(w)) rows.L2.push(`"${w}"`);
    }
  }

  // L6: nghĩa. Một từ: *maitre*; nhiều từ: cụm "bac thay" (nhãn viết cách) và *bac*thay* (nhãn viết liền).
  for (const m of meanings) {
    const mw = words(m);
    if (!mw.length) continue;
    if (mw.length === 1) rows.L6.push(`*${mw[0]}*`);
    else rows.L6.push(`"${mw.join(' ')}"`, `*${mw.join('*')}*`);
  }

  const keep = (t) => shortOk.has(t) || fixedChars(t.replace(/~\d*$/, '').replace(/"/g, '')) >= 3;
  for (const code of Object.keys(rows)) rows[code] = uniq(rows[code].filter(keep));
  const build = () => CODE_DEFS.map((d) => ({ ...d, terms: rows[d.code].join(' ') }));

  // Câu quá dài thì lược lệnh quét rộng nhất trước, và nói rõ đã lược gì.
  const sentCount = () => buildMergedQuery(build().map(parseRow)).sent;
  const labels = { 4: 'biến âm hai bước', 2: 'đảo 2 ký tự kề nhau' };
  for (const level of [4, 2]) {
    if (sentCount() <= maxTerms) break;
    let dropped = 0;
    for (const code of Object.keys(rows)) {
      const before = rows[code].length;
      rows[code] = rows[code].filter((t) => low.get(t) !== level);
      dropped += before - rows[code].length;
    }
    if (dropped) notes.push(`Đã lược ${dropped} lệnh ${labels[level]} để câu truy vấn không quá dài (giới hạn ${maxTerms} lệnh gửi đi). Cần thì thêm lại bằng tay.`);
  }
  const left = sentCount();
  if (left > maxTerms) notes.push(`Câu truy vấn vẫn còn ${left} lệnh, nhiều hơn giới hạn ${maxTerms}. Nên bỏ bớt thành phần chính hoặc xóa lệnh không cần.`);
  if ([...shortOk].some((t) => Object.values(rows).some((list) => list.includes(t)))) {
    notes.push('Nhãn chỉ có 4 chữ nên một số lệnh chỉ còn 2 ký tự cố định (như bảng mẫu JADU); các lệnh này cho rất nhiều kết quả.');
  }

  return { rows: build(), notes, main: used };
}

/** Như generateCommandTable nhưng chỉ trả về các dòng lệnh. */
export function generateCommands(input) {
  return generateCommandTable(input).rows;
}

// ---------- Đọc và chuẩn hóa từng lệnh ----------

/** Tách một dòng lệnh thành các lệnh con: cách nhau bằng khoảng trắng, giữ nguyên cụm trong ngoặc kép và nhóm trong ngoặc đơn. */
export function splitTerms(text) {
  // Ngoặc kép cong khi dán từ Word (“shoebot”) được coi như ngoặc kép thẳng.
  const tokens = String(text || '').replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"').match(/\([^()]*\)(?:\^[\d.]+)?|"[^"]*"(?:~\d*)?(?:\^[\d.]+)?|\S+/g) || [];
  // "**" không có nghĩa trong một mẫu: đó là hai lệnh bị dính liền do thiếu khoảng trắng (*abc**def*).
  return tokens.flatMap((tok) => (/^["(]/.test(tok) ? [tok] : tok.replace(/\*\*+/g, '* *').split(' ')));
}

/**
 * Chuẩn hóa một lệnh con về dạng server chấp nhận: chữ thường, không dấu.
 * @returns {{kind:'plain'|'wild'|'phrase'|'fuzzy'|'all'|'raw'|'skip', parts?:object[], lucene?:string, pattern?:string, words?:string[], slop?:number, word?:string, dist?:number, warning?:string}}
 */
export function normalizeTerm(token) {
  let t = String(token).trim().replace(/\^[\d.]+$/, '').replace(/[,;]+$/, '');
  if (!t || /^(OR|\|\|)$/.test(t)) return { kind: 'skip' };
  // (+a +b~1 +c*): mọi vế phải cùng có mặt trong tên nhãn, không kể thứ tự.
  const group = t.match(/^\(([^()]*)\)$/);
  if (group) {
    const inner = group[1].match(/\+?"[^"]*"(?:~\d*)?|\S+/g) || [];
    const parts = inner.map((tok) => (tok.startsWith('+') && tok.length > 1 ? normalizeTerm(tok.slice(1)) : { kind: 'raw' }));
    if (parts.length && parts.every((p) => ['plain', 'wild', 'fuzzy', 'phrase'].includes(p.kind))) {
      if (parts.length === 1) return parts[0];
      const out = { kind: 'all', parts, lucene: `(${parts.map((p) => `+${p.lucene}`).join(' ')})` };
      // Từ ngắn có ~ trong nhóm đã bị các vế còn lại siết lại, nên không cảnh báo "quá rộng" như khi đứng một mình.
      const warning = parts.find((p) => p.warning && p.kind !== 'fuzzy')?.warning;
      if (warning) out.warning = warning;
      return out;
    }
  }
  if (/^(AND|NOT|&&)$/.test(t) || /^[+\-!(]/.test(t) || /\)$/.test(t)) {
    return { kind: 'raw', lucene: t, warning: `"${t}" dùng toán tử nâng cao: gửi nguyên văn, không gán được ký hiệu trên máy` };
  }
  const phrase = t.match(/^"([^"]*)"(?:~(\d*))?$/);
  if (phrase) {
    const pw = words(phrase[1]);
    if (!pw.length) return { kind: 'skip' };
    if (pw.length === 1 && phrase[2] === undefined) return { kind: 'plain', pattern: pw[0], lucene: pw[0] };
    const slop = phrase[2] === undefined ? 0 : Math.min(5, Number(phrase[2] || 2));
    return { kind: 'phrase', words: pw, slop, lucene: `"${pw.join(' ')}"${slop ? `~${slop}` : ''}` };
  }
  const fuzzy = t.match(/^([^~*?"]+)~(\d*)$/);
  if (fuzzy) {
    const fw = words(fuzzy[1]).join('');
    if (!fw) return { kind: 'skip' };
    const dist = Math.min(2, Math.max(1, Number(fuzzy[2] || 2)));
    const out = { kind: 'fuzzy', word: fw, dist, lucene: `${fw}~${dist}` };
    if (fw.length <= 3) out.warning = `"${fw}~" quá ngắn cho tìm gần đúng, kết quả sẽ rất rộng`;
    return out;
  }
  const hasWild = /[*?]/.test(t);
  const cleaned = stripDiacritics(t).replace(hasWild ? /[^a-z0-9*?]+/g : /[^a-z0-9]+/g, hasWild ? '' : ' ').trim().replace(/\*{2,}/g, '*');
  if (!cleaned) return { kind: 'skip' };
  if (!hasWild) {
    const pw = cleaned.split(' ');
    return pw.length === 1 ? { kind: 'plain', pattern: pw[0], lucene: pw[0] } : { kind: 'phrase', words: pw, slop: 0, lucene: `"${pw.join(' ')}"` };
  }
  const out = { kind: 'wild', pattern: cleaned, lucene: cleaned };
  if (fixedChars(cleaned) < 3) out.warning = `"${cleaned}" có dưới 3 ký tự cố định, kết quả sẽ rất rộng`;
  return out;
}

/** Dòng lệnh (từ bảng) → danh sách lệnh con đã chuẩn hóa, không trùng lặp. */
export function parseRow(row) {
  const def = DEF_BY_CODE.get(row.code) || {};
  const seen = new Set();
  const terms = [];
  const warnings = [];
  // Dòng chỉ ghi "No meaning" / "Không có nghĩa" là ghi chú của người tra cứu, không phải lệnh để gửi đi.
  const noteOnly = /^(no meaning|khong co nghia)\.?$/.test(stripDiacritics(String(row.terms || '')).trim());
  for (const tok of noteOnly ? [] : splitTerms(row.terms)) {
    const term = normalizeTerm(tok);
    if (term.warning) warnings.push(`${row.code}: ${term.warning}`);
    if (term.kind === 'skip' || seen.has(term.lucene)) continue;
    seen.add(term.lucene);
    terms.push(term);
  }
  return {
    code: row.code,
    type: row.type || def.type || '',
    scope: row.scope === 'all' ? 'all' : 'related',
    boost: Number(row.boost) > 0 ? Number(row.boost) : def.boost || 1,
    terms,
    warnings,
  };
}

// ---------- Gộp truy vấn ----------

/** Mẫu u có bao trùm mẫu t không (mọi chuỗi khớp t đều khớp u). Kiểm tra đủ, không cần đủ-và-cần. */
export function subsumes(u, t) {
  const memo = new Map();
  const f = (i, k) => {
    const key = i * 1000 + k;
    if (memo.has(key)) return memo.get(key);
    let r;
    if (i === u.length) r = k === t.length;
    else if (u[i] === '*') r = f(i + 1, k) || (k < t.length && f(i, k + 1));
    else if (k === t.length || t[k] === '*') r = false;
    else if (u[i] === '?') r = f(i + 1, k + 1);
    else r = t[k] === u[i] && f(i + 1, k + 1);
    memo.set(key, r);
    return r;
  };
  return f(0, 0);
}

/**
 * Gộp nhiều dòng lệnh thành một câu Lucene có trọng số theo tầng.
 * Lệnh bị một lệnh rộng hơn ở tầng trọng số cao hơn hoặc bằng bao trùm thì bỏ khỏi câu gửi đi
 * (kết quả không đổi, câu ngắn hơn); việc gán ký hiệu trên máy vẫn dùng đủ mọi lệnh gốc.
 */
export function buildMergedQuery(parsedRows) {
  const best = new Map(); // lucene → {term, boost}
  for (const row of parsedRows) {
    for (const term of row.terms) {
      const cur = best.get(term.lucene);
      if (!cur || row.boost > cur.boost) best.set(term.lucene, { term, boost: row.boost });
    }
  }
  const all = [...best.values()];
  const patterned = all.filter((e) => e.term.kind === 'wild' || e.term.kind === 'plain');
  // Hai mẫu tương đương nhau: giữ mẫu có trọng số cao hơn, rồi tới mẫu ngắn hơn.
  const wins = (a, b) =>
    a.boost !== b.boost
      ? a.boost > b.boost
      : a.term.pattern.length !== b.term.pattern.length
        ? a.term.pattern.length < b.term.pattern.length
        : a.term.pattern < b.term.pattern;
  const kept = all.filter((e) => {
    if (e.term.kind !== 'wild' && e.term.kind !== 'plain') return true;
    return !patterned.some(
      (o) =>
        o !== e &&
        o.boost >= e.boost &&
        subsumes(o.term.pattern, e.term.pattern) &&
        !(subsumes(e.term.pattern, o.term.pattern) && wins(e, o)),
    );
  });
  const tiers = new Map();
  for (const e of kept) {
    if (!tiers.has(e.boost)) tiers.set(e.boost, []);
    tiers.get(e.boost).push(e.term.lucene);
  }
  const parts = [...tiers.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([boost, terms]) => {
      const body = terms.join(' OR ');
      if (boost === 1) return body;
      return terms.length === 1 ? `${body}^${boost}` : `(${body})^${boost}`;
    });
  return { query: parts.join(' OR '), sent: kept.length, original: all.length };
}

// ---------- So khớp trên máy ----------

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let k = 1; k <= b.length; k++) d[0][k] = k;
  for (let i = 1; i <= a.length; i++) {
    for (let k = 1; k <= b.length; k++) {
      const cost = a[i - 1] === b[k - 1] ? 0 : 1;
      d[i][k] = Math.min(d[i - 1][k] + 1, d[i][k - 1] + 1, d[i - 1][k - 1] + cost);
      if (i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) d[i][k] = Math.min(d[i][k], d[i - 2][k - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const regexCache = new Map();
function wildRegex(pattern) {
  if (!regexCache.has(pattern)) {
    regexCache.set(pattern, new RegExp(`^${pattern.replace(/\*/g, '.*').replace(/\?/g, '.')}$`));
  }
  return regexCache.get(pattern);
}

/** @returns {boolean|null} null khi lệnh thuộc loại không đánh giá được trên máy */
export function termMatches(term, tokens) {
  switch (term.kind) {
    case 'plain':
      return tokens.includes(term.pattern);
    case 'wild':
      return tokens.some((tok) => wildRegex(term.pattern).test(tok));
    case 'fuzzy':
      return tokens.some((tok) => editDistance(term.word, tok, term.dist) <= term.dist);
    case 'phrase': {
      if (term.slop > 0) return term.words.every((w) => tokens.includes(w));
      for (let i = 0; i + term.words.length <= tokens.length; i++) {
        if (term.words.every((w, k) => tokens[i + k] === w)) return true;
      }
      return false;
    }
    case 'all':
      return term.parts.every((p) => termMatches(p, tokens) === true);
    default:
      return null;
  }
}

/** Tên nhãn → các ký hiệu (L1…L7) có ít nhất một lệnh khớp. */
export function tagName(name, parsedRows) {
  const tokens = words(name);
  const codes = [];
  for (const row of parsedRows) {
    if (row.terms.some((term) => termMatches(term, tokens) === true)) codes.push(row.code);
  }
  return codes;
}

export { words as nameTokens };
