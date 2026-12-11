import { sb, fetchAll, friendlyError, can } from '../api.js';
import { h } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';

const norm = s => String(s || '').toLowerCase()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/\s+/g, ' ').trim();

// أولياء الأمور: ولي الأمر ما بيدخلش المنصة، ده سجل بيانات بيتربط بالطلاب بس.
export async function renderParents(el, { me }) {
  const canWrite = can(me, 'parents') || can(me, 'students');
  let parents = [], students = [], q = '';
  const box = h('div', { id: 'parents-list' });
  el.replaceChildren(h('h1', null, 'أولياء الأمور'), box);

  async function load() {
    box.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    try {
      [parents, students] = await Promise.all([
        fetchAll(() => sb.from('parents').select('*').order('full_name').order('id')),
        fetchAll(() => sb.from('students').select('id,full_name,parent_id').order('id')),
      ]);
    } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }
  const kids = p => students.filter(s => s.parent_id === p.id);

  function draw() {
    box.replaceChildren(
      h('div', { class: 'toolbar simple' },
        h('input', { type: 'search', id: 'parent-search', placeholder: 'بحث بالاسم أو الهاتف أو اسم الابن', 'aria-label': 'بحث',
          oninput: e => { q = e.target.value; drawRows(); } }),
        canWrite ? h('button', { class: 'btn primary', id: 'new-parent', onclick: () => openForm(null) }, '+ ولي أمر جديد') : null),
      h('div', { class: 'muted small', id: 'parents-count', 'aria-live': 'polite' }),
      h('div', { id: 'parents-table' }));
    drawRows();
  }

  function drawRows() {
    const n = norm(q);
    const rows = parents.filter(p => !n || norm(`${p.full_name} ${p.phone || ''} ${p.whatsapp || ''} ${kids(p).map(s => s.full_name).join(' ')}`).includes(n));
    document.getElementById('parents-count').textContent = `${rows.length} ولي أمر`;
    const out = document.getElementById('parents-table');
    if (!rows.length) { out.replaceChildren(h('p', { class: 'muted' }, 'مفيش نتائج.')); return; }
    out.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'cards' },
      h('thead', null, h('tr', null, ['ولي الأمر', 'الهاتف', 'الأبناء', ''].map(t => h('th', null, t)))),
      h('tbody', null, rows.map(p => h('tr', { 'data-id': p.id },
        h('td', { 'data-label': 'ولي الأمر' }, h('strong', { dir: 'auto' }, p.full_name), p.status !== 'active' ? badge('موقوف', 'muted') : null),
        h('td', { 'data-label': 'الهاتف' }, h('span', { dir: 'ltr' }, p.whatsapp || p.phone || '—')),
        h('td', { 'data-label': 'الأبناء' }, kids(p).map(s => s.full_name).join('، ') || '—'),
        h('td', { class: 'actions' }, canWrite ? h('button', { class: 'btn small', 'data-act': 'edit', onclick: () => openForm(p) }, 'تعديل') : null)))))));
  }

  function openForm(p) {
    const isNew = !p;
    const v = p || { status: 'active' };
    const name = h('input', { type: 'text', id: 'pf-name', value: v.full_name || '', required: true, autocomplete: 'off' });
    const phone = h('input', { type: 'tel', id: 'pf-phone', value: v.phone || '', dir: 'ltr' });
    const wa = h('input', { type: 'tel', id: 'pf-wa', value: v.whatsapp || '', dir: 'ltr' });
    const email = h('input', { type: 'email', id: 'pf-email', value: v.email || '', dir: 'ltr' });
    const country = h('input', { type: 'text', id: 'pf-country', value: v.country || '' });
    const status = h('select', { id: 'pf-status' }, h('option', { value: 'active', selected: v.status === 'active' }, 'فعّال'), h('option', { value: 'disabled', selected: v.status === 'disabled' }, 'موقوف'));
    const notes = h('textarea', { id: 'pf-notes', rows: 3 }, v.notes || '');
    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'pf-errors' });
    const save = h('button', { type: 'submit', class: 'btn primary', id: 'pf-save' }, isNew ? 'إضافة' : 'حفظ التعديلات');
    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      if (!name.value.trim()) { errBox.replaceChildren('اسم ولي الأمر مطلوب'); return; }
      const nz = x => x.value.trim() || null;
      const payload = { full_name: name.value.trim(), phone: nz(phone), whatsapp: nz(wa), email: nz(email), country: nz(country), status: status.value, notes: nz(notes) };
      await withBusy(save, async () => {
        const { error } = isNew ? await sb.from('parents').insert(payload) : await sb.from('parents').update(payload).eq('id', p.id);
        if (error) { errBox.replaceChildren(friendlyError(error)); return; }
        toast(isNew ? 'اتضاف ولي الأمر' : 'اتحفظت التعديلات', 'ok'); modal.close(); await load();
      });
    } },
      field('الاسم', name, { required: true }),
      h('div', { class: 'grid2' }, field('الهاتف', phone), field('واتساب', wa)),
      h('div', { class: 'grid2' }, field('الإيميل', email), field('الدولة', country)),
      field('الحالة', status), field('ملاحظات', notes),
      !isNew && kids(p).length ? h('div', { class: 'hint' }, `الأبناء: ${kids(p).map(s => s.full_name).join('، ')} (الربط بيتغيّر من شاشة الطلاب)`) : null,
      errBox, h('div', { class: 'form-actions' }, save, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal(isNew ? 'ولي أمر جديد' : 'تعديل ولي الأمر', form);
    name.focus();
  }

  await load();
}
