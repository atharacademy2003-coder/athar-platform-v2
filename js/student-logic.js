// منطق نموذج الطالب (من غير DOM عشان يتجرّب لوحده).
// قاعدة: مدة الحصة (بالدقايق) من خطة الطالب، ومفيش قيمة افتراضية: لازم تتكتب صراحة.
import { WEEKDAYS, WEEKDAY_ORDER } from './util.js';

export const STATUSES = { active: 'نشط', paused: 'موقوف مؤقتًا', disabled: 'معطّل' };
export const PAY_MODES = { prepaid: 'مقدّم', postpaid: 'مؤخّر' };
export const GENDERS = { male: 'ذكر', female: 'أنثى' };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const orNull = v => { const s = String(v ?? '').trim(); return s === '' ? null : s; };

export function validateStudent(v) {
  const errors = [];
  if (!String(v.full_name || '').trim()) errors.push('اسم الطالب مطلوب');
  const dur = String(v.duration_min ?? '').trim();
  if (!/^\d+$/.test(dur) || Number(dur) < 1 || Number(dur) > 240) errors.push('مدة الحصة مطلوبة: رقم صحيح بالدقايق من 1 لـ240');
  if (v.session_time && !TIME_RE.test(v.session_time)) errors.push('الوقت الافتراضي غير صالح');
  for (const d of v.weekdays || []) {
    const t = (v.day_times || {})[d] || v.session_time;
    if (!t) errors.push(`حدد وقت حصة يوم ${WEEKDAYS[d]}`);
    else if (!TIME_RE.test(t)) errors.push(`وقت يوم ${WEEKDAYS[d]} غير صالح`);
  }
  if (v.start_date && !DATE_RE.test(v.start_date)) errors.push('تاريخ البداية غير صالح');
  if (!STATUSES[v.status]) errors.push('الحالة غير صالحة');
  if (v.pay_mode && !PAY_MODES[v.pay_mode]) errors.push('نظام الدفع غير صالح');
  return errors;
}

/** يحوّل قيم الفورم لصف جاهز للحفظ في جدول students. */
export function buildStudentPayload(v) {
  const weekdays = [...new Set((v.weekdays || []).map(Number))].sort((a, b) => WEEKDAY_ORDER.indexOf(a) - WEEKDAY_ORDER.indexOf(b));
  const session_time = orNull(v.session_time);
  const day_times = {};
  for (const d of weekdays) {
    const t = orNull((v.day_times || {})[d]);
    if (t && t !== session_time) day_times[String(d)] = t;        // وقت خاص باليوم ده بس لو مختلف عن الافتراضي
  }
  return {
    full_name: String(v.full_name).trim(),
    gender: orNull(v.gender),
    teacher_id: orNull(v.teacher_id),
    parent_id: orNull(v.parent_id),
    status: v.status,
    is_trial: !!v.is_trial,
    duration_min: Number(v.duration_min),
    pay_mode: orNull(v.pay_mode),
    weekdays,
    session_time,
    day_times,
    start_date: orNull(v.start_date),
    phone: orNull(v.phone),
    whatsapp: orNull(v.whatsapp),
    country: orNull(v.country),
    meeting_link: orNull(v.meeting_link),
    notes: orNull(v.notes),
  };
}
