// نقطة الدخول: الراوتر + الهيكل العام + بوابة الصلاحيات (للعرض؛ الحماية الحقيقية في RLS).
import { sb, loadMe, can, friendlyError } from './api.js';
import { h, fullName } from './util.js';
import { toast } from './ui.js';
import { renderLogin } from './views/login.js';
import { renderHome } from './views/home.js';
import { renderStudents } from './views/students.js';
import { renderTeachers } from './views/teachers.js';
import { renderParents } from './views/parents.js';
import { renderAccounts } from './views/accounts.js';
import { renderSessions } from './views/sessions.js';
import { renderPackages, MONEY_PAGES } from './views/packages.js';
import { renderPayroll } from './views/payroll.js';
import { renderSheets } from './views/sheets.js';
import { renderAssistant } from './views/assistant.js';

const root = document.getElementById('app');
const ROLE_LABEL = { admin: 'مدير', supervisor: 'مشرف', teacher: 'معلم', pending: 'في انتظار التفعيل' };

// كل صفحة: مين يقدر يفتحها. تتضاف هنا كل ما نبني شاشة.
const ROUTES = [
  { path: '#/', label: 'الرئيسية', view: renderHome, access: me => !!me.role },
  { path: '#/students', label: 'الطلاب', view: renderStudents, access: me => can(me, 'students') },
  { path: '#/sessions', label: 'الحصص', view: renderSessions, access: me => me.role === 'teacher' ? me.status === 'active' : (can(me, 'sessions') || can(me, 'daily')) },
  { path: '#/packages', label: 'الباقات', view: renderPackages, access: me => MONEY_PAGES.some(p => can(me, p)) },
  { path: '#/payroll', label: 'أجور المعلمين', view: renderPayroll, access: me => can(me, 'teachers') },
  { path: '#/sheets', label: 'الشيتات', view: renderSheets, access: me => can(me, 'sheet') || can(me, 'academy-data') },
  { path: '#/assistant', label: 'المساعد', view: renderAssistant, access: me => can(me, 'assistant') },
  { path: '#/teachers', label: 'المعلمون', view: renderTeachers, access: me => can(me, 'teachers') },
  { path: '#/parents', label: 'أولياء الأمور', view: renderParents, access: me => can(me, 'parents') },
  { path: '#/accounts', label: 'الحسابات', view: renderAccounts, access: me => me.role === 'admin' && me.status === 'active' },
];

let me = null;

async function boot() {
  try { me = await loadMe(); } catch (e) { toast(friendlyError(e), 'error'); }
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { me = null; render(); } });
  window.addEventListener('hashchange', render);
  render();
}

async function afterLogin() {
  try { me = await loadMe(); } catch (e) { toast(friendlyError(e), 'error'); return; }
  location.hash = '#/';
  render();
}

async function logout() { await sb.auth.signOut(); me = null; location.hash = '#/'; render(); }

function blocked(title, text, { refresh = false } = {}) {
  root.replaceChildren(h('main', { class: 'login-wrap' }, h('div', { class: 'card login-card', id: 'blocked' },
    h('h1', null, title), h('p', { class: 'muted center' }, text),
    refresh ? h('button', { class: 'btn primary block', id: 'refresh-me', onclick: async () => {
      try { me = await loadMe(); } catch (e) { toast(friendlyError(e), 'error'); return; }
      render();
    } }, 'تحديث الحالة') : null,
    h('button', { class: 'btn block', id: 'logout-blocked', onclick: logout }, 'تسجيل الخروج'))));
}

function render() {
  if (!me) return renderLogin(root, afterLogin);
  if (me.noProfile) return blocked('حسابك لسه ما اتفعّلش', 'كلّم الإدارة عشان تضيف حسابك على المنصة.');
  if (me.status && me.status !== 'active') return blocked('الحساب موقوف', 'كلّم الإدارة.');
  if (me.role === 'pending') return blocked('حسابك في انتظار التفعيل', 'الإدارة هتفعّل حسابك وتربطه بدورك (معلم أو مشرف). بعد ما تخبرك، اضغط «تحديث الحالة».', { refresh: true });

  const hash = location.hash || '#/';
  const route = ROUTES.find(r => r.path === hash) || ROUTES[0];
  const allowed = route.access(me);
  const main = h('main', { id: 'main', class: 'content' });

  root.replaceChildren(
    h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, h('img', { src: 'assets/logo-mark-160.png', alt: '', width: 36, height: 36 }), h('span', null, 'أثر')),
      h('div', { class: 'who' },
        h('span', { id: 'who-name' }, fullName(me) || me.email), h('span', { class: 'muted small', id: 'who-role' }, ROLE_LABEL[me.role] || ''),
        h('button', { class: 'btn small', id: 'logout', onclick: logout }, 'خروج'))),
    h('nav', { class: 'nav', 'aria-label': 'التنقل' },
      ROUTES.filter(r => r.access(me)).map(r => h('a', { href: r.path, class: r.path === route.path ? 'active' : '', 'aria-current': r.path === route.path ? 'page' : null }, r.label))),
    main);

  if (!allowed) { main.replaceChildren(h('div', { class: 'card' }, h('h1', null, 'مش مسموح'), h('p', { class: 'muted' }, 'الصفحة دي مش ضمن صلاحياتك.'))); return; }
  route.view(main, { me }).catch(e => { console.error(e); main.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); });
}

boot();
