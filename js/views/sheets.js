import { sb, fetchAll, friendlyError, can } from '../api.js';
import { h, cairoMonth } from '../util.js';
import { toast, field, badge, withBusy } from '../ui.js';

const SEV = { error: ['خطأ', 'warn'], warn: ['تنبيه', 'gold'], info: ['معلومة', 'muted'] };
const CODES = {
  student_missing_in_platform: 'طالب في الشيت مش في المنصة', student_missing_in_sheet: 'طالب في المنصة مش في الشيت', duration_mismatch: 'مدة الخطة مختلفة',
  rate_mismatch: 'أجر الساعة مختلف', attendance_mismatch: 'نوع الحصة مختلف', sheet_has_session_platform_missing: 'الشيت فيه حصة والمنصة لا',
  platform_session_sheet_empty: 'المنصة فيها حصة والشيت فاضي', bad_cell: 'خانة غير مفهومة', duplicate_name: 'اسم متكرر',
  adjustments_mismatch: 'هدايا/خصومات مختلفة', package_total_vs_sheet: 'إجمالي الباقة مختلف', sheet_duration_missing: 'مدة الخطة ناقصة في الشيت',
};
const QSTATE = { pending: 'معلّق', written: 'اتكتب', conflict: 'تعارض', skipped: 'اتخطى' };
const QREVIEW = { proposed: 'مقترح', approved: 'موافق عليه', rejected: 'مرفوض' };
const opt = (value, label, selected) => h('option', { value, selected }, label);

/** بيانات المنصة لمعلم وشهر، بالشكل اللي أداة athar_sheet.py بتقراه. قراءة فقط. */
export async function buildExport(teacher, month) {
  const from = `${month}-01`, [y, m] = month.split('-').map(Number);
  const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const [students, sessions, rates, pay, stmt] = await Promise.all([
    fetchAll(() => sb.from('students').select('id,full_name,status,is_trial,duration_min').eq('teacher_id', teacher.id).order('full_name').order('id')),
    fetchAll(() => sb.from('sessions').select('id,student_id,session_date,is_trial').eq('teacher_id', teacher.id).gte('session_date', from).lte('session_date', to).order('id')),
    fetchAll(() => sb.from('teacher_rates').select('month,hourly_rate').eq('teacher_id', teacher.id).order('month')),
    sb.from('teacher_month_pay').select('gifts,deductions').eq('teacher_id', teacher.id).eq('month', month).maybeSingle(),
    fetchAll(() => sb.from('student_statement').select('student_id,total_sessions,active').eq('teacher_id', teacher.id).order('package_id')),
  ]);
  const reports = [];
  const ids = sessions.map(s => s.id);
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await sb.from('session_reports').select('session_id,attendance,shared_at').in('session_id', ids.slice(i, i + 150));
    if (error) throw error; reports.push(...(data || []));
  }
  const rate = rates.filter(r => r.month <= month).sort((a, b) => b.month.localeCompare(a.month))[0];
  const name = id => students.find(s => s.id === id)?.full_name;
  return {
    version: 1, exported_at: new Date().toISOString(), month, teacher: { id: teacher.id, full_name: teacher.full_name },
    students: students.map(s => ({ name: s.full_name, status: s.status, is_trial: !!s.is_trial, duration_min: s.duration_min, hourly_rate: rate ? rate.hourly_rate : null })),
    sessions: sessions.filter(s => name(s.student_id)).map(s => {
      const r = reports.find(x => x.session_id === s.id);
      return { student: name(s.student_id), date: s.session_date, attendance: r?.attendance || null, shared: !!r?.shared_at, is_trial: !!s.is_trial };
    }),
    packages: stmt.filter(p => name(p.student_id)).map(p => ({ student: name(p.student_id), total_sessions: p.total_sessions, active: !!p.active })),
    adjustments: pay.data ? { gifts: Number(pay.data.gifts), deductions: Number(pay.data.deductions) } : { gifts: 0, deductions: 0 },
  };
}

