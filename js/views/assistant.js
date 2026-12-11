import { sb, fetchAll, friendlyError } from '../api.js';
import { h, fmtEGP, cairoToday, cairoMonth, addDays } from '../util.js';
import { badge } from '../ui.js';

/** ملخص الأكاديمية (قراءة فقط). كل الدوال هنا select بس: مفيش أي كتابة في الملف ده. */
export async function summarize() {
  const today = cairoToday(), month = cairoMonth(), from = `${month}-01`;
  const [students, teachers, sessions, reports, stmt, unbilled, profiles] = await Promise.all([
    fetchAll(() => sb.from('students').select('id,full_name,status,is_trial').order('id')),
    fetchAll(() => sb.from('teachers').select('id,full_name,status,profile_id').order('id')),
    fetchAll(() => sb.from('sessions').select('id,student_id,session_date,status,is_trial').gte('session_date', from).order('id')),
    fetchAll(() => sb.from('session_reports').select('session_id,attendance,shared_at').order('id')),
    fetchAll(() => sb.from('student_statement').select('*').order('package_id')),
    fetchAll(() => sb.from('unbilled_sessions').select('session_id').order('session_id')),
    fetchAll(() => sb.from('profiles').select('id,role,status').order('id')),
  ]);
  const active = students.filter(s => s.status === 'active' && !s.is_trial);
  const withPkg = new Set(stmt.filter(r => r.active).map(r => r.student_id));
  const byStatus = k => sessions.filter(s => s.status === k).length;
  const rep = new Map(reports.map(r => [r.session_id, r]));
  const monthSessions = sessions.filter(s => s.session_date <= today);
  return {
    today, month,
    students: { active: active.length, trial: students.filter(s => s.is_trial && s.status === 'active').length, paused: students.filter(s => s.status === 'paused').length },
    teachers: { active: teachers.filter(t => t.status === 'active').length, unlinked: teachers.filter(t => !t.profile_id).length },
    sessions: { today: sessions.filter(s => s.session_date === today).length, done: byStatus('done'), absent: byStatus('absent'), scheduled_past: sessions.filter(s => s.status === 'scheduled' && s.session_date < today).length },
    reports: { missing: monthSessions.filter(s => s.status === 'scheduled' && !rep.has(s.id) && s.session_date < addDays(today, 1)).length, unshared: reports.filter(r => !r.shared_at && r.attendance !== 'absent_excused').length },
    money: {
      due: stmt.reduce((a, r) => a + (r.active && r.due > 0 ? Number(r.due) : 0), 0),
      unpaid_packages: stmt.filter(r => r.active && ['غير مدفوع', 'دفع جزئي'].includes(r.pay_state)).length,
      low_balance: stmt.filter(r => r.active && r.remaining_sessions <= 2).length,
    },
    attention: {
      no_package: active.filter(s => !withPkg.has(s.id)).map(s => s.full_name),
      unbilled: unbilled.length,
      pending_accounts: profiles.filter(p => p.role === 'pending' && p.status === 'active').length,
    },
  };
}

export async function renderAssistant(el) {
  el.replaceChildren(h('h1', null, 'المساعد'), h('p', { class: 'muted' }, 'جاري التحميل…'));
  let d;
  try { d = await summarize(); } catch (e) { el.replaceChildren(h('h1', null, 'المساعد'), h('p', { class: 'form-error' }, friendlyError(e))); return; }
  const stat = (n, label, id) => h('div', { class: 'stat', id }, h('div', { class: 'num' }, n), h('div', { class: 'muted' }, label));
  const warn = (n, text) => n ? h('li', { class: 'attn' }, badge(String(n), 'warn'), ' ' + text) : null;
  const items = [
    warn(d.attention.no_package.length, `طلاب نشطين من غير باقة حالية: ${d.attention.no_package.slice(0, 8).join('، ')}${d.attention.no_package.length > 8 ? '…' : ''}`),
    warn(d.reports.missing, 'حصص عدّت من غير تقرير'), warn(d.reports.unshared, 'تقارير لسه ما اتشاركتش (مش محسوبة ولا متخصمة)'),
    warn(d.sessions.scheduled_past, 'حصص قديمة لسه «مجدولة»'), warn(d.money.unpaid_packages, 'باقات غير مدفوعة أو دفع جزئي'),
    warn(d.attention.unbilled, 'حصص اتقفلت من غير خصم (مفيش باقة وقتها)'), warn(d.teachers.unlinked, 'صفوف معلمين من غير حساب مربوط'),
    warn(d.attention.pending_accounts, 'حسابات في انتظار التفعيل')].filter(Boolean);
  el.replaceChildren(
    h('h1', null, 'المساعد'),
    h('div', { class: 'card', id: 'assistant-note' }, h('strong', null, 'قراءة فقط. '), 'الصفحة دي بتعرض ملخص الأكاديمية وما بتعدّلش أي بيانات. حساب المساعد بيتفتح بصفحة «المساعد» بس، فمفيش عليه أي صلاحية كتابة.'),
    h('div', { class: 'stats' },
      stat(d.students.active, 'طلاب نشطين', 'st-students'), stat(d.teachers.active, 'معلمين فعّالين', 'st-teachers'),
      stat(d.sessions.today, 'حصص النهاردة', 'st-today'), stat(`${d.sessions.done} / ${d.sessions.absent}`, `تمت / غياب (${d.month})`, 'st-month'),
      stat(fmtEGP(d.money.due), 'متبقي على الطلاب (باقات حالية)', 'st-due'), stat(d.money.low_balance, 'باقات باقي فيها ≤ 2', 'st-low')),
    h('h2', null, 'محتاج انتباه'),
    items.length ? h('ul', { id: 'attention', class: 'plain' }, items) : h('p', { class: 'form-ok', id: 'attention-none' }, 'مفيش حاجة محتاجة انتباه.'));
}
