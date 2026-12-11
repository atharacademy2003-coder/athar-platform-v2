import { h } from './util.js';

/** رسالة قصيرة أسفل الشاشة. */
export function toast(message, kind = 'info') {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3500);
}

/** نافذة منبثقة. بترجّع {dialog, close}. */
export function openModal(title, body, { wide = false } = {}) {
  const dialog = h('dialog', { class: wide ? 'modal wide' : 'modal', 'aria-label': title });
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.append(
    h('div', { class: 'modal-head' }, h('h2', null, title),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'إغلاق', onclick: close }, '×')),
    h('div', { class: 'modal-body' }, body),
  );
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

/** حقل فورم: label + عنصر إدخال + ملاحظة اختيارية. */
export function field(label, input, { hint, required } = {}) {
  const id = input.id || (input.id = 'f' + Math.random().toString(36).slice(2, 8));
  return h('div', { class: 'field' },
    h('label', { for: id }, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    input,
    hint ? h('div', { class: 'hint' }, hint) : null);
}

export function badge(text, kind = '') { return h('span', { class: `badge ${kind}` }, text); }

/** زر بيتقفل أثناء التنفيذ. */
export async function withBusy(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } finally { btn.disabled = false; }
}
