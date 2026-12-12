import { sb, fetchAll, friendlyError, can } from '../api.js';
import { h, fmtEGP, parseEGP, cairoToday, cairoMonth } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';
import { buildStatementText, normalizePhone, waLink } from '../report-logic.js';

export const MONEY_PAGES = ['packages', 'finance', 'finance2', 'sheet'];
const KINDS = { payment: 'دفعة', discount: 'خصم', scholarship: 'منحة' };
// حالة الدفع من الفلوس المسجلة فعلًا (مش من السعر)، وحالة الاكتمال من الحصص
const payOf = r => { const paid = Number(r.paid_total || 0); const price = r.price == null ? null : Number(r.price);
  if (paid <= 0) return { label: 'غير مدفوعة', tone: 'warn' };
  if (price != null && price > 0 && paid < price) return { label: 'مدفوعة جزئيًا', tone: 'gold' };
  return { label: 'مدفوعة', tone: 'ok' }; };
const doneOf = r => { const u = Number(r.used_sessions || 0), t = Number(r.total_sessions || 0);
  if (t > 0 && u >= t) return { label: 'مكتملة', tone: 'muted' };
  return r.active ? { label: 'جارية', tone: 'ok' } : { label: 'منتهية', tone: 'muted' }; };
const PAY_STATES = ['مدفوعة', 'مدفوعة جزئيًا', 'غير مدفوعة'];
const REASON = { attended: 'حضور', absent_unexcused: 'غياب بدون عذر', manual: 'يدوي' };
const norm = s => String(s || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/\s+/g, ' ').trim();
const opt = (value, label, selected) => h('option', { value, selected }, label);
// الشهر السابق بحساب نصي بحت + اسم الشهر بالعربي
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const prevMonth = mk => { let y = +mk.slice(0, 4), m = +mk.slice(5, 7) - 1; if (m < 1) { m = 12; y--; } return y + '-' + String(m).padStart(2, '0'); };
const mLabel = mk => AR_MONTHS[+mk.slice(5, 7) - 1] + ' ' + mk.slice(0, 4);

