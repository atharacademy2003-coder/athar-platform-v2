import { sb, friendlyError } from '../api.js';
import { h } from '../util.js';
import { field, withBusy } from '../ui.js';

// دخول + تسجيل حساب جديد. الحساب الجديد بيتعمل «معلّق» تلقائيًا من الداتابيز (trigger)،
// ومفيش أي دور بيتبعت من هنا: المدير بس هو اللي بيربط الحساب بمعلم أو مشرف من شاشة «الحسابات».
export function renderLogin(root, onDone, mode = 'login') {
  const signup = mode === 'signup';
  const first = h('input', { type: 'text', id: 'su-first', autocomplete: 'given-name', required: true, maxlength: 60 });
  const last = h('input', { type: 'text', id: 'su-last', autocomplete: 'family-name', required: true, maxlength: 60 });
  const phone = h('input', { type: 'tel', id: 'su-phone', autocomplete: 'tel', dir: 'ltr', maxlength: 30 });
  const email = h('input', { type: 'email', id: 'login-email', autocomplete: 'username', required: true, dir: 'ltr', inputmode: 'email' });
  const pass = h('input', { type: 'password', id: 'login-pass', autocomplete: signup ? 'new-password' : 'current-password', required: true, dir: 'ltr', minlength: signup ? 8 : null });
  const msg = h('div', { class: 'form-error', role: 'alert', id: 'login-error' });
  const info = h('div', { class: 'form-ok', role: 'status', id: 'login-info' });
  const btn = h('button', { type: 'submit', class: 'btn primary block', id: 'login-submit' }, signup ? 'إنشاء حساب' : 'دخول');
  const switchBtn = h('button', { type: 'button', class: 'link-btn', id: 'login-switch',
    onclick: () => renderLogin(root, onDone, signup ? 'login' : 'signup') }, signup ? 'عندي حساب بالفعل' : 'مستخدم جديد؟ إنشاء حساب');

  const form = h('form', {
    class: 'card login-card', novalidate: true,
    onsubmit: async e => {
      e.preventDefault(); msg.textContent = ''; info.textContent = '';
      const em = email.value.trim();
      if (!em || !pass.value) { msg.textContent = 'اكتب الإيميل وكلمة المرور'; return; }
      if (signup) {
        if (!first.value.trim() || !last.value.trim()) { msg.textContent = 'اكتب الاسم الأول والأخير'; return; }
        if (pass.value.length < 8) { msg.textContent = 'كلمة المرور لازم تكون 8 حروف على الأقل'; return; }
      }
      await withBusy(btn, async () => {
        if (!signup) {
          const { error } = await sb.auth.signInWithPassword({ email: em, password: pass.value });
          if (error) { msg.textContent = friendlyError(error); return; }
          await onDone(); return;
        }
        const { data, error } = await sb.auth.signUp({
          email: em, password: pass.value,
          options: { data: { first_name: first.value.trim(), last_name: last.value.trim(), phone: phone.value.trim() } },
        });
        if (error) { msg.textContent = friendlyError(error); return; }
        if (data?.session) { await onDone(); return; }       // التأكيد بالإيميل مش مفعّل: دخل على طول
        info.textContent = 'اتبعتلك رسالة على الإيميل. اضغط على اللينك اللي فيها وبعدين سجّل دخول.';
      });
    },
  },
    h('img', { src: 'assets/logo-mark-160.png', alt: '', class: 'login-logo', width: 80, height: 80 }),
    h('h1', null, 'أثر'),
    h('p', { class: 'muted center' }, signup ? 'حساب جديد: الإدارة هتفعّله وتحدد صلاحياتك' : 'منصة إدارة أكاديمية القرآن'),
    signup ? h('div', { class: 'grid2' }, field('الاسم الأول', first, { required: true }), field('الاسم الأخير', last, { required: true })) : null,
    signup ? field('الهاتف (اختياري)', phone) : null,
    field('الإيميل', email, { required: true }),
    field('كلمة المرور', pass, { required: true, hint: signup ? '8 حروف على الأقل' : null }),
    msg, info, btn, h('div', { class: 'center' }, switchBtn));
  root.replaceChildren(h('main', { class: 'login-wrap' }, form));
  (signup ? first : email).focus();
}
