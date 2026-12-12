// الاتصال بـSupabase + تحميل المستخدم وصلاحياته + ترجمة الأخطاء لعربي مفهوم.
const cfg = window.ATHAR_CONFIG;
export const sb = window.supabase.createClient(cfg.SUPA_URL, cfg.SUPA_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

/** يرجّع كل الصفوف بالصفحات (Supabase بيقطع عند 1000 صف). */
export async function fetchAll(makeQuery, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return out;
}

/** المستخدم الحالي + دوره + صفحات المشرف. null لو مش مسجّل دخول. */
export async function loadMe() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const uid = session.user.id;
  const { data: prof, error } = await sb.from('profiles')
    .select('id,role,first_name,last_name,email,status').eq('id', uid).maybeSingle();
  if (error) throw error;
  if (!prof) return { id: uid, email: session.user.email, role: null, noProfile: true, pages: [] };
  let pages = [];
  if (prof.role === 'supervisor') {
    const { data, error: e2 } = await sb.from('supervisor_pages').select('page').eq('profile_id', uid);
    if (e2) throw e2;
    pages = (data || []).map(r => r.page);
  }
  return { ...prof, pages };
}

/** صلاحية صفحة: المدير كله، والمشرف بالصفحات الممنوحة له بس. (الحماية الحقيقية في RLS، ده للعرض). */
export function can(me, page) {
  if (!me || me.status && me.status !== 'active') return false;
  if (me.role === 'admin') return true;
  return me.role === 'supervisor' && me.pages.includes(page);
}

export function friendlyError(e) {
  const msg = String(e?.message || e || '');
  const code = e?.code;
  if (/Email not confirmed/i.test(msg) || code === 'email_not_confirmed') return 'لازم تأكد إيميلك الأول';
  if (/Invalid login credentials/i.test(msg)) return 'الإيميل أو كلمة المرور غلط';
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'مفيش اتصال بالإنترنت، جرّب تاني';
  if (/JWT expired|refresh_token/i.test(msg)) return 'الجلسة انتهت، سجّل دخول تاني';
  if (code === '42501' || /row-level security|permission denied/i.test(msg)) return 'مش مسموح ليك بالعملية دي';
  if (code === '23502') return /duration/.test(msg) ? 'مدة الحصة مطلوبة' : 'فيه خانة مطلوبة ناقصة';
  if (code === '23514') return /duration/.test(msg) ? 'مدة الحصة لازم تكون من 1 لـ240 دقيقة' : 'فيه قيمة مش صالحة';
  if (code === '23505') return 'السجل ده موجود بالفعل';
  if (code === 'P0001' && /[؀-ۿ]/.test(msg)) return msg;   // رسائل الداتابيز العربي
  console.error('unexpected error', e);
  return 'حصلت مشكلة غير متوقعة';
}
