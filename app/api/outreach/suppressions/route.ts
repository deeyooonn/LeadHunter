import { NextRequest, NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { authorizeOutreach } from '@/lib/outreach-auth';
import { normalizeEmail } from '@/lib/outreach-core';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const denied = authorizeOutreach(request);
  if (denied) return denied;
  const { data, error } = await supabaseServer.from('outreach_suppressions').select('email,reason,created_at').order('created_at', { ascending: false }).limit(500);
  if (error) return NextResponse.json({ error: 'Suppression list is unavailable. Apply migration 002_outreach.sql.' }, { status: 503 });
  return NextResponse.json({ suppressions: data ?? [] });
}

export async function POST(request: NextRequest) {
  const denied = authorizeOutreach(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const email = normalizeEmail(String(body.email ?? ''));
    if (!email.valid) return NextResponse.json({ error: 'Enter a syntactically valid address to suppress.' }, { status: 400 });
    const { error } = await supabaseServer.from('outreach_suppressions').upsert({ email: email.email, reason: 'manual', source: 'manual' }, { onConflict: 'email' });
    if (error) return NextResponse.json({ error: 'Could not save suppression.' }, { status: 503 });
    await supabaseServer.from('outreach_drafts').update({ status: 'SKIPPED', last_error: 'Address was manually suppressed.', send_after: null, updated_at: new Date().toISOString() })
      .eq('email', email.email).in('status', ['DRAFTED', 'APPROVED', 'QUEUED']);
    return NextResponse.json({ suppressed: true, email: email.email });
  } catch {
    return NextResponse.json({ error: 'Could not update suppression list.' }, { status: 500 });
  }
}
