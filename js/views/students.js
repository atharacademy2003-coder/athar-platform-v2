import { sb, fetchAll, friendlyError, can } from '../api.js';
import { h, scheduleText, WEEKDAYS, WEEKDAY_ORDER, cairoToday, addDays } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';
import { validateStudent, buildStudentPayload, STATUSES, PAY_MODES, GENDERS } from '../student-logic.js';

// تطبيع عربي للبحث: يشيل التشكيل ويوحّد الألف والتاء المربوطة والياء.
const norm = s => String(s || '').toLowerCase()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/\s+/g, ' ').trim();

const opt = (value, label, selected) => h('option', { value, selected }, label);

export async function renderStudents(el, { me }) {
  const canWrite = can(me, 'students');
  const state = { q: '', status: 'active', trial: 'all', teacher: '', sort: (localStorage.getItem('athar.stuSort') || 'normal') };
  let students = [], teachers = [], parents = [];

  const listBox = h('div', { id: 'students-list' });
  el.replaceChildren(h('h1', null, 'الطلاب'), listBox);

  async function load() {
    listBox.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    try {
      [students, teachers, parents] = await Promise.all([
        fetchAll(() => sb.from('students').select('*').order('full_name').order('id')),
        fetchAll(() => sb.from('teachers').select('id,full_name,status').order('full_name').order('id')),
        fetchAll(() => sb.from('parents').select('id,full_name').order('full_name').order('id')),
      ]);
    } catch (e) { listBox.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }

  const teacherName = id => teachers.find(t => t.id === id)?.full_name || '';
  const parentName = id => parents.find(p => p.id === id)?.full_name || '';

  function draw() {
    const search = h('input', { type: 'search', id: 'student-search', placeholder: 'بحث بالاسم أو المعلم أو ولي الأمر', value: state.q, 'aria-label': 'بحث',
      oninput: e => { state.q = e.target.value; drawRows(); } });
    const status = h('select', { id: 'filter-status', 'aria-label': 'الحالة', onchange: e => { state.status = e.target.value; drawRows(); } },
      opt('all', 'كل الحالات', state.status === 'all'),
      ...Object.entries(STATUSES).map(([k, v]) => opt(k, v, state.status === k)));
    const trial = h('select', { id: 'filter-trial', 'aria-label': 'النوع', onchange: e => { state.trial = e.target.value; drawRows(); } },
      opt('all', 'عادي وتجريبي', state.trial === 'all'), opt('regular', 'عادي فقط', state.trial === 'regular'), opt('trial', 'تجريبي فقط', state.trial === 'trial'));
    const teacher = h('select', { id: 'filter-teacher', 'aria-label': 'المعلم', onchange: e => { state.teacher = e.target.value; drawRows(); } },
      opt('', 'كل المعلمين', !state.teacher), ...teachers.map(t => opt(t.id, t.full_name, state.teacher === t.id)));

    const sort = h('select', { id: 'student-sort', 'aria-label': 'الترتيب', onchange: e => { state.sort = e.target.value; try { localStorage.setItem('athar.stuSort', state.sort); } catch (_) {} drawRows(); } },
      opt('normal', 'الترتيب العادي', state.sort !== 'teacher'), opt('teacher', 'حسب المعلم (أبجدي)', state.sort === 'teacher'));
    listBox.replaceChildren(
      h('div', { class: 'toolbar' }, search, status, trial, teacher, sort,
        canWrite ? h('button', { class: 'btn primary', id: 'new-student', onclick: () => openForm(null) }, '+ طالب جديد') : null),
      h('div', { class: 'muted small', id: 'students-count', 'aria-live': 'polite' }),
      h('div', { id: 'students-table' }));
    drawRows();
  }

  // صف واحد من جدول الطلاب
  function rowFor(s) {
    return h('tr', { 'data-id': s.id },
      h('td', { 'data-label': 'الطالب' }, h('strong', { dir: 'auto' }, s.full_name),
        s.is_trial ? badge('تجريبي', 'gold') : null,
        s.status !== 'active' ? badge(STATUSES[s.status] || s.status, 'muted') : null),
      h('td', { 'data-label': 'المعلم' }, teacherName(s.teacher_id) || '—'),
      h('td', { 'data-label' : 'ولي الأمر' }, parentName(s.parent_id) || '—'),
      h('td', { 'data-label': 'الجدول' }, scheduleText(s) || '—'),
      h('td', { 'data-label': 'المدة' }, `${s.duration_min} د`),
      h('td', { class: 'actions' },
        canWrite ? h('button', { class: 'btn small', 'data-act': 'edit', onclick: () => openForm(s) }, 'تعديل') : null,
        canWrite ? h('button', { class: 'btn small', 'data-act': 'gen', disabled: s.status !== 'active',
          title: s.status !== 'active' ? 'التوليد للطلاب النشطين فقط' : null, onclick: () => openGenerate(s) }, 'توليد حصص') : null));
  }

  // تجميع حسب المعلم: مجموعات المعلمين أبجديًا، والطلاب أبجديًا جوه كل مجموعة.
  function groupByTeacher(list) {
    const groups = new Map();
    list.forEach(s => { const k = s.teacher_id || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); });
    const order = [...groups.keys()].map(k => ({ k, name: teacherName(k) || 'بدون معلم' }))
      .sort((a, b) => (a.k ? 0 : 1) - (b.k ? 0 : 1) || a.name.localeCompare(b.name, 'ar'));
    return order.map(g => ({ name: g.name, rows: groups.get(g.k).slice().sort((a, b) =>
      String(a.full_name).localeCompare(String(b.full_name), 'ar')) }));
  }

  function drawRows() {
    const q = norm(state.q);
    const rows = students.filter(s =>
      (state.status === 'all' || s.status === state.status) &&
      (state.trial === 'all' || (state.trial === 'trial') === !!s.is_trial) &&
      (!state.teacher || s.teacher_id === state.teacher) &&
      (!q || norm(`${s.full_name} ${teacherName(s.teacher_id)} ${parentName(s.parent_id)}`).includes(q)));
    document.getElementById('students-count').textContent = `${rows.length} طالب`;
    const box = document.getElementById('students-table');
    if (!rows.length) { box.replaceChildren(h('p', { class: 'muted' }, 'مفيش طلاب مطابقين.')); return; }
    const body = [];
    if (state.sort === 'teacher') {
      groupByTeacher(rows).forEach(g => {
        body.push(h('tr', { class: 'group-row' }, h('td', { colspan: 6 }, `${g.name} · ${g.rows.length} طالب`)));
        g.rows.forEach(s => body.push(rowFor(s)));
      });
    } else {
      rows.forEach(s => body.push(rowFor(s)));
    }
    box.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'cards' },
      h('thead', null, h('tr', null, ['الطالب', 'المعلم', 'ولي الأمر', 'الجدول', 'المدة', ''].map(t => h('th', null, t)))),
      h('tbody', null, body))));
  }

  // ------------------------------------------------------------ نموذج الطالب ---
  function openForm(s) {
    const isNew = !s;
    const v = s || { status: 'active', is_trial: false, weekdays: [], day_times: {} };
    const t5 = x => (x ? String(x).slice(0, 5) : '');

    const name = h('input', { type: 'text', id: 'sf-name', value: v.full_name || '', required: true, autocomplete: 'off' });
    const gender = h('select', { id: 'sf-gender' }, opt('', '—', !v.gender), ...Object.entries(GENDERS).map(([k, l]) => opt(k, l, v.gender === k)));
    const teacher = h('select', { id: 'sf-teacher' }, opt('', 'بدون معلم', !v.teacher_id), ...teachers.filter(t => t.status === 'active' || t.id === v.teacher_id).map(t => opt(t.id, t.full_name, v.teacher_id === t.id)));
    const parent = h('select', { id: 'sf-parent' }, opt('', 'بدون ولي أمر', !v.parent_id), ...parents.map(p => opt(p.id, p.full_name, v.parent_id === p.id)));
    const status = h('select', { id: 'sf-status' }, ...Object.entries(STATUSES).map(([k, l]) => opt(k, l, v.status === k)));
    const trial = h('input', { type: 'checkbox', id: 'sf-trial', checked: !!v.is_trial });
    // مدة الحصة: مفيش قيمة افتراضية عن قصد، لازم تتكتب.
    const duration = h('input', { type: 'number', id: 'sf-duration', min: 1, max: 240, step: 1, inputmode: 'numeric', required: true,
      placeholder: 'مثال: 30', value: v.duration_min ?? '' });
    const durationHint = h('div', { class: 'hint', id: 'sf-duration-hint' }, 'بالدقايق. الأجر والخصم من الباقة بيتحسبوا من المدة دي.');
    duration.addEventListener('input', () => {
      durationHint.textContent = !isNew && String(duration.value) !== String(v.duration_min)
        ? 'هتتغير على الحصص القادمة غير المنفّذة بس. الحصص اللي اتنفذت بتفضل بمدتها.'
        : 'بالدقايق. الأجر والخصم من الباقة بيتحسبوا من المدة دي.';
    });
    const payMode = h('select', { id: 'sf-paymode' }, opt('', '—', !v.pay_mode), ...Object.entries(PAY_MODES).map(([k, l]) => opt(k, l, v.pay_mode === k)));
    const startDate = h('input', { type: 'date', id: 'sf-start', value: v.start_date || '', dir: 'ltr' });
    const defTime = h('input', { type: 'time', id: 'sf-time', value: t5(v.session_time), dir: 'ltr' });

    const dayRows = WEEKDAY_ORDER.map(d => {
      const cb = h('input', { type: 'checkbox', id: `sf-day-${d}`, 'data-day': d, checked: (v.weekdays || []).includes(d) });
      const tm = h('input', { type: 'time', id: `sf-daytime-${d}`, 'data-day': d, value: t5((v.day_times || {})[String(d)]), dir: 'ltr',
        'aria-label': `وقت ${WEEKDAYS[d]}` });
      return { d, cb, tm, row: h('div', { class: 'day-row' }, h('label', { class: 'check', for: cb.id }, cb, WEEKDAYS[d]), tm) };
    });

    const phone = h('input', { type: 'tel', id: 'sf-phone', value: v.phone || '', dir: 'ltr' });
    const whatsapp = h('input', { type: 'tel', id: 'sf-wa', value: v.whatsapp || '', dir: 'ltr' });
    const country = h('input', { type: 'text', id: 'sf-country', value: v.country || '' });
    const link = h('input', { type: 'url', id: 'sf-link', value: v.meeting_link || '', dir: 'ltr' });
    const notes = h('textarea', { id: 'sf-notes', rows: 3 }, v.notes || '');

    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'sf-errors' });
    const save = h('button', { type: 'submit', class: 'btn primary', id: 'sf-save' }, isNew ? 'إضافة الطالب' : 'حفظ التعديلات');

    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      const values = {
        full_name: name.value, gender: gender.value, teacher_id: teacher.value, parent_id: parent.value, status: status.value,
        is_trial: trial.checked, duration_min: duration.value, pay_mode: payMode.value, start_date: startDate.value,
        session_time: defTime.value,
        weekdays: dayRows.filter(r => r.cb.checked).map(r => r.d),
        day_times: Object.fromEntries(dayRows.filter(r => r.cb.checked && r.tm.value).map(r => [r.d, r.tm.value])),
        phone: phone.value, whatsapp: whatsapp.value, country: country.value, meeting_link: link.value, notes: notes.value,
      };
      const errs = validateStudent(values);
      if (errs.length) { errBox.replaceChildren(h('ul', null, errs.map(x => h('li', null, x)))); return; }
      await withBusy(save, async () => {
        const payload = buildStudentPayload(values);
        const { error } = isNew
          ? await sb.from('students').insert(payload)
          : await sb.from('students').update(payload).eq('id', s.id);
        if (error) { errBox.replaceChildren(friendlyError(error)); return; }
        toast(isNew ? 'اتضاف الطالب' : 'اتحفظت التعديلات', 'ok');
        modal.close(); await load();
      });
    } },
      field('اسم الطالب', name, { required: true }),
      h('div', { class: 'grid2' }, field('المعلم', teacher), field('ولي الأمر', parent)),
      h('div', { class: 'grid2' }, field('مدة الحصة (دقيقة)', duration, { required: true }), field('الحالة', status)),
      durationHint,
      h('label', { class: 'check', for: trial.id }, trial, 'طالب تجريبي'),
      h('div', { class: 'hint' }, 'التجريبي ما بيتخصمش من باقة ومش بيظهر في كشف الحساب. فلوسه بتدخل أجر المعلم كـ«هدية».'),
      h('fieldset', { class: 'days' }, h('legend', null, 'الجدول الأسبوعي (بتوقيت القاهرة)'),
        field('الوقت الافتراضي لكل الأيام', defTime),
        h('div', { class: 'hint' }, 'علّم الأيام، وسيب وقت اليوم فاضي لو هو الوقت الافتراضي.'),
        dayRows.map(r => r.row)),
      h('div', { class: 'grid2' }, field('نظام الدفع', payMode), field('تاريخ البداية', startDate)),
      h('div', { class: 'grid2' }, field('الجنس', gender), field('الدولة', country)),
      h('div', { class: 'grid2' }, field('الهاتف', phone), field('واتساب', whatsapp)),
      field('رابط الحصة', link),
      field('ملاحظات', notes),
      errBox,
      h('div', { class: 'form-actions' }, save, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal(isNew ? 'طالب جديد' : 'تعديل الطالب', form, { wide: true });
    name.focus();
  }

  // ------------------------------------------------------------ توليد الحصص ---
  function openGenerate(s) {
    const today = cairoToday();
    const from = h('input', { type: 'date', id: 'gen-from', value: today, dir: 'ltr' });
    const to = h('input', { type: 'date', id: 'gen-to', value: addDays(today, 27), dir: 'ltr' });
    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'gen-errors' });
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'gen-go' }, 'توليد');
    const form = h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      if (!from.value || !to.value || to.value < from.value) { errBox.replaceChildren('اختار فترة صحيحة'); return; }
      if (addDays(from.value, 92) < to.value) { errBox.replaceChildren('الفترة أقصاها 3 شهور'); return; }
      await withBusy(go, async () => {
        const { data, error } = await sb.rpc('generate_sessions', { p_student: s.id, p_from: from.value, p_to: to.value });
        if (error) { errBox.replaceChildren(friendlyError(error)); return; }
        toast(data ? `اتولّد ${data} حصة` : 'مفيش حصص جديدة (الموجود قبل كده ما اتغيّرش)', 'ok');
        modal.close();
      });
    } },
      h('p', null, `هيتولّد جدول ${s.full_name} من أيامه الأسبوعية، بمدة ${s.duration_min} دقيقة. الحصص الموجودة بالفعل ما بتتغيّرش.`),
      !(s.weekdays || []).length ? h('p', { class: 'form-error' }, 'الطالب ده مالوش أيام أسبوعية، عدّل جدوله الأول.') : null,
      h('div', { class: 'grid2' }, field('من', from), field('إلى', to)),
      errBox,
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal('توليد حصص', form);
  }

  await load();
}
