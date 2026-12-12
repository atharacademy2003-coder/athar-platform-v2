import { sb, fetchAll, friendlyError, can } from '../api.js';
import { h, cairoToday, addDays, fmtTime, fmtEGP, cairoMonth } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';
import { ATTENDANCE, arDate, buildReportText, normalizePhone, waLink } from '../report-logic.js';

const STATUS = { scheduled: ['مجدولة', ''], done: ['تمت', 'ok'], absent: ['غياب', 'warn'], moved: ['اتنقلت', 'muted'], cancelled: ['ملغاة', 'muted'], teacher_absent: ['غياب المعلم', 'warn'] };
const FIELDS = [['covered', 'ما تم في الحصة'], ['q_recitation', 'التلاوة'], ['q_review', 'المراجعة'], ['q_memorized', 'الحفظ الجديد'], ['tajweed', 'التجويد'], ['adhkar', 'الأذكار']];
const HW = [['homework', 'الواجب (عام)'], ['hw_memorize', 'واجب الحفظ'], ['hw_review', 'واجب المراجعة'], ['hw_tajweed', 'واجب التجويد']];

/** أول يوم في الأسبوع (السبت) لتاريخ 'YYYY-MM-DD'. */
// كل أعمدة التقرير ما عدا staff_notes (العمود ده مش مسموح قراءته من الجدول)
const REPORT_COLS = 'id,session_id,attendance,rating,covered,homework,notes,q_recitation,q_review,q_memorized,tajweed,adhkar,hw_memorize,hw_review,hw_tajweed,attachments,submitted_by,submitted_at,shared_at';

export function weekStart(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();   // 0=الأحد … 6=السبت
  return addDays(iso, -((dow + 1) % 7));
}

/** هل المعلم يقدر يسجّل تقرير للحصة دي دلوقتي؟ (نفس قاعدة الداتابيز: من 6 ساعات قبل الحصة لحد آخر يوم الأمس). */
export function reportWindow(session, today, now = new Date()) {
  if (['moved', 'cancelled', 'teacher_absent'].includes(session.status)) return { ok: false, why: 'الحصة دي حالتها لا تسمح بتقرير' };
  if (session.start_at && new Date(session.start_at).getTime() > now.getTime() + 6 * 3600 * 1000) return { ok: false, why: 'التقرير بيفتح قبل الحصة بـ6 ساعات' };
  if (session.session_date < addDays(today, -1) && !session.report_reopened) return { ok: false, why: 'انتهت مدة تسجيل التقرير، كلّم الإدارة' };
  return { ok: true };
}

