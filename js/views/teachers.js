import { sb, fetchAll, friendlyError, can } from '../api.js';
import { h, fullName } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';

const SCOPES = { both: 'بنين وبنات', boys: 'بنين', girls: 'بنات' };
// تطبيع عربي للبحث: يشيل التشكيل ويوحّد الألف والتاء المربوطة والياء.
const norm = s => String(s || '').toLowerCase()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/\s+/g, ' ').trim();
const opt = (value, label, selected) => h('option', { value, selected }, label);

// المعلمون: الصف بيتعمل قبل ما المعلم يسجّل حساب. ربط الحساب بالصف بيتم من شاشة «الحسابات» (للمدير).
export async function renderTeachers(el, { me }) {
  const canWrite = can(me, 'teachers');
  const state = { q: '' };
  let teachers = [], accounts = [];
  const box = h('div', { id: 'teachers-list' });
  el.replaceChildren(h('h1', null, 'المعلمون'), box);

  async function load() {
    box.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    try {
      [teachers, accounts] = await Promise.all([
        fetchAll(() => sb.from('teachers').select('*').order('full_name').order('id')),
        fetchAll(() => sb.from('profiles').select('id,first_name,last_name,email').order('id')),
      ]);
    } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }
  const account = t => accounts.find(a => a.id === t.profile_id);

  function draw() {
    const q = norm(state.q);
    const rows = teachers.filter(t => !q || norm(`${t.full_name || ''} ${account(t)?.email || ''}`).includes(q));
    box.replaceChildren(
      h('div', { class: 'toolbar simple' },
        h('input', { type: 'search', id: 'teacher-search', placeholder: 'بحث باسم المعلم', value: state.q, 'aria-label': 'بحث',
          oninput: e => { state.q = e.target.value; draw(); } }),
        h('div', { class: 'muted small', id: 'teachers-count' }, `${rows.length} معلم`),
        canWrite ? h('button', { class: 'btn primary', id: 'new-teacher', onclick: () => openForm(null) }, '+ معلم جديد') : null),
      rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'cards', id: 'teachers-table' },
        h('thead', null, h('tr', null, ['المعلم', 'النطاق', 'الحساب', ''].map(t => h('th', null, t)))),
        h('tbody', null, rows.map(t => h('tr', { 'data-id': t.id },
          h('td', { 'data-label': 'المعلم' }, h('strong', { dir: 'auto' }, t.full_name || '—'),
            t.status !== 'active' ? badge('موقوف', 'muted') : null),
          h('td', { 'data-label': 'النطاق' }, SCOPES[t.teaching_scope] || ''),
          h('td', { 'data-label': 'الحساب' }, t.profile_id
            ? h('span', { dir: 'ltr' }, account(t)?.email || 'مربوط')
            : badge('لسه ما سجّلش', 'warn')),
          h('td', { class: 'actions' }, canWrite ? h('button', { class: 'btn small', 'data-act': 'edit', onclick: () => openForm(t) }, 'تعديل') : null))))))
        : h('p', { class: 'muted' }, teachers.length ? 'مفيش معلمين مطابقين.' : 'مفيش معلمين لسه.'));
  }

  function openForm(t) {
    const isNew = !t;
    const v = t || { teaching_scope: 'both', status: 'active' };
    const name = h('input', { type: 'text', id: 'tf-name', value: v.full_name || '', required: true, autocomplete: 'off' });
    const phone = h('input', { type: 'tel', id: 'tf-phone', value: v.phone || '', dir: 'ltr' });
    const scope = h('select', { id: 'tf-scope' }, ...Object.entries(SCOPES).map(([k, l]) => opt(k, l, v.teaching_scope === k)));
    const status = h('select', { id: 'tf-status' }, opt('active', 'فعّال', v.status === 'active'), opt('disabled', 'موقوف', v.status === 'disabled'));
    const zoom = h('input', { type: 'url', id: 'tf-zoom', value: v.zoom_link || '', dir: 'ltr' });
    const meet = h('input', { type: 'url', id: 'tf-meet', value: v.meet_link || '', dir: 'ltr' });
    const errBox = h('div', { class: 'form-error', role: 'alert', id: 'tf-errors' });
    const save = h('button', { type: 'submit', class: 'btn primary', id: 'tf-save' }, isNew ? 'إضافة المعلم' : 'حفظ التعديلات');
    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); errBox.replaceChildren();
      if (!name.value.trim()) { errBox.replaceChildren('اسم المعلم مطلوب'); return; }
      const payload = { full_name: name.value.trim(), phone: phone.value.trim() || null, teaching_scope: scope.value, status: status.value,
        zoom_link: zoom.value.trim() || null, meet_link: meet.value.trim() || null };
      await withBusy(save, async () => {
        const { error } = isNew ? await sb.from('teachers').insert(payload) : await sb.from('teachers').update(payload).eq('id', t.id);
        if (error) { errBox.replaceChildren(friendlyError(error)); return; }
        toast(isNew ? 'اتضاف المعلم' : 'اتحفظت التعديلات', 'ok'); modal.close(); await load();
      });
    } },
      field('اسم المعلم', name, { required: true }),
      h('div', { class: 'grid2' }, field('الهاتف', phone), field('النطاق', scope)),
      h('div', { class: 'grid2' }, field('الحالة', status), h('div')),
      field('رابط زوم', zoom), field('رابط ميت', meet),
      isNew ? h('div', { class: 'hint' }, 'تقدر تضيف المعلم وطلابه قبل ما يسجّل حساب. لما يسجّل، المدير بيربط حسابه بالصف ده من «الحسابات».') : null,
      errBox, h('div', { class: 'form-actions' }, save, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal(isNew ? 'معلم جديد' : 'تعديل المعلم', form);
    name.focus();
  }

  await load();
}
