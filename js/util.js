// أدوات عامة: بناء DOM آمن، الفلوس بالقروش (جنيه مصري)، التوقيت (القاهرة)، أيام الأسبوع.
// مفيش إدخال HTML خام في المشروع كله: كل نص بيتحط كنص عادي فمفيش XSS (فيه اختبار بيمنع ده).

export const TZ = 'Africa/Cairo';

/** h('div', {class:'x', onclick: fn}, 'نص', child) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'selected') el.selected = !!v;
    else if (k === 'disabled') el.disabled = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// ---------------------------------------------------------------- الفلوس ---
// كل المبالغ أعداد صحيحة بالقروش (70 جنيه = 7000). مفيش float في الحساب.
export function fmtEGP(piasters) {
  if (piasters == null || piasters === '') return '—';
  const n = Number(piasters);
  const a = Math.abs(n);
  const g = Math.trunc(a / 100), q = a % 100;
  return (n < 0 ? '-' : '') + g.toLocaleString('en-US') + '.' + String(q).padStart(2, '0') + ' ج.م';
}

/** '70' | '70.5' | '٧٠٫٥٠' | '1,250.75' → قروش (عدد صحيح) أو null لو مش رقم صالح. */
export function parseEGP(str) {
  const s = String(str ?? '').trim()
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/٫/g, '.').replace(/[,٬\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [g, q = ''] = s.split('.');
  return Number(g) * 100 + Number(q.padEnd(2, '0'));
}

// ---------------------------------------------------------------- التوقيت ---
/** تاريخ القاهرة 'YYYY-MM-DD' (بيحترم التوقيت الصيفي). */
export function cairoToday(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export const cairoMonth = (d = new Date()) => cairoToday(d).slice(0, 7);

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 'HH:MM[:SS]' → '5:30 م' */
export function fmtTime(t) {
  if (!t) return '';
  const [hh, mm] = String(t).split(':').map(Number);
  if (Number.isNaN(hh)) return '';
  return `${hh % 12 || 12}:${String(mm || 0).padStart(2, '0')} ${hh < 12 ? 'ص' : 'م'}`;
}

// 1=الإثنين … 7=الأحد (ISO). الترتيب المعروض بيبدأ من السبت.
export const WEEKDAYS = { 1: 'الإثنين', 2: 'الثلاثاء', 3: 'الأربعاء', 4: 'الخميس', 5: 'الجمعة', 6: 'السبت', 7: 'الأحد' };
export const WEEKDAY_ORDER = [6, 7, 1, 2, 3, 4, 5];

export function scheduleText(student) {
  const days = (student.weekdays || []).slice().sort((a, b) => WEEKDAY_ORDER.indexOf(a) - WEEKDAY_ORDER.indexOf(b));
  if (!days.length) return '';
  return days.map(d => {
    const t = (student.day_times || {})[String(d)] || student.session_time;
    return t ? `${WEEKDAYS[d]} ${fmtTime(t)}` : WEEKDAYS[d];
  }).join('، ');
}

export const fullName = p => p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '';
