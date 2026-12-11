// منطق نص التقرير وواتساب (دوال نقية بدون DOM، متغطية باختبارات وحدة).
import { WEEKDAYS, fmtTime } from './util.js';

export const ATTENDANCE = { present: 'حاضر', absent_excused: 'غياب بعذر', absent_unexcused: 'غياب بدون عذر' };
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/** 'YYYY-MM-DD' → 'الأحد 13 ديسمبر 2026' (من غير تحويل توقيت: التاريخ أصلًا بتوقيت القاهرة). */
export function arDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const iw = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;   // 1=الإثنين … 7=الأحد
  return `${WEEKDAYS[iw]} ${d} ${MONTHS[m - 1]} ${y}`;
}

/**
 * رقم واتساب دولي (أرقام فقط) أو null.
 * 00… و+… بتتنضف. رقم بيبدأ بـ0 (محلي) بياخد كود الدولة: مصر 20 لو الدولة فاضية أو مصر، وإلا من countryCodes.
 */
export const COUNTRY_CODES = { 'مصر': '20', 'السعودية': '966', 'الإمارات': '971', 'عمان': '968', 'سلطنة عمان': '968', 'الكويت': '965', 'قطر': '974', 'البحرين': '973', 'الأردن': '962' };
export function normalizePhone(raw, country) {
  let s = String(raw ?? '').trim()
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d+]/g, '');
  if (!s) return null;
  if (s.startsWith('+')) s = s.slice(1);
  else if (s.startsWith('00')) s = s.slice(2);
  else if (s.startsWith('0')) {
    const cc = COUNTRY_CODES[String(country || 'مصر').trim()];
    if (!cc) return null;                       // دولة مش معروفة ورقم محلي: ما نخمّنش
    s = cc + s.slice(1);
  }
  return /^\d{8,15}$/.test(s) ? s : null;
}

/** رابط واتساب: برقم ولي الأمر لو صالح، وإلا بيفتح واتساب لاختيار جهة اتصال. */
export function waLink(phone, text) {
  return `https://wa.me/${phone ? phone : ''}?text=${encodeURIComponent(text)}`;
}

const stars = n => (n >= 1 && n <= 5 ? '★'.repeat(n) + '☆'.repeat(5 - n) + ` (${n} من 5)` : '');
const val = x => String(x ?? '').trim();

/**
 * نص التقرير اللي بيوصل لولي الأمر.
 * ما بيتضمنش ملاحظات الإدارة أبدًا. الحقول الفاضية بتتشال.
 */
export function buildReportText({ studentName, teacherName, session, report }) {
  const L = [];
  L.push('بسم الله الرحمن الرحيم', 'السلام عليكم ورحمة الله وبركاته', '');
  L.push('📖 تقرير حصة · أكاديمية أثر', '');
  L.push(`👤 الطالب: ${studentName}`);
  if (teacherName) L.push(`👨‍🏫 المعلم: ${teacherName}`);
  L.push(`📅 الموعد: ${arDate(session.session_date)} · ${fmtTime(session.session_time)} (توقيت القاهرة)`);
  L.push(`⏱ المدة: ${session.duration_min} دقيقة`);
  L.push(`${report.attendance === 'present' ? '✅' : '❌'} الحضور: ${ATTENDANCE[report.attendance]}`);

  if (report.attendance === 'present') {
    L.push('');
    const rows = [['📌 ما تم في الحصة', report.covered], ['🔹 التلاوة', report.q_recitation], ['🔹 المراجعة', report.q_review],
      ['🔹 الحفظ الجديد', report.q_memorized], ['🔹 التجويد', report.tajweed], ['🔹 الأذكار', report.adhkar]];
    for (const [k, v] of rows) if (val(v)) L.push(`${k}: ${val(v)}`);
    if (report.rating) L.push(`⭐ التقييم: ${stars(Number(report.rating))}`);
    const hw = [['الحفظ', report.hw_memorize], ['المراجعة', report.hw_review], ['التجويد', report.hw_tajweed]].filter(([, v]) => val(v));
    if (val(report.homework) || hw.length) {
      L.push('', `📝 الواجب${val(report.homework) ? ': ' + val(report.homework) : ':'}`);
      for (const [k, v] of hw) L.push(`   • ${k}: ${val(v)}`);
    }
  } else if (report.attendance === 'absent_unexcused') {
    L.push('ℹ️ تم احتساب الحصة من الباقة.');
  } else {
    L.push('ℹ️ الغياب بعذر: لم تُحتسب الحصة من الباقة.');
  }
  if (val(report.notes)) L.push('', `💬 ملاحظات: ${val(report.notes)}`);
  L.push('', 'جزاكم الله خيرًا', 'أكاديمية أثر');
  return L.join('\n');
}

/** رسالة كشف حساب الطالب (واتساب). المبالغ بالقروش. */
export function buildStatementText({ studentName, rows, fmt }) {
  const L = ['السلام عليكم ورحمة الله وبركاته', '', `🧾 كشف حساب الطالب: ${studentName}`, ''];
  for (const r of rows) {
    L.push(`• باقة ${r.month}: ${r.total_sessions} حصة · المستهلك ${r.used_sessions} · المتبقي ${r.remaining_sessions}`);
    if (r.price != null) L.push(`  السعر ${fmt(r.price)} · المدفوع ${fmt(r.paid_total)} · المتبقي عليكم ${fmt(r.due)}`);
  }
  L.push('', 'جزاكم الله خيرًا', 'أكاديمية أثر');
  return L.join('\n');
}
