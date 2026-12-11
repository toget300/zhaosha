// 農曆、八字、稱骨、陰氣曆（純本機計算，不連網）
const GAN = '甲乙丙丁戊己庚辛壬癸';
const ZHI = '子丑寅卯辰巳午未申酉戌亥';
const LUNAR_MONTH = ['正','二','三','四','五','六','七','八','九','十','冬','臘'];
const LUNAR_DAY = d => d === 10 ? '初十' : d === 20 ? '二十' : d === 30 ? '三十'
  : (['初','十','廿','三'][Math.floor(d / 10)] + '一二三四五六七八九十'[(d - 1) % 10]);

const lunarFmt = new Intl.DateTimeFormat('en-u-ca-chinese', { year: 'numeric', month: 'numeric', day: 'numeric' });

// 公曆 → 農曆 {year, month(1-12), day, leap}
function toLunar(date) {
  const p = Object.fromEntries(lunarFmt.formatToParts(date).map(x => [x.type, x.value]));
  const leap = /bis/.test(p.month);
  return { year: +(p.relatedYear || p.year), month: parseInt(p.month, 10), day: +p.day, leap };
}
function lunarText(l) {
  return (l.leap ? '閏' : '') + LUNAR_MONTH[l.month - 1] + '月' + LUNAR_DAY(l.day);
}

const gz = i => GAN[((i % 10) + 10) % 10] + ZHI[((i % 12) + 12) % 12];
const yearIdx = y => ((y - 4) % 60 + 60) % 60;              // 甲子 = 0
function dayIdx(date) {                                       // 2000-01-01 為戊午（54）
  const jdn = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5) + 2440588;
  return (jdn + 49) % 60;
}
const hourZhi = h => Math.floor(((h + 1) % 24) / 2);          // 23–1 點為子

// 節（月柱分界），取常見日期，誤差約一天
const JIE = [[1, 6], [2, 4], [3, 6], [4, 5], [5, 6], [6, 6], [7, 7], [8, 8], [9, 8], [10, 8], [11, 7], [12, 7]];
function bazi(date) {
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  const beforeLichun = m < 2 || (m === 2 && d < 4);
  const yi = yearIdx(beforeLichun ? y - 1 : y);
  // 月支：小寒後為丑、立春後為寅…
  let k = 0;
  for (let i = 0; i < 12; i++) { const [jm, jd] = JIE[i]; if (m > jm || (m === jm && d >= jd)) k = i; }
  if (m === 1 && d < 6) k = 11;                               // 小寒前仍是子月
  const monthZhi = (k + 1) % 12;                              // k=0 小寒→丑
  const firstStem = ((yi % 10) % 5) * 2 + 2;                  // 五虎遁：寅月天干
  const monthStem = (firstStem + ((monthZhi - 2 + 12) % 12)) % 10;
  let di = dayIdx(date);
  if (date.getHours() >= 23) di = (di + 1) % 60;              // 晚子時換日
  const hz = hourZhi(date.getHours());
  const hourStem = ((di % 10) % 5) * 2 % 10 + hz;
  return [gz(yi), GAN[monthStem] + ZHI[monthZhi], gz(di), GAN[hourStem % 10] + ZHI[hz]];
}

// 袁天罡稱骨（單位：錢）
const W_YEAR = [12,9,6,7,12,5,9,8,7,8,15,9,16,8,8,19,12,6,8,7,5,15,6,16,15,7,9,12,10,7,15,6,5,14,14,9,7,7,9,12,8,7,13,5,14,5,9,17,5,7,12,8,8,6,19,6,8,16,10,6];
const W_MONTH = [16,9,15,8,16,9,15,18,18,8,9,5];
const W_DAY = [5,10,8,15,16,15,8,16,8,16,9,17,8,17,10,8,9,18,5,15,10,9,8,9,15,18,7,8,16,6];
const W_HOUR = [16,6,7,10,9,16,10,8,8,9,6,6];
function boneWeight(date) {
  const l = toLunar(date);
  const qian = W_YEAR[yearIdx(l.year)] + W_MONTH[l.month - 1] + W_DAY[l.day - 1] + W_HOUR[hourZhi(date.getHours())];
  return { qian, text: weightText(qian), lunar: l };
}
const NUM = '零一二三四五六七八九';
function weightText(q) {
  const liang = Math.floor(q / 10), qian = q % 10;
  return NUM[liang] + '兩' + (qian ? NUM[qian] + '錢' : '');
}

// 陰氣指數：越高越適合除靈（陰氣最盛、邪祟最顯）
const YIN_STEM = new Set([1, 3, 5, 7, 9]);
function yinScore(date) {
  const l = toLunar(date);
  const di = dayIdx(date), s = di % 10, z = di % 12;
  let score = 0; const why = [];
  if (z === 11 || z === 0) { score += 3; why.push(gz(di) + '日・水旺純陰'); }
  else if (z === 1) { score += 1; why.push(gz(di) + '日・陰土'); }
  if (YIN_STEM.has(s)) score += 1;
  if (s === 8 || s === 9) { score += 1; if (!why.length) why.push(gz(di) + '日・天干屬水'); }
  if (l.day === 1) { score += 3; why.unshift('朔日・月隱無光'); }
  if (l.day === 15) { score += 3; why.unshift('望日・月滿陰盛'); }
  if (l.day === 14 || l.day === 16) score += 1;
  if (l.day >= 29) { score += 2; why.unshift('月晦・陰極之時'); }
  if (l.month === 7 && !l.leap) {
    score += 2;
    if (l.day === 15) { score += 5; why.unshift('中元・鬼門大開'); }
    else why.push('農曆七月・鬼月');
  }
  if (!why.length) why.push(gz(di) + '日');
  // 最佳時辰：陰氣重的日子取亥時，其餘取戌時
  const hour = score >= 4 ? { name: '亥時', at: 21 } : { name: '戌時', at: 19 };
  return { score, why, lunar: l, gz: gz(di), hour };
}

// 一個月的提醒日：每週（週一到週日）挑分數最高的 2 天，有朔望或鬼月的週挑 3 天
function monthReminders(year, month) {
  const days = [];
  const last = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= last; d++) {
    const date = new Date(year, month, d);
    days.push({ date, ...yinScore(date) });
  }
  const weeks = new Map();
  for (const x of days) {
    const monday = new Date(x.date); monday.setDate(x.date.getDate() - ((x.date.getDay() + 6) % 7));
    const key = monday.toDateString();
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key).push(x);
  }
  const picked = new Set();
  for (const list of weeks.values()) {
    const sorted = [...list].sort((a, b) => b.score - a.score || a.date - b.date);
    const n = list.length < 3 ? 1 : (sorted[0].score >= 6 ? 3 : 2);
    sorted.slice(0, n).forEach(x => picked.add(x.date.getDate()));
  }
  return days.map(x => ({ ...x, remind: picked.has(x.date.getDate()) }));
}

window.Lunar = { toLunar, lunarText, bazi, boneWeight, weightText, yinScore, monthReminders, GAN, ZHI };