// مزامنة الشيتات. المرحلة 1: مقارنة قراءة فقط. المرحلة 2: اقتراح كتابة → مراجعة → تنفيذ بره المنصة (خلية فاضية فقط).
export async function renderSheets(el, { me }) {
  const canWrite = can(me, 'sheet') || can(me, 'academy-data');
  let teachers = [], queue = [], tab = 'diff';
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const box = h('div', { id: 'sheets-box' });
  el.replaceChildren(h('h1', null, 'الشيتات'), tabs, box);

  async function loadBase() {
    try {
      teachers = await fetchAll(() => sb.from('teachers').select('id,full_name').order('full_name').order('id'));
      queue = await fetchAll(() => sb.from('sheet_write_queue').select('*').order('created_at', { ascending: false }).order('id'));
    } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, friendlyError(e))); return false; }
    return true;
  }
  const tname = id => teachers.find(t => t.id === id)?.full_name || '—';
  function drawTabs() {
    tabs.replaceChildren(...[['diff', 'مقارنة (قراءة فقط)'], ['export', 'تصدير للمقارنة'], ['queue', `طابور الكتابة (${queue.filter(q => q.review_state === 'proposed').length})`]]
      .map(([k, l]) => h('button', { type: 'button', class: 'tab' + (tab === k ? ' active' : ''), id: `tab-${k}`, role: 'tab', 'aria-selected': tab === k, onclick: () => { tab = k; show(); } }, l)));
  }
  function show() { drawTabs(); ({ diff: drawDiff, export: drawExport, queue: drawQueue })[tab](); }

  // ------------------------------------------------------------- المقارنة ---
  function drawDiff() {
    const out = h('div', { id: 'diff-out' });
    const file = h('input', { type: 'file', id: 'diff-file', accept: 'application/json,.json' });
    file.addEventListener('change', async () => {
      out.replaceChildren();
      try {
        const d = JSON.parse(await file.files[0].text());
        if (d.kind !== 'athar-sheet-diff' || !Array.isArray(d.items)) throw new Error('الملف مش تقرير فروق من athar_sheet.py');
        renderDiff(out, d);
      } catch (e) { out.replaceChildren(h('p', { class: 'form-error', id: 'diff-error' }, 'ملف غير صالح: ' + e.message)); }
    });
    box.replaceChildren(
      h('div', { class: 'card' }, h('p', null, 'ارفع تقرير الفروق اللي طلّعته أداة ', h('code', { dir: 'ltr' }, 'athar_sheet.py diff'), '. المنصة بتعرضه بس، ومفيش أي كتابة على الشيت ولا على بياناتك. عند الاختلاف الشيت هو المصدر.'),
        field('ملف الفروق (JSON)', file)), out);
  }
  function renderDiff(out, d) {
    const s = d.summary || {};
    out.replaceChildren(
      h('div', { class: 'card', id: 'diff-summary' }, h('strong', null, `${d.teacher || ''} · ${d.month}`),
        h('div', { class: 'stats-row' }, ...['error', 'warn', 'info'].map(k => h('div', null, SEV[k][0] + ' ', h('strong', { 'data-sev': k }, s[k] ?? 0)))),
        h('div', { class: 'muted small' }, `طلاب الشيت ${d.sheet_students} · طلاب المنصة ${d.platform_students} · قراءة فقط`)),
      d.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'cards', id: 'diff-table' },
        h('thead', null, h('tr', null, ['الخطورة', 'الطالب', 'المشكلة', 'الشيت', 'المنصة'].map(t => h('th', null, t)))),
        h('tbody', null, d.items.map(i => h('tr', { 'data-code': i.code },
          h('td', { 'data-label': 'الخطورة' }, badge(...(SEV[i.severity] || [i.severity, '']))), h('td', { 'data-label': 'الطالب', dir: 'auto' }, i.student),
          h('td', { 'data-label': 'المشكلة' }, CODES[i.code] || i.code, h('div', { class: 'muted small' }, i.detail)),
          h('td', { 'data-label': 'الشيت', dir: 'auto' }, i.sheet == null ? '—' : typeof i.sheet === 'object' ? JSON.stringify(i.sheet) : String(i.sheet)),
          h('td', { 'data-label': 'المنصة', dir: 'auto' }, i.platform == null ? '—' : typeof i.platform === 'object' ? JSON.stringify(i.platform) : String(i.platform))))))) : h('p', { class: 'form-ok' }, 'مفيش فروق. الشيت والمنصة متطابقين.'));
  }

  // --------------------------------------------------------------- التصدير ---
  function drawExport() {
    const t = h('select', { id: 'ex-teacher' }, ...teachers.map(x => opt(x.id, x.full_name, false)));
    const month = h('input', { type: 'month', id: 'ex-month', value: cairoMonth(), dir: 'ltr' });
    const err = h('div', { class: 'form-error', id: 'ex-error' });
    const go = h('button', { type: 'button', class: 'btn primary', id: 'ex-go' }, 'تنزيل ملف المنصة');
    go.addEventListener('click', () => withBusy(go, async () => {
      err.replaceChildren();
      const teacher = teachers.find(x => x.id === t.value);
      if (!teacher || !/^\d{4}-\d{2}$/.test(month.value)) { err.replaceChildren('اختار المعلم والشهر'); return; }
      try {
        const data = await buildExport(teacher, month.value);
        const a = h('a', { download: `athar-platform-${month.value}-${teacher.full_name.replace(/[^\p{L}\p{N}]+/gu, '_')}.json`, href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })) });
        document.body.append(a); a.click(); a.remove(); toast('اتنزل الملف (قراءة فقط)', 'ok');
      } catch (e) { err.replaceChildren(friendlyError(e)); }
    }));
    box.replaceChildren(h('div', { class: 'card' },
      h('p', null, 'نزّل بيانات المنصة لمعلم وشهر، وشغّل الأداة على جهازك مع ملف شيت المعلم:'),
      h('pre', { dir: 'ltr', class: 'code' }, 'python3 athar_sheet.py diff --sheet teacher.xlsx --month 2026-12 --platform athar-platform-….json --out diff.json'),
      h('div', { class: 'grid2' }, field('المعلم', t), field('الشهر', month)), err, h('div', { class: 'form-actions' }, go)));
  }

  // ---------------------------------------------------------------- الطابور ---
  function drawQueue() {
    const cell = h('input', { type: 'text', id: 'q-cell', dir: 'ltr', placeholder: 'مثال: F8', maxlength: 6 });
    const value = h('input', { type: 'text', id: 'q-value', placeholder: 'دقايق (30) أو «غ»' });
    const tsel = h('select', { id: 'q-teacher' }, ...teachers.map(x => opt(x.id, x.full_name, false)));
    const err = h('div', { class: 'form-error', role: 'alert', id: 'q-errors' });
    const go = h('button', { type: 'submit', class: 'btn primary', id: 'q-go' }, 'اقتراح كتابة');
    const form = h('form', { class: 'form', novalidate: true, onsubmit: async e => {
      e.preventDefault(); err.replaceChildren();
      await withBusy(go, async () => {
        const { error } = await sb.rpc('queue_sheet_write', { p_teacher: tsel.value, p_kind: 'day_mark', p_payload: { cell: cell.value.trim().toUpperCase(), value: value.value.trim(), expect_empty: true } });
        if (error) { err.replaceChildren(friendlyError(error)); return; }
        toast('اتقترحت الكتابة وبتستنى المراجعة', 'ok'); await refresh();
      });
    } }, h('div', { class: 'grid2' }, field('المعلم', tsel), field('الخلية', cell)), field('القيمة', value), err,
      h('div', { class: 'hint' }, 'الكتابة في خلية فاضية بس. لو الخلية مليانة وقت التنفيذ بتتسجل «تعارض» وما بتتكتبش.'), h('div', { class: 'form-actions' }, go));
    box.replaceChildren(
      canWrite ? h('div', { class: 'card' }, h('h3', null, 'اقتراح كتابة خانة يوم'), form) : null,
      queue.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'cards', id: 'queue-table' },
        h('thead', null, h('tr', null, ['المعلم', 'الخلية', 'القيمة', 'المراجعة', 'التنفيذ', ''].map(t => h('th', null, t)))),
        h('tbody', null, queue.map(q => h('tr', { 'data-id': q.id, 'data-review': q.review_state, 'data-state': q.state },
          h('td', { 'data-label': 'المعلم' }, tname(q.teacher_id)), h('td', { 'data-label': 'الخلية', dir: 'ltr' }, q.payload?.cell || '—'),
          h('td', { 'data-label': 'القيمة' }, String(q.payload?.value ?? '—')),
          h('td', { 'data-label': 'المراجعة' }, badge(QREVIEW[q.review_state] || q.review_state, q.review_state === 'approved' ? 'ok' : q.review_state === 'rejected' ? 'muted' : 'gold')),
          h('td', { 'data-label': 'التنفيذ' }, badge(QSTATE[q.state] || q.state, q.state === 'written' ? 'ok' : q.state === 'conflict' ? 'warn' : 'muted'), q.ack_note ? h('div', { class: 'muted small' }, q.ack_note) : null),
          h('td', { class: 'actions' }, !canWrite ? null : q.review_state === 'proposed' ? [
            h('button', { class: 'btn small primary', 'data-act': 'approve', onclick: e => review(e.target, q, 'approve') }, 'موافقة'),
            h('button', { class: 'btn small danger', 'data-act': 'reject', onclick: e => review(e.target, q, 'reject') }, 'رفض')]
            : q.review_state === 'approved' && q.state === 'pending' ? [
              h('button', { class: 'btn small', 'data-act': 'written', onclick: e => ack(e.target, q, 'written') }, 'اتكتبت'),
              h('button', { class: 'btn small danger', 'data-act': 'conflict', onclick: e => ack(e.target, q, 'conflict') }, 'تعارض (الخلية مليانة)')] : null)))))) : h('p', { class: 'muted' }, 'الطابور فاضي.'));
  }
  async function review(btn, q, decision) {
    await withBusy(btn, async () => {
      const { error } = await sb.rpc('review_sheet_write', { p_id: q.id, p_decision: decision, p_note: null });
      if (error) { toast(friendlyError(error), 'error'); return; }
      toast(decision === 'approve' ? 'اتوافق عليها' : 'اترفضت', 'ok'); await refresh();
    });
  }
  async function ack(btn, q, state) {
    await withBusy(btn, async () => {
      const { error } = await sb.rpc('ack_sheet_write', { p_id: q.id, p_state: state, p_note: null });
      if (error) { toast(friendlyError(error), 'error'); return; }
      toast('اتسجلت النتيجة', 'ok'); await refresh();
    });
  }
  async function refresh() { if (await loadBase()) show(); }

  if (await loadBase()) show();
}
