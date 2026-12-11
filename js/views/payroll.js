import { sb, fetchAll, friendlyError } from '../api.js';
import { h, fmtEGP, parseEGP, cairoMonth } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';

const KIND = { gift: 'هدية (بتزيد الأجر)', deduction: 'خصم (بينقص الأجر)' };
const opt = (value, label, selected) => h('option', { value, selected }, label);

// أجور المعلمين: أجر الحصص (مدة الخطة × أجر الساعة) + هدايا − خصومات. الهدية والخصم على أجر المعلم بس، مش حساب الطالب.
export async function renderPayroll(el) {
  const state = { month: cairoMonth() };
  let teachers = [], pay = [], rates = [];
  const box = h('div', { id: 'payroll-box' });
  el.replaceChildren(h('h1', null, 'أجور المعلمين'), box);

  async function load() {
    box.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    try {
      [teachers, pay, rates] = await Promise.all([
        fetchAll(() => sb.from('teachers').select('id,full_name,status').order('full_name').order('id')),
        fetchAll(() => sb.from('teacher_month_pay').select('*').eq('month', state.month).order('teacher_id')),
        fetchAll(() => sb.from('teacher_rates').select('*').order('teacher_id').order('month')),
      ]);
    } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }
  const rateFor = (tid, month) => rates.filter(r => r.teacher_id === tid && r.month <= month).sort((a, b) => b.month.localeCompare(a.month))[0];

  function draw() {
    const month = h('input', { type: 'month', id: 'pr-month', value: state.month, dir: 'ltr', 'aria-label': 'الشهر',
      onchange: e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { state.month = e.target.value; load(); } } });
    const total = pay.reduce((a, p) => a + Number(p.total_pay || 0), 0);
    box.replaceChildren(
      h('div', { class: 'toolbar simple' }, month, h('div', { class: 'muted', id: 'pr-total' }, `إجمالي أجور الشهر: ${fmtEGP(total)}`)),
      h('div', { class: 'table-wrap' }, h('table', { class: 'cards', id: 'payroll-table' },
        h('thead', null, h('tr', null, ['المعلم', 'أجر الساعة', 'الحصص', 'الدقايق', 'أجر الحصص', 'هدايا', 'خصومات', 'الإجمالي', ''].map(t => h('th', null, t)))),
        h('tbody', null, teachers.map(t => {
          const p = pay.find(x => x.teacher_id === t.id) || {}, r = rateFor(t.id, state.month);
          return h('tr', { 'data-id': t.id },
            h('td', { 'data-label': 'المعلم' }, h('strong', { dir: 'auto' }, t.full_name), t.status !== 'active' ? badge('موقوف', 'muted') : null, p.unrated_sessions ? badge('حصص بدون سعر', 'warn') : null),
            h('td', { 'data-label': 'أجر الساعة' }, r ? fmtEGP(r.hourly_rate) : h('span', { class: 'form-error' }, 'مش محدد')),
            h('td', { 'data-label': 'الحصص' }, p.sessions_count ?? 0), h('td', { 'data-label': 'الدقايق' }, p.minutes ?? 0),
            h('td', { 'data-label': 'أجر الحصص' }, fmtEGP(p.hours_pay ?? 0)), h('td', { 'data-label': 'هدايا' }, fmtEGP(p.gifts ?? 0)),
            h('td', { 'data-label': 'خصومات' }, fmtEGP(p.deductions ?? 0)), h('td', { 'data-label': 'الإجمالي', class: 'total' }, h('strong', null, fmtEGP(p.total_pay ?? 0))),
            h('td', { class: 'actions' }, h('button', { class: 'btn small', 'data-act': 'adjust', onclick: () => openTeacher(t) }, 'تسويات وأجر الساعة')));
        })))));
  }

  async function openTeacher(t) {
    const body = h('div', { id: 'teacher-pay' });
    const modal = openModal(`${t.full_name} · ${state.month}`, body, { wide: true });
    async function refresh() {
      const { data: adj, error } = await sb.from('teacher_adjustments').select('*').eq('teacher_id', t.id).eq('month', state.month).order('created_at');
      if (error) { body.replaceChildren(h('p', { class: 'form-error' }, friendlyError(error))); return; }
      const reversed = new Set((adj || []).filter(a => a.reverses_id).map(a => a.reverses_id));
      const cur = rateFor(t.id, state.month);

      // أجر الساعة لشهر معيّن
      const rate = h('input', { type: 'text', id: 'rt-amount', inputmode: 'decimal', dir: 'ltr', placeholder: 'ج.م في الساعة', value: cur && cur.month === state.month ? (cur.hourly_rate / 100).toFixed(2) : '' });
      const rateErr = h('div', { class: 'form-error', id: 'rt-errors' });
      const rateGo = h('button', { type: 'button', class: 'btn', id: 'rt-go' }, 'حفظ أجر الساعة');
      rateGo.addEventListener('click', () => withBusy(rateGo, async () => {
        rateErr.replaceChildren(); const a = parseEGP(rate.value);
        if (a == null) { rateErr.replaceChildren('المبلغ غير صحيح'); return; }
        const same = rates.find(r => r.teacher_id === t.id && r.month === state.month);
        const { error: e } = same ? await sb.from('teacher_rates').update({ hourly_rate: a }).eq('teacher_id', t.id).eq('month', state.month)
          : await sb.from('teacher_rates').insert({ teacher_id: t.id, month: state.month, hourly_rate: a });
        if (e) { rateErr.replaceChildren(friendlyError(e)); return; }
        toast('اتحفظ أجر الساعة', 'ok'); modal.close(); await load();
      }));

      // هدية/خصم
      const kind = h('select', { id: 'adj-kind' }, ...Object.entries(KIND).map(([k, l]) => opt(k, l, k === 'gift')));
      const amount = h('input', { type: 'text', id: 'adj-amount', inputmode: 'decimal', dir: 'ltr', placeholder: 'بالجنيه' });
      const note = h('input', { type: 'text', id: 'adj-note', placeholder: 'ملاحظة / اسم الطالب التجريبي' });
      const err = h('div', { class: 'form-error', role: 'alert', id: 'adj-errors' });
      const go = h('button', { type: 'submit', class: 'btn primary', id: 'adj-go' }, 'إضافة');
      const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
        e.preventDefault(); err.replaceChildren(); const a = parseEGP(amount.value);
        if (a == null || a <= 0) { err.replaceChildren('المبلغ غير صحيح (موجب بالجنيه، والخصم بيتكتب بالموجب)'); return; }
        await withBusy(go, async () => {
          const { error: e2 } = await sb.from('teacher_adjustments').insert({ teacher_id: t.id, month: state.month, kind: kind.value, amount: a, note: note.value.trim() || null, source: 'manual' });
          if (e2) { err.replaceChildren(friendlyError(e2)); return; }
          toast('اتسجلت التسوية', 'ok'); await refresh(); await load();
        });
      } }, h('div', { class: 'grid2' }, field('النوع', kind), field('المبلغ (ج.م)', amount)), field('ملاحظة', note), err, h('div', { class: 'form-actions' }, go));

      body.replaceChildren(
        h('h4', null, 'أجر الساعة'), h('div', { class: 'muted small' }, cur ? `الساري: ${fmtEGP(cur.hourly_rate)} (من ${cur.month})` : 'مفيش أجر ساعة محدد: الحصص هتبان «بدون سعر».'),
        h('div', { class: 'grid2' }, field(`أجر ساعة ${state.month}`, rate), h('div', { class: 'form-actions' }, rateGo)), rateErr,
        h('h4', null, 'هدايا وخصومات الشهر (فلوس على أجر المعلم)'),
        ...((adj || []).length ? adj.map(a => h('div', { class: 'pay-line', 'data-adj': a.id },
          h('span', null, `${a.kind === 'gift' ? 'هدية' : 'خصم'} · ${fmtEGP(a.amount)}${a.note ? ' · ' + a.note : ''}${a.source === 'sheet' ? ' · من الشيت' : ''}`),
          a.reverses_id ? badge('قيد عكسي', 'muted') : reversed.has(a.id) ? badge('اتعكست', 'muted')
            : h('button', { class: 'btn small danger', 'data-act': 'reverse-adj', onclick: async ev => {
              const reason = window.prompt('سبب العكس؟'); if (reason == null) return;
              await withBusy(ev.target, async () => {
                const { error: e3 } = await sb.rpc('reverse_adjustment', { p_adj: a.id, p_note: reason.trim() || null });
                if (e3) { toast(friendlyError(e3), 'error'); return; }
                toast('اتعمل قيد عكسي', 'ok'); await refresh(); await load();
              });
            } }, 'عكس'))) : [h('div', { class: 'muted small' }, 'مفيش تسويات.')]),
        h('h4', null, 'إضافة تسوية'), form,
        h('div', { class: 'hint' }, 'الهدية والخصم مبالغ بالجنيه بتتحسب على أجر المعلم، ومش بتأثر على باقة ولا حساب الطالب. التسوية ما بتتعدلش: التصحيح بقيد عكسي.'));
    }
    await refresh();
  }

  await load();
}
