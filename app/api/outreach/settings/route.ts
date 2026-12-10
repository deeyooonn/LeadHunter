import { NextRequest, NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { authorizeOutreach } from '@/lib/outreach-auth';

export async function PATCH(request: NextRequest) {
  const denied = authorizeOutreach(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const values: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.paused === 'boolean') values.paused = body.paused;
    if (Number.isInteger(body.dailyCap) && body.dailyCap >= 1 && body.dailyCap <= 500) values.daily_cap = body.dailyCap;
    if (Number.isInteger(body.minDelaySeconds) && body.minDelaySeconds >= 30 && body.minDelaySeconds <= 86400) values.min_delay_seconds = body.minDelaySeconds;
    if (Number.isInteger(body.maxDelaySeconds) && body.maxDelaySeconds >= 30 && body.maxDelaySeconds <= 86400) values.max_delay_seconds = body.maxDelaySeconds;
    if (values.min_delay_seconds && values.max_delay_seconds && Number(values.min_delay_seconds) > Number(values.max_delay_seconds)) {
      return NextResponse.json({ error: 'The maximum delay must be at least the minimum delay.' }, { status: 400 });
    }
    const { data, error } = await supabaseServer.from('outreach_settings').update(values).eq('singleton', true).select('*').single();
    if (error || !data) return NextResponse.json({ error: 'Could not update outreach settings.' }, { status: 503 });
    return NextResponse.json({ settings: data });
  } catch {
    return NextResponse.json({ error: 'Could not update outreach settings.' }, { status: 400 });
  }
}
