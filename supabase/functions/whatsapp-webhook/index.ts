// Receives delivery receipts from Meta (sent / delivered / read / failed) and records them.
// Deploy with --no-verify-jwt (Meta cannot send a Supabase JWT); requests are authenticated by Meta's HMAC signature.
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
const RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3 };

async function validSignature(raw: string, header: string | null): Promise<boolean> {
  const secret = env('WHATSAPP_APP_SECRET'); if (!secret || !header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  const given = header.slice(7); if (given.length !== hex.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);   // constant-time compare
  return diff === 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {   // one-time webhook verification handshake
    return url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === env('WHATSAPP_VERIFY_TOKEN')
      ? new Response(url.searchParams.get('hub.challenge')) : new Response('forbidden', { status: 403 });
  }
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get('x-hub-signature-256')))) return new Response('forbidden', { status: 403 });
  const body = JSON.parse(raw);
  for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) for (const s of ch.value?.statuses ?? []) {
    const { data: n } = await db.from('notifications').select('id,status').eq('provider_message_id', s.id).maybeSingle();
    if (!n) continue;
    if (s.status === 'failed') {
      await db.from('notifications').update({ status: 'failed', attempts: 5, last_error: `(#${s.errors?.[0]?.code}) ${s.errors?.[0]?.title ?? 'delivery failed'}`.slice(0, 300), updated_at: new Date().toISOString() }).eq('id', n.id);
    } else if ((RANK[s.status] ?? -1) > (RANK[n.status] ?? -1)) {   // never move backwards (read -> delivered)
      await db.from('notifications').update({ status: s.status, updated_at: new Date().toISOString() }).eq('id', n.id);
    }
  }
  return new Response('ok');
});
