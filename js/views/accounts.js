import { sb, fetchAll, friendlyError } from '../api.js';
import { h, fullName } from '../util.js';
import { toast, openModal, field, badge, withBusy } from '../ui.js';

export const PAGES = {
  students: 'الطلاب', teachers: 'المعلمون', parents: 'أولياء الأمور', sessions: 'الحصص', daily: 'التقرير اليومي',
  packages: 'الباقات', finance: 'المالية', finance2: 'حسابات الطلاب', sheet: 'مزامنة الشيتات',
  'academy-data': 'بيانات الأكاديمية', notifications: 'الإشعارات', assistant: 'المساعد (قراءة فقط)',
};
const ROLES = { admin: ['مدير', 'ok'], teacher: ['معلم', ''], supervisor: ['مشرف', 'gold'], pending: ['في انتظار التفعيل', 'warn'] };
const ORDER = { pending: 0, teacher: 1, supervisor: 2, admin: 3 };
const opt = (value, label, selected) => h('option', { value, selected }, label);

// شاشة الحسابات (للمدير فقط). الصلاحيات الحقيقية في الداتابيز: الدوال دي بترفض أي حد غير المدير.
export async function renderAccounts(el, { me }) {
  let accounts = [], teachers = [], pages = [];
  const box = h('div', { id: 'accounts-list' });
  el.replaceChildren(h('h1', null, 'الحسابات'), box);

  async function load() {
    box.replaceChildren(h('p', { class: 'muted' }, 'جاري التحميل…'));
    try {
      [accounts, teachers, pages] = await Promise.all([
        fetchAll(() => sb.from('profiles').select('id,role,first_name,last_name,email,phone,status,created_at').order('created_at').order('id')),
        fetchAll(() => sb.from('teachers').select('id,full_name,profile_id,teaching_scope').order('full_name').order('id')),
        fetchAll(() => sb.from('supervisor_pages').select('profile_id,page').order('profile_id').order('page')),
      ]);
    } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return; }
    draw();
  }
  const teacherOf = a => teachers.find(t => t.profile_id === a.id);
  const pagesOf = a => pages.filter(p => p.profile_id === a.id).map(p => p.page);

  // استدعاء دالة من الداتابيز ورسالة نجاح/فشل
  async function call(btn, fn, args, okMsg, modal) {
    await withBusy(btn, async () => {
      const { error } = await sb.rpc(fn, args);
      if (error) { toast(friendlyError(error), 'error'); return; }
      toast(okMsg, 'ok'); if (modal) modal.close(); await load();
    });
  }

  function draw() {
    const sorted = accounts.slice().sort((a, b) => (ORDER[a.role] - ORDER[b.role]) || String(a.created_at).localeCompare(String(b.created_at)));
    const pending = accounts.filter(a => a.role === 'pending').length;
    box.replaceChildren(
      h('p', { class: 'muted', id: 'accounts-hint' }, pending ? `${pending} حساب في انتظار التفعيل` : 'مفيش حسابات في الانتظار.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'cards', id: 'accounts-table' },
        h('thead', null, h('tr', null, ['الحساب', 'الدور', 'التفاصيل', ''].map(t => h('th', null, t)))),
        h('tbody', null, sorted.map(a => {
          const t = teacherOf(a), self = a.id === me.id, isAdmin = a.role === 'admin';
          const [rl, rk] = ROLES[a.role] || [a.role, 'muted'];
          const detail = a.role === 'teacher' ? (t ? `صف المعلم: ${t.full_name}` : '')
            : a.role === 'supervisor' ? (pagesOf(a).map(p => PAGES[p] || p).join('، ') || 'بدون صفحات') : '';
          return h('tr', { 'data-id': a.id, 'data-role': a.role },
            h('td', { 'data-label': 'الحساب' }, h('strong', { dir: 'auto' }, fullName(a) || '—'), h('div', { class: 'muted small', dir: 'ltr' }, a.email || ''),
              a.phone ? h('div', { class: 'muted small', dir: 'ltr' }, a.phone) : null),
            h('td', { 'data-label': 'الدور' }, badge(rl, rk), a.status !== 'active' ? badge(a.status === 'disabled' ? 'موقوف' : 'مؤرشف', 'muted') : null),
            h('td', { 'data-label': 'التفاصيل' }, detail || '—'),
            h('td', { class: 'actions' }, (isAdmin || self) ? h('span', { class: 'muted small' }, self ? 'حسابك' : '') : [
              a.role !== 'teacher' ? h('button', { class: 'btn small', 'data-act': 'link-teacher', onclick: () => openLinkTeacher(a) }, 'ربط كمعلم') : null,
              a.role === 'teacher' && t ? h('button', { class: 'btn small', 'data-act': 'unlink', onclick: e => confirmUnlink(e.target, a, t) }, 'فصل عن المعلم') : null,
              a.role !== 'teacher' ? h('button', { class: 'btn small', 'data-act': 'supervisor', onclick: () => openSupervisor(a) }, a.role === 'supervisor' ? 'الصفحات' : 'تعيين كمشرف') : null,
              a.role === 'supervisor' ? h('button', { class: 'btn small', 'data-act': 'to-pending', onclick: e => call(e.target, 'admin_set_account', { p_profile: a.id, p_role: 'pending' }, 'رجع الحساب معلّق') }, 'رجوع لمعلّق') : null,
              a.status === 'active'
                ? h('button', { class: 'btn small danger', 'data-act': 'disable', onclick: e => call(e.target, 'admin_set_account', { p_profile: a.id, p_status: 'disabled' }, 'اتوقف الحساب') }, 'إيقاف')
                : h('button', { class: 'btn small', 'data-act': 'enable', onclick: e => call(e.target, 'admin_set_account', { p_profile: a.id, p_status: 'active' }, 'اتفعّل الحساب') }, 'تفعيل')])); })))));
  }

  function confirmUnlink(btn, a, t) {
    const go = h('button', { type: 'button', class: 'btn danger', id: 'unlink-confirm' }, 'فصل الحساب');
    go.addEventListener('click', () => call(go, 'admin_unlink_teacher', { p_teacher: t.id }, 'اتفصل الحساب (الطلاب والبيانات فضلوا على صف المعلم)', modal));
    const modal = openModal('فصل الحساب عن المعلم', h('div', { class: 'form' },
      h('p', null, `الحساب ده هيرجع «معلّق» وما بقاش يشوف أي بيانات. صف «${t.full_name}» وطلابه وحساباته بتفضل زي ما هي، وتقدر تربطه بحساب تاني.`),
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء'))));
  }

  function openLinkTeacher(a) {
    const free = teachers.filter(t => !t.profile_id);
    const pick = h('select', { id: 'lt-pick' }, opt('', 'معلم جديد (صف جديد)', true), ...free.map(t => opt(t.id, t.full_name, false)));
    const name = h('input', { type: 'text', id: 'lt-name', value: fullName(a), autocomplete: 'off' });
    const scope = h('select', { id: 'lt-scope' }, opt('both', 'بنين وبنات', true), opt('boys', 'بنين', false), opt('girls', 'بنات', false));
    const newBox = h('div', { id: 'lt-new' }, h('div', { class: 'grid2' }, field('اسم المعلم', name), field('النطاق', scope)));
    pick.addEventListener('change', () => { newBox.hidden = !!pick.value; });
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'lt-go' }, 'ربط');
    const form = h('form', { class: 'form', onsubmit: e => {
      e.preventDefault();
      call(go, 'admin_link_teacher', { p_profile: a.id, p_teacher: pick.value || null, p_full_name: pick.value ? null : name.value, p_scope: scope.value }, 'اتربط الحساب بالمعلم', modal);
    } },
      h('p', null, `ربط حساب ${fullName(a) || a.email} بصف معلم:`),
      field('الصف', pick, { hint: free.length ? 'اختار صف معلم موجود (بطلابه) أو اعمل جديد.' : 'مفيش صفوف معلمين فاضية؛ هيتعمل صف جديد.' }),
      newBox,
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal('ربط كمعلم', form);
  }

  function openSupervisor(a) {
    const cur = new Set(pagesOf(a));
    const boxes = Object.entries(PAGES).map(([k, l]) => ({ k, cb: h('input', { type: 'checkbox', id: `sp-${k}`, 'data-page': k, checked: cur.has(k) }), l }));
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'sp-go' }, 'حفظ');
    const form = h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault();
      await withBusy(go, async () => {
        if (a.role !== 'supervisor') {
          const r = await sb.rpc('admin_set_account', { p_profile: a.id, p_role: 'supervisor' });
          if (r.error) { toast(friendlyError(r.error), 'error'); return; }
        }
        const { error } = await sb.rpc('admin_set_supervisor_pages', { p_user: a.id, p_pages: boxes.filter(b => b.cb.checked).map(b => b.k) });
        if (error) { toast(friendlyError(error), 'error'); await load(); return; }
        toast('اتحفظت صلاحيات المشرف', 'ok'); modal.close(); await load();
      });
    } },
      h('p', null, `الصفحات اللي يقدر ${fullName(a) || a.email} يفتحها:`),
      h('div', { class: 'checks' }, boxes.map(b => h('label', { class: 'check', for: b.cb.id }, b.cb, b.l))),
      h('div', { class: 'hint' }, 'المشرف من غير صفحات بيشوف الطلاب والحصص قراءة فقط. الفلوس والأجور بتحتاج صفحاتها.'),
      h('div', { class: 'form-actions' }, go, h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'إلغاء')));
    const modal = openModal(a.role === 'supervisor' ? 'صلاحيات المشرف' : 'تعيين كمشرف', form);
  }

  await load();
}
