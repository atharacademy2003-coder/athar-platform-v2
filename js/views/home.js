import { sb, fetchAll, friendlyError } from '../api.js';
import { h, cairoToday, fmtTime } from '../util.js';
import { badge, toast } from '../ui.js';

const STATUS = {
  scheduled: ['مجدولة', ''], done: ['تمت', 'ok'], absent: ['غياب', 'warn'],
  moved: ['اتنقلت', 'muted'], cancelled: ['ملغاة', 'muted'], teacher_absent: ['غياب المعلم', 'warn'],
};

export async function renderHome(el, { me }) {
  const today = cairoToday();
  el.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
  let sessions = [], activeCount = null;
  try {
    [sessions, { count: activeCount }] = await Promise.all([
      fetchAll(() => sb.from('sessions')
        .select('id,session_time,duration_min,status,is_trial,student:students(full_name)')
        .eq('session_date', today).order('session_time')),
      sb.from('students').select('id', { count: 'exact', head: true }).eq('status', 'active').eq('is_trial', false),
    ]);
  } catch (e) { toast(friendlyError(e), 'error'); }

  const done = sessions.filter(s => s.status === 'done').length;
  const stat = (n, label) => h('div', { class: 'stat' }, h('div', { class: 'num' }, n ?? '—'), h('div', { class: 'muted' }, label));

  const rows = sessions.map(s => h('tr', null,
    h('td', { 'data-label': 'الوقت' }, fmtTime(s.session_time)),
    h('td', { 'data-label': 'الطالب' }, h('span', { dir: 'auto' }, s.student?.full_name || '—'), s.is_trial ? badge('تجريبي', 'gold') : null),
    h('td', { 'data-label': 'المدة' }, `${s.duration_min} د`),
    h('td', { 'data-label': 'الحالة' }, badge(...(STATUS[s.status] || [s.status, '']))),
  ));

  el.replaceChildren(
    h('h1', null, me.role === 'teacher' ? 'حصصي النهاردة' : 'الرئيسية'),
    h('div', { class: 'stats' },
      stat(sessions.length, 'حصص النهاردة'),
      stat(done, 'تمت'),
      stat(activeCount, me.role === 'teacher' ? 'طلابي النشطين' : 'الطلاب النشطين')),
    h('section', { class: 'card' },
      h('h2', null, 'حصص اليوم ', h('span', { class: 'muted small', dir: 'ltr' }, today)),
      sessions.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'cards' },
            h('thead', null, h('tr', null, ['الوقت', 'الطالب', 'المدة', 'الحالة'].map(t => h('th', null, t)))),
            h('tbody', null, rows)))
        : h('p', { class: 'muted' }, 'مفيش حصص النهاردة.')),
  );
}