// الباقات والمدفوعات وكشف الحساب. كل الفلوس بالقروش. الدفعات ما بتتعدلش: التصحيح بقيد عكسي.
export async function renderPackages(el, { me }) {
  const canWrite = MONEY_PAGES.some(p => can(me, p));
  const _curM = cairoMonth();
  const _prevM = prevMonth(_curM);
  const state = { q: '', scope: 'active', pay: '', sort: (localStorage.getItem('athar.pkgSort') || 'normal'), month: (localStorage.getItem('athar.pkgMonth') || _curM) };
  let rows = [], students = [], parents = [], teachers = [];
  const box = h('div', { id: 'packages-box' });
  el.replaceChildren(h('h1', null, 'الباقات والمدفوعات'), box);

  async function load() {
    box.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    try {
      [rows, students, parents, teachers] = await Promise.all([
        fetchAll(() => sb.from('student_statement').select('*').order('full_name').order('month').order('package_id')),
        fetchAll(() => sb.from('students').select('id,full_name,status,is_trial,parent_id,pay_mode,teacher_id').order('full_name').order('id')),
        fetchAll(() => sb.from('parents').select('id,full_name,phone,whatsapp,country').order('id')),
        fetchAll(() => sb.from('teachers').select('id,full_name,status').order('full_name').order('id')),
      ]);
    } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }

  function draw() {
    const search = h('input', { type: 'search', id: 'pkg-search', placeholder: 'بحث باسم الطالب', value: state.q, 'aria-label': 'بحث', oninput: e => { state.q = e.target.value; drawRows(); } });
    const scope = h('select', { id: 'pkg-scope', 'aria-label': 'النطاق', onchange: e => { state.scope = e.target.value; drawRows(); } },
      opt('active', 'الباقات الحالية', state.scope === 'active'), opt('all', 'كل الباقات', state.scope === 'all'));
    const pay = h('select', { id: 'pkg-pay', 'aria-label': 'حالة الدفع', onchange: e => { state.pay = e.target.value; drawRows(); } },
      opt('', 'كل حالات الدفع', !state.pay), ...PAY_STATES.map(k => opt(k, k, state.pay === k)));
    const month = h('select', { id: 'pkg-month', 'aria-label': 'الشهر', onchange: e => { state.month = e.target.value; try { localStorage.setItem('athar.pkgMonth', state.month); } catch (_) {} drawRows(); } },
      opt(_curM, 'الشهر الحالي (' + mLabel(_curM) + ')', state.month === _curM), opt(_prevM, 'الشهر السابق (' + mLabel(_prevM) + ')', state.month === _prevM), opt('all', 'كل الشهور', state.month === 'all'));
    const sort = h('select', { id: 'pkg-sort', 'aria-label': 'الترتيب', onchange: e => { state.sort = e.target.value; try { localStorage.setItem('athar.pkgSort', state.sort); } catch (_) {} drawRows(); } },
      opt('normal', 'الترتيب العادي', state.sort !== 'teacher'), opt('teacher', 'حسب المعلم (أبجدي)', state.sort === 'teacher'));
    box.replaceChildren(
      h('div', { class: 'toolbar simple' }, search, scope, pay, month, sort, canWrite ? h('button', { class: 'btn primary', id: 'new-package', onclick: openNewPackage }, '+ باقة جديدة') : null),
      h('div', { class: 'muted small', id: 'pkg-count', 'aria-live': 'polite' }),
      h('div', { class: 'flex mb', id: 'pkg-totals', style: 'gap:10px;flex-wrap:wrap' }), h('div', { id: 'pkg-table' }));
    drawRows();
  }

  // صف واحد من جدول الباقات
  function rowFor(r) {
    return h('tr', { 'data-id': r.package_id, 'data-student': r.student_id },
      h('td', { 'data-label': 'الطالب' }, h('strong', { dir: 'auto' }, r.full_name), r.active ? null : badge('منتهية', 'muted')),
      h('td', { 'data-label': 'الشهر' }, r.month),
      h('td', { 'data-label': 'الحصص' }, `${r.used_sessions}/${r.total_sessions}`, h('span', { class: 'muted small' }, ` (باقي ${r.remaining_sessions})`)),
      h('td', { 'data-label': 'السعر' }, r.price == null ? '—' : fmtEGP(r.price)),
      h('td', { 'data-label': 'المدفوع' }, fmtEGP(r.paid_total)),
      h('td', { 'data-label': 'المتبقي عليه', class: 'due' }, r.due == null ? '—' : fmtEGP(r.due)),
      h('td', { 'data-label': 'الدفع' }, badge(payOf(r).label, payOf(r).tone), ' ', badge(doneOf(r).label, doneOf(r).tone)),
      h('td', { class: 'actions' },
        h('button', { class: 'btn small', 'data-act': 'statement', onclick: () => openStatement(r.student_id) }, 'كشف الحساب'),
        canWrite ? h('button', { class: 'btn small', 'data-act': 'pay', onclick: () => openPayment(r) }, 'دفعة') : null,
        canWrite ? h('button', { class: 'btn small', 'data-act': 'sessions', onclick: () => openSessions(r) }, 'تعديل الحصص') : null));
  }

  const teacherIdOf = id => (students.find(s => s.id === id) || {}).teacher_id || '';
  const teacherNameOf = id => ((teachers.find(t => t.id === id) || {}).full_name || '');

  // تجميع حسب المعلم: مجموعات المعلمين أبجديًا، والطلاب أبجديًا جوه كل مجموعة.
  function groupByTeacher(list) {
    const groups = new Map();
    list.forEach(r => { const k = teacherIdOf(r.student_id); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    const order = [...groups.keys()].map(k => ({ k, name: teacherNameOf(k) || 'بدون معلم' }))
      .sort((a, b) => (a.k ? 0 : 1) - (b.k ? 0 : 1) || a.name.localeCompare(b.name, 'ar'));
    return order.map(g => ({ name: g.name, rows: groups.get(g.k).slice().sort((a, b) =>
      (payOf(a).label === 'مدفوعة' ? 1 : 0) - (payOf(b).label === 'مدفوعة' ? 1 : 0)
      || String(a.full_name).localeCompare(String(b.full_name), 'ar') || String(a.month).localeCompare(String(b.month))) }));
  }

  function drawRows() {
    const q = norm(state.q);
    const paidOf = r => payOf(r).label === 'مدفوعة' ? 0 : 1;
    const base = rows.filter(r => (state.scope === 'all' || r.active) && (!state.pay || payOf(r).label === state.pay) && (!q || norm(r.full_name).includes(q)));
    // كل الشهور = كل الباقات من غير أي حد تاريخي، ومعاها عدد كل شهر
    const mc = {}; base.forEach(r => { const k = String(r.month || ''); if (k) mc[k] = (mc[k] || 0) + 1; });
    const monthCounts = Object.keys(mc).sort().map(k => mLabel(k) + ': ' + mc[k]).join(' · ') + ' · الإجمالي ' + base.length;
    const list = base.filter(r => state.month === 'all' || String(r.month) === state.month)
      .slice().sort((a, b) => paidOf(a) - paidOf(b) || String(a.full_name).localeCompare(String(b.full_name), 'ar'));
    const dueSum = list.reduce((a, r) => a + (r.due > 0 ? Number(r.due) : 0), 0);
    document.getElementById('pkg-count').textContent = `${list.length} باقة · إجمالي المتبقي على الطلاب ${fmtEGP(dueSum)} · ${monthCounts}`;
    // رقمين جانب بعض: المعروض بعد الفلاتر، والإجمالي الكلي لنفس نطاق الشهر (محسوبين مرة واحدة على مجموعة كاملة)
    const _tot = (arr) => arr.reduce((a, r) => ({ n: a.n + 1, paidN: a.paidN + (paidOf(r) ? 1 : 0),
      paid: a.paid + Number(r.paid_total || 0), due: a.due + Math.max(0, Number(r.due || 0)) }), { n: 0, paidN: 0, paid: 0, due: 0 });
    const _card = (label, t, tone) => `<div class="panel" style="padding:10px 14px;border-right:5px solid ${tone}"><b>${label}</b><div class="muted">${t.n} باقة · ${t.paidN} مدفوعة</div><div>المدفوع <b style="color:var(--green)">${fmtEGP(t.paid)}</b> · المتبقي <b style="color:#c0392b">${fmtEGP(t.due)}</b></div></div>`;
    const scopeRows = rows.filter(r => state.month === 'all' || String(r.month) === state.month);
    const totBox = document.getElementById('pkg-totals');
    if (totBox) totBox.innerHTML = _card('النطاق: ' + (state.month === 'all' ? 'كل الشهور' : mLabel(state.month)), _tot(scopeRows), '#1e7e4b');
    const out = document.getElementById('pkg-table');
    if (!list.length) { out.replaceChildren(h('p', { class: 'muted' }, 'مفيش باقات مطابقة.')); return; }
    const body = [];
    if (state.sort === 'teacher') {
      groupByTeacher(list).forEach(g => {
        body.push(h('tr', { class: 'group-row' }, h('td', { colspan: 8 }, `${g.name} · ${g.rows.length} باقة`)));
        g.rows.forEach(r => body.push(rowFor(r)));
      });
    } else {
      list.forEach(r => body.push(rowFor(r)));
    }
    out.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'cards', id: 'packages-table' },
      h('thead', null, h('tr', null, ['الطالب', 'الشهر', 'الحصص', 'السعر', 'المدفوع', 'المتبقي عليه', 'الدفع', ''].map(t => h('th', null, t)))),
      h('tbody', null, body))));
  }

  // ------------------------------------------------------------- باقة جديدة ---
  function openNewPackage() {
    const free = students.filter(s => !s.is_trial && s.status === 'active');
    const stu = h('select', { id: 'np-student' }, opt('', 'اختار الطالب', true), ...free.map(s => opt(s.id, s.full_name, false)));
    const total = h('input', { type: 'number', id: 'np-total', min: 1, max: 300, step: 1, inputmode: 'numeric', required: true, placeholder: 'عدد الحصص' });
    const mode = h('select', { id: 'np-mode' }, opt('prepaid', 'مدفوعة مقدمًا', true), opt('postpaid', 'تُدفع بعد', false));
    const price = h('input', { type: 'text', id: 'np-price', inputmode: 'decimal', dir: 'ltr', placeholder: 'بالجنيه (اختياري)' });
    const started = h('input', { type: 'date', id: 'np-start', value: cairoToday(), dir: 'ltr' });
    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'np-errors' });
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'np-go' }, 'إضافة الباقة');
    stu.addEventListener('change', () => { const s = students.find(x => x.id === stu.value); if (s?.pay_mode) mode.value = s.pay_mode; });
    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      const n = Number(total.value), pr = price.value.trim() === '' ? null : parseEGP(price.value);
      if (!stu.value) { errBox.replaceChildren('اختار الطالب'); return; }
      if (!Number.isInteger(n) || n < 1 || n > 300) { errBox.replaceChildren('عدد الحصص من 1 لـ300'); return; }
      if (price.value.trim() !== '' && pr == null) { errBox.replaceChildren('السعر غير صحيح (جنيه وقرش بحد أقصى خانتين)'); return; }
      await withBusy(go, async () => {
        const { error } = await sb.from('packages').insert({ student_id: stu.value, total_sessions: n, mode: mode.value, price: pr, started_at: started.value });
        if (error) { errBox.replaceChildren(error.code === '23505' ? 'الطالب ده عنده باقة فعالة بالفعل. الباقة بتتجدد تلقائيًا لما تخلص.' : friendlyError(error)); return; }
        toast('اتضافت الباقة', 'ok'); modal.close(); await load();
      });
    } },
      field('الطالب', stu, { required: true }), h('div', { class: 'grid2' }, field('عدد الحصص', total, { required: true }), field('نظام الدفع', mode)),
      h('div', { class: 'grid2' }, field('السعر (ج.م)', price), field('تاريخ البداية', started)), errBox,
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal('باقة جديدة', form);
  }

  // -------------------------------------------------------------------- دفعة ---
  function openPayment(r) {
    const amount = h('input', { type: 'text', id: 'pay-amount', inputmode: 'decimal', dir: 'ltr', required: true, placeholder: 'بالجنيه' });
    const kind = h('select', { id: 'pay-kind' }, ...Object.entries(KINDS).map(([k, l]) => opt(k, l, k === 'payment')));
    const method = h('input', { type: 'text', id: 'pay-method', placeholder: 'تحويل / فودافون كاش / نقدًا' });
    const on = h('input', { type: 'date', id: 'pay-date', value: cairoToday(), dir: 'ltr' });
    const note = h('input', { type: 'text', id: 'pay-note', placeholder: 'ملاحظة (لازم للخصم والمنحة)' });
    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'pay-errors' });
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'pay-go' }, 'تسجيل');
    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      const a = parseEGP(amount.value);
      if (a == null || a <= 0) { errBox.replaceChildren('المبلغ غير صحيح'); return; }
      if (kind.value !== 'payment' && note.value.trim().length < 2) { errBox.replaceChildren('اكتب سبب الخصم أو المنحة'); return; }
      await withBusy(go, async () => {
        const { error } = await sb.from('package_payments').insert({ package_id: r.package_id, amount: a, kind: kind.value, paid_on: on.value, method: method.value.trim() || null, note: note.value.trim() || null });
        if (error) { errBox.replaceChildren(friendlyError(error)); return; }
        toast('اتسجلت الدفعة', 'ok'); modal.close(); await load();
      });
    } },
      h('p', null, `${r.full_name} · باقة ${r.month} · المتبقي ${r.due == null ? 'بدون سعر' : fmtEGP(r.due)}`),
      h('div', { class: 'grid2' }, field('المبلغ (ج.م)', amount, { required: true }), field('النوع', kind)),
      h('div', { class: 'grid2' }, field('الطريقة', method), field('التاريخ', on)), field('ملاحظة', note),
      h('div', { class: 'hint' }, 'الدفعة بعد تسجيلها ما بتتعدلش ولا بتتحذف. لو غلط، اعمل قيد عكسي من كشف الحساب.'), errBox,
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal('تسجيل دفعة', form);
  }

  // ------------------------------------------------------ تعديل عدد الحصص ---
  async function openSessions(r) {
    const n = h('input', { type: 'number', id: 'ps-new', min: 1, max: 300, step: 1, value: r.total_sessions, inputmode: 'numeric', required: true });
    const note = h('input', { type: 'text', id: 'ps-note', placeholder: 'السبب' });
    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'ps-errors' });
    const hist = h('div', { id: 'ps-history' });
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'ps-go' }, 'حفظ');
    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      const v = Number(n.value);
      if (!Number.isInteger(v) || v < 1 || v > 300) { errBox.replaceChildren('عدد غير صالح'); return; }
      if (v === r.total_sessions) { errBox.replaceChildren('نفس العدد الحالي'); return; }
      if (note.value.trim().length < 2) { errBox.replaceChildren('اكتب سبب التعديل'); return; }
      await withBusy(go, async () => {
        const { error } = await sb.rpc('admin_set_package_sessions', { p_package: r.package_id, p_new: v, p_note: note.value.trim() });
        if (error) { errBox.replaceChildren(friendlyError(error)); return; }
        toast('اتعدّل عدد الحصص واتسجل في السجل', 'ok'); modal.close(); await load();
      });
    } },
      h('p', null, `${r.full_name} · باقة ${r.month} · المستهلك ${r.used_sessions}`),
      field('عدد الحصص الجديد', n, { required: true }), field('سبب التعديل', note), errBox,
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')),
      h('h4', null, 'سجل التعديلات'), hist);
    const modal = openModal('تعديل عدد الحصص', form);
    const { data } = await sb.from('package_session_edits').select('*').eq('package_id', r.package_id).order('created_at');
    hist.replaceChildren(...((data || []).length ? data.map(x => h('div', { class: 'small' }, `${String(x.created_at).slice(0, 10)}: ${x.old_total} ← ${x.new_total}${x.note ? ' (' + x.note + ')' : ''}`)) : [h('div', { class: 'muted small' }, 'مفيش تعديلات سابقة.')]));
  }

  // ----------------------------------------------------------- كشف الحساب ---
  async function openStatement(studentId) {
    const mine = rows.filter(r => r.student_id === studentId);
    const stu = students.find(s => s.id === studentId);
    const parent = parents.find(p => p.id === stu?.parent_id);
    const body = h('div', { id: 'statement' }, h('p', { class: 'muted' }, 'جاري التحميل…'));
    const modal = openModal(`كشف حساب: ${mine[0]?.full_name || stu?.full_name || ''}`, body, { wide: true });
    const pkgIds = mine.map(r => r.package_id);
    try {
      const { data: pays, error: e1 } = await sb.from('package_payments').select('*').in('package_id', pkgIds).order('paid_on').order('created_at');
      const { data: debits, error: e2 } = await sb.from('session_debits').select('id,package_id,session_id,reason').in('package_id', pkgIds);
      if (e1 || e2) throw e1 || e2;
      const sids = (debits || []).map(d => d.session_id);
      const { data: sess } = sids.length ? await sb.from('sessions').select('id,session_date,session_time,duration_min').in('id', sids) : { data: [] };
      const sOf = id => (sess || []).find(x => x.id === id);
      const reversed = new Set((pays || []).filter(p => p.reverses_id).map(p => p.reverses_id));
      const sumRow = mine.reduce((a, r) => ({ price: a.price + Number(r.price || 0), paid: a.paid + Number(r.paid_total || 0), due: a.due + Math.max(0, Number(r.due || 0)) }), { price: 0, paid: 0, due: 0 });

      const waBtn = h('button', { class: 'btn small', id: 'st-wa', onclick: () => {
        const text = buildStatementText({ studentName: mine[0]?.full_name || stu?.full_name, rows: mine, fmt: fmtEGP });
        window.open(waLink(normalizePhone(parent?.whatsapp || parent?.phone, parent?.country), text), '_blank');
      } }, 'إرسال على واتساب');
      body.replaceChildren(
        h('div', { class: 'stats-row' }, h('div', null, 'الإجمالي ', h('strong', null, fmtEGP(sumRow.price))), h('div', null, 'المدفوع ', h('strong', null, fmtEGP(sumRow.paid))), h('div', null, 'المتبقي عليه ', h('strong', { id: 'st-due' }, fmtEGP(sumRow.due)))),
        waBtn,
        ...mine.map(r => h('section', { class: 'pkg-block', 'data-package': r.package_id },
          h('h3', null, `باقة ${r.month}`, r.active ? badge('حالية', 'ok') : badge('منتهية', 'muted'), badge(payOf(r).label, payOf(r).tone), ' ', badge(doneOf(r).label, doneOf(r).tone)),
          h('div', { class: 'muted' }, `${r.total_sessions} حصة · استُهلك ${r.used_sessions} · المتبقي ${r.remaining_sessions}`),
          h('h4', null, 'المدفوعات'),
          ...((pays || []).filter(p => p.package_id === r.package_id).map(p => h('div', { class: 'pay-line', 'data-pay': p.id },
            h('span', null, `${p.paid_on} · ${KINDS[p.kind]} · ${fmtEGP(p.amount)}${p.method ? ' · ' + p.method : ''}${p.note ? ' · ' + p.note : ''}`),
            p.reverses_id ? badge('قيد عكسي', 'muted') : reversed.has(p.id) ? badge('اتعكست', 'muted')
              : canWrite ? h('button', { class: 'btn small danger', 'data-act': 'reverse', onclick: e => reverse(e.target, p, modal) }, 'عكس') : null))),
          (pays || []).some(p => p.package_id === r.package_id) ? null : h('div', { class: 'muted small' }, 'مفيش مدفوعات.'),
          h('h4', null, 'الحصص المخصومة'),
          ...((debits || []).filter(d => d.package_id === r.package_id).map(d => ({ d, s: sOf(d.session_id) })).sort((a, b) => String(a.s?.session_date).localeCompare(String(b.s?.session_date)))
            .map(({ d, s }) => h('div', { class: 'small' }, `${s?.session_date || ''} ${s?.session_time ? String(s.session_time).slice(0, 5) : ''} · ${s?.duration_min || ''} د · ${REASON[d.reason] || d.reason}`))),
        )));
    } catch (e) { body.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); }
  }

  async function reverse(btn, p, modal) {
    const reason = window.prompt('سبب عكس الدفعة؟');
    if (reason == null) return;
    await withBusy(btn, async () => {
      const { error } = await sb.rpc('reverse_payment', { p_payment: p.id, p_note: reason.trim() || null });
      if (error) { toast(friendlyError(error), 'error'); return; }
      toast('اتعمل قيد عكسي', 'ok'); modal.close(); await load();
    });
  }

  await load();
}