export async function renderSessions(el, { me }) {
  const isTeacher = me.role === 'teacher';
  const staff = !isTeacher;
  const today = cairoToday();
  const state = { start: weekStart(today), teacher: '' };
  let teachers = [], sessions = [], students = [], parents = [], reports = [], pay = null;

  const body = h('div', { id: 'sessions-body' });
  el.replaceChildren(h('h1', null, isTeacher ? 'حصصي' : 'الحصص'), body);

  async function load() {
    body.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    const end = addDays(state.start, 6);
    try {
      sessions = await fetchAll(() => {
        let q = sb.from('sessions').select('id,student_id,teacher_id,session_date,session_time,start_at,duration_min,status,is_trial,report_reopened')
          .gte('session_date', state.start).lte('session_date', end).order('session_date').order('session_time').order('id');
        if (state.teacher) q = q.eq('teacher_id', state.teacher);
        return q;
      });
      const calls = [
        fetchAll(() => sb.from('students').select('id,full_name,parent_id,is_trial').order('id')),
        fetchAll(() => sb.from('parents').select('id,full_name,phone,whatsapp,country').order('id')),
        !teachers.length ? fetchAll(() => sb.from('teachers').select('id,full_name').order('full_name').order('id')) : Promise.resolve(teachers),
      ];
      [students, parents, teachers] = await Promise.all(calls);
      reports = [];
      const ids = sessions.map(s => s.id);
      for (let i = 0; i < ids.length; i += 150) {
        const { data, error } = await sb.from('session_reports').select(REPORT_COLS).in('session_id', ids.slice(i, i + 150));
        if (error) throw error; reports.push(...(data || []));
        if (staff) {   // ملاحظات الإدارة مقفولة على الجدول (011)، بتتقرا من view للإدارة بس
          const { data: nd, error: ne } = await sb.from('session_staff_notes').select('session_id,staff_notes').in('session_id', ids.slice(i, i + 150));
          if (ne) throw ne;
          for (const n of nd || []) { const r = reports.find(x => x.session_id === n.session_id); if (r) r.staff_notes = n.staff_notes; }
        }
      }
      if (isTeacher) {
        const { data } = await sb.from('teacher_month_pay').select('*').eq('month', cairoMonth()).maybeSingle();
        pay = data || null;
      }
    } catch (e) { body.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }
  const stu = id => students.find(s => s.id === id);
  const rep = id => reports.find(r => r.session_id === id);
  const tname = id => teachers.find(t => t.id === id)?.full_name || '';

  function draw() {
    const end = addDays(state.start, 6);
    const nav = h('div', { class: 'toolbar simple', id: 'week-nav' },
      h('div', { class: 'week-ctl' },
        h('button', { class: 'btn small', id: 'week-prev', onclick: () => { state.start = addDays(state.start, -7); load(); } }, '‹ الأسبوع اللي فات'),
        h('button', { class: 'btn small', id: 'week-today', onclick: () => { state.start = weekStart(today); load(); } }, 'اليوم'),
        h('button', { class: 'btn small', id: 'week-next', onclick: () => { state.start = addDays(state.start, 7); load(); } }, 'الأسبوع الجاي ›')),
      h('div', { class: 'muted small', id: 'week-range' }, `${arDate(state.start)} → ${arDate(end)}`),
      staff ? h('select', { id: 'filter-teacher', 'aria-label': 'المعلم', onchange: e => { state.teacher = e.target.value; load(); } },
        h('option', { value: '' }, 'كل المعلمين'), ...teachers.map(t => h('option', { value: t.id, selected: state.teacher === t.id }, t.full_name))) : null);

    const payCard = isTeacher ? h('div', { class: 'card', id: 'my-pay' },
      h('strong', null, 'أجري هذا الشهر'),
      pay ? h('div', null, `${pay.sessions_count} حصة · ${pay.minutes} دقيقة · الإجمالي ${fmtEGP(pay.total_pay)}`,
        pay.gifts || pay.deductions ? h('div', { class: 'muted small' }, `هدايا ${fmtEGP(pay.gifts)} · خصومات ${fmtEGP(pay.deductions)}`) : null,
        pay.unrated_sessions ? h('div', { class: 'form-error' }, `${pay.unrated_sessions} حصة من غير سعر ساعة، كلّم الإدارة`) : null)
        : h('div', { class: 'muted' }, 'مفيش حصص محسوبة لسه.'),
      h('div', { class: 'muted small' }, 'الأجر من مدة خطة الطالب × أجر الساعة. الغياب بعذر مش بيتحسب، والغياب بدون عذر بيتحسب.')) : null;

    const days = Array.from({ length: 7 }, (_, i) => addDays(state.start, i));
    body.replaceChildren(nav, payCard, ...days.map(d => {
      const list = sessions.filter(s => s.session_date === d);
      return h('section', { class: 'day-block', 'data-date': d },
        h('h3', { class: d === today ? 'today' : '' }, arDate(d), d === today ? badge('النهاردة', 'gold') : null),
        list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'cards' },
          h('thead', null, h('tr', null, ['الوقت', 'الطالب', staff ? 'المعلم' : null, 'المدة', 'الحالة', 'التقرير', ''].filter(Boolean).map(t => h('th', null, t)))),
          h('tbody', null, list.map(rowOf)))) : h('p', { class: 'muted small' }, 'مفيش حصص.'));
    }));
  }

  function rowOf(s) {
    const st = stu(s.student_id), r = rep(s.id);
    const [sl, sk] = STATUS[s.status] || [s.status, ''];
    const repBadge = !r ? badge('لسه', 'muted') : r.shared_at ? badge('اتشارك', 'ok') : badge('محفوظ', 'gold');
    return h('tr', { 'data-id': s.id, 'data-status': s.status },
      h('td', { 'data-label': 'الوقت' }, fmtTime(s.session_time)),
      h('td', { 'data-label': 'الطالب' }, h('span', { dir: 'auto' }, st?.full_name || '—'), s.is_trial ? badge('تجريبي', 'gold') : null),
      staff ? h('td', { 'data-label': 'المعلم' }, tname(s.teacher_id) || '—') : null,
      h('td', { 'data-label': 'المدة' }, `${s.duration_min} د`),
      h('td', { 'data-label': 'الحالة' }, badge(sl, sk)),
      h('td', { 'data-label': 'التقرير' }, repBadge, r ? h('span', { class: 'muted small' }, ' ' + ATTENDANCE[r.attendance]) : null),
      h('td', { class: 'actions' }, h('button', { class: 'btn small primary', 'data-act': 'report', onclick: () => openReport(s) }, r ? 'التقرير' : 'تسجيل تقرير')));
  }

  // ------------------------------------------------------------------ التقرير ---
  function openReport(s) {
    const st = stu(s.student_id) || { full_name: '' };
    const parent = parents.find(p => p.id === st.parent_id);
    const existing = rep(s.id);
    const locked = !!existing?.shared_at;
    const win = staff ? { ok: true } : reportWindow(s, today);
    const readOnly = locked || !win.ok;
    const v = existing || { attendance: 'present' };

    const att = Object.entries(ATTENDANCE).map(([k, l]) => ({ k, l, input: h('input', { type: 'radio', name: 'attendance', id: `att-${k}`, value: k, checked: v.attendance === k, disabled: readOnly }) }));
    const rating = h('select', { id: 'rp-rating', disabled: readOnly }, h('option', { value: '' }, 'من غير تقييم'),
      ...[5, 4, 3, 2, 1].map(n => h('option', { value: n, selected: Number(v.rating) === n }, '★'.repeat(n) + ' (' + n + ')')));
    const inputs = Object.fromEntries([...FIELDS, ...HW, ['notes', 'ملاحظات للأهل']].map(([k]) => [k, h('textarea', { id: `rp-${k}`, rows: 2, disabled: readOnly }, v[k] || '')]));
    const staffNotes = staff ? h('textarea', { id: 'rp-staff_notes', rows: 2 }, v.staff_notes || '') : null;
    const presentBox = h('div', { id: 'rp-present-fields' },
      field('التقييم', rating),
      FIELDS.map(([k, l]) => field(l, inputs[k])), h('h4', null, 'الواجب'), HW.map(([k, l]) => field(l, inputs[k])));
    const sync = () => { const a = att.find(x => x.input.checked)?.k; presentBox.hidden = a !== 'present'; hint.textContent = HINTS[a] || ''; };
    const HINTS = { present: 'الحصة بتتحسب وبتتخصم من الباقة وبتتدفع للمعلم بعد «شارك».',
      absent_excused: 'غياب بعذر: مفيش خصم ولا أجر. الخانة في الشيت بتفضل فاضية.',
      absent_unexcused: 'غياب بدون عذر: حصة كاملة بتتخصم من الباقة وبتتدفع للمعلم بعد «شارك» (علامة «غ» في الشيت).' };
    const hint = h('div', { class: 'hint', id: 'rp-hint' });
    att.forEach(a => a.input.addEventListener('change', sync));

    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'rp-errors' });
    const save = h('button', { type: 'button', class: 'btn', id: 'rp-save', disabled: readOnly }, 'حفظ');
    const share = h('button', { type: 'button', class: 'btn primary', id: 'rp-share' }, locked ? 'إعادة إرسال على واتساب' : 'شارك على واتساب');
    const textBox = h('textarea', { id: 'rp-text', rows: 8, readonly: true, dir: 'auto' });

    const collect = () => {
      const a = att.find(x => x.input.checked)?.k || 'present';
      const nz = k => (inputs[k].value.trim() || null);
      const p = { attendance: a, notes: nz('notes') };
      if (a === 'present') { p.rating = rating.value ? Number(rating.value) : null; for (const [k] of [...FIELDS, ...HW]) p[k] = nz(k); }
      else { p.rating = null; for (const [k] of [...FIELDS, ...HW]) p[k] = null; }
      if (staff && staffNotes) p.staff_notes = staffNotes.value.trim() || null;
      return p;
    };
    const textOf = p => buildReportText({ studentName: st.full_name, teacherName: tname(s.teacher_id) || '', session: s, report: { ...v, ...p } });
    const refreshText = () => { textBox.value = textOf(readOnly ? v : collect()); };

    async function persist(extra) {
      const payload = { ...collect(), ...extra };
      const { error } = existing
        ? await sb.from('session_reports').update(payload).eq('session_id', s.id)
        : await sb.from('session_reports').insert({ ...payload, session_id: s.id, submitted_by: me.id });
      return { payload, error };
    }

    save.addEventListener('click', () => withBusy(save, async () => {
      errBox.replaceChildren();
      const { error } = await persist({});
      if (error) { errBox.replaceChildren(friendlyError(error)); return; }
      toast('اتحفظ التقرير', 'ok'); modal.close(); await load();
    }));

    share.addEventListener('click', () => {
      errBox.replaceChildren();
      const phone = normalizePhone(parent?.whatsapp || parent?.phone, parent?.country);
      // نفتح التبويب الأول بنفس الضغطة (عشان المتصفح ما يمنعوش)، وبعدين نوجّهه لواتساب بعد تسجيل المشاركة.
      const win2 = window.open('about:blank', '_blank');
      withBusy(share, async () => {
        let text, shareOk = true;
        if (locked) { text = textOf({}); }
        else {
          const { payload, error } = await persist({ shared_at: new Date().toISOString() });
          if (error) { if (win2) win2.close(); errBox.replaceChildren(friendlyError(error)); return; }
          text = textOf(payload);
        }
        const url = waLink(phone, text);
        if (win2) win2.location.href = url; else { shareOk = false; textBox.value = text; refreshHidden.hidden = false; }
        toast(locked ? 'اتفتح واتساب' : 'اتسجلت المشاركة', 'ok');
        if (!phone) toast('مفيش رقم صالح لولي الأمر: اختار جهة الاتصال بنفسك في واتساب', 'info');
        if (shareOk) { modal.close(); await load(); } else await load();
      });
    });

    const copy = h('button', { type: 'button', class: 'btn small', id: 'rp-copy', onclick: async () => {
      refreshText(); try { await navigator.clipboard.writeText(textBox.value); toast('اتنسخ النص', 'ok'); } catch { textBox.select(); toast('ظلّل النص وانسخه', 'info'); } } }, 'نسخ النص');
    const refreshHidden = h('div', { id: 'rp-text-box', hidden: true }, h('p', { class: 'muted small' }, 'المتصفح منع فتح واتساب. انسخ النص وابعته بنفسك.'), textBox);
    const preview = h('details', { id: 'rp-preview' }, h('summary', null, 'معاينة نص التقرير'), textBox, copy);
    preview.addEventListener('toggle', refreshText);

    const info = h('div', { class: 'muted small' }, `${arDate(s.session_date)} · ${fmtTime(s.session_time)} · ${s.duration_min} دقيقة`,
      parent ? ` · ولي الأمر: ${parent.full_name}` : ' · مفيش ولي أمر مسجّل');
    const form = h('form', { class: 'form', onsubmit: e => e.preventDefault() },
      info,
      locked ? h('div', { class: 'form-ok', id: 'rp-locked' }, 'التقرير اتشارك وبقى مقفول.') : null,
      !win.ok && !locked ? h('div', { class: 'form-error', id: 'rp-window' }, win.why) : null,
      h('fieldset', { class: 'att' }, h('legend', null, 'الحضور'), att.map(a => h('label', { class: 'check', for: a.input.id }, a.input, a.l))),
      hint, presentBox, field('ملاحظات للأهل', inputs.notes),
      staff ? field('ملاحظات الإدارة (ما بتتبعتش للأهل)', staffNotes) : null,
      preview, refreshHidden, errBox,
      h('div', { class: 'form-actions' }, save, readOnly && !locked ? null : share, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إغلاق')));
    const modal = openModal(`تقرير: ${st.full_name}`, form, { wide: true });
    sync();
  }

  await load();
}
