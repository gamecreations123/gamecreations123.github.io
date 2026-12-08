// Sends queued customer notifications through the WhatsApp Cloud API (Meta). Never marks a message as
// sent unless Meta accepted it; failures are stored with the error and retried with backoff (5 attempts).
// Called every minute by pg_cron (x-cron-secret) and right after an admin action (admin JWT).
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
const GRAPH = 'https://graph.facebook.com/v21.0';
const TEMPLATES: Record<string, string> = {
  confirmed: env('WA_TEMPLATE_CONFIRMED') || 'appointment_confirmed',
  rejected: env('WA_TEMPLATE_REJECTED') || 'appointment_rejected',
  rescheduled: env('WA_TEMPLATE_RESCHEDULED') || 'appointment_rescheduled',
  cancelled: env('WA_TEMPLATE_CANCELLED') || 'appointment_cancelled',
};
// Meta error codes that retrying cannot fix (bad number, not on WhatsApp, template problems...) vs. temporary ones
const TEMPORARY = new Set([4, 80007, 130429, 131048, 131056, 131000, 133004, 133016]);

async function authorised(req: Request): Promise<boolean> {
  const secret = env('CRON_SECRET');
  if (secret && req.headers.get('x-cron-secret') === secret) return true;
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
  const { data } = await db.auth.getUser(jwt);
  if (!data?.user) return false;
  const { data: row } = await db.from('admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
  return !!row;
}

// Template body variables, in order. Create the Meta templates with exactly these {{n}} placeholders.
function params(kind: string, p: any): string[] {
  const tz = p.timezone, lang = p.language === 'es' ? 'es' : 'en';
  const d = (iso: string) => new Intl.DateTimeFormat(lang, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
  const h = (iso: string) => new Intl.DateTimeFormat(lang, { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  if (kind === 'rejected') return [p.name, p.salon];                                   // {{1}} name {{2}} salon
  return [p.name, p.salon, p.service, d(p.starts_at), h(p.starts_at)];                 // {{3}} service {{4}} date {{5}} time
}

async function send(n: any): Promise<{ ok: boolean; id?: string; error?: string; permanent?: boolean }> {
  const body = {
    messaging_product: 'whatsapp', to: String(n.to_phone).replace(/^\+/, ''), type: 'template',
    template: { name: TEMPLATES[n.kind], language: { code: n.payload.language === 'es' ? 'es' : 'en' },
      components: [{ type: 'body', parameters: params(n.kind, n.payload).map((text) => ({ type: 'text', text })) }] },
  };
  try {
    const r = await fetch(`${GRAPH}/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.messages?.[0]?.id) return { ok: true, id: j.messages[0].id };
    const code = j.error?.code ?? r.status;
    return { ok: false, error: `(#${code}) ${j.error?.message ?? 'HTTP ' + r.status}`.slice(0, 300), permanent: r.status < 500 && !TEMPORARY.has(code) };
  } catch (e) { return { ok: false, error: `network: ${(e as Error).message}`.slice(0, 300) }; }
}

Deno.serve(async (req) => {
  if (!(await authorised(req))) return new Response('forbidden', { status: 403 });
  if (!env('WHATSAPP_TOKEN') || !env('WHATSAPP_PHONE_NUMBER_ID'))   // not connected yet: leave everything queued, claim nothing
    return Response.json({ configured: false, processed: 0 });
  const { data: rows, error } = await db.rpc('claim_notifications', { p_limit: 20 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  let sent = 0, failed = 0;
  for (const n of rows ?? []) {
    const r = await send(n);
    if (r.ok) { sent++; await db.from('notifications').update({ status: 'sent', provider_message_id: r.id, sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', n.id); }
    else { failed++; await db.from('notifications').update({ status: 'failed', last_error: r.error, attempts: r.permanent ? 5 : n.attempts,
      next_attempt_at: new Date(Date.now() + n.attempts ** 2 * 2 * 60_000).toISOString(), updated_at: new Date().toISOString() }).eq('id', n.id); }
  }
  return Response.json({ configured: true, sent, failed });
});
