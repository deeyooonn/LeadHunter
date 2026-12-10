import test from 'node:test';
import assert from 'node:assert/strict';
import { getSupabaseConfig } from '../lib/supabase.ts';

test('missing database credentials are reported when a client is requested, not during module import', () => {
  assert.throws(() => getSupabaseConfig({}), /Supabase server configuration is missing/);
});

test('Supabase config keeps the service key separate from the public browser key', () => {
  assert.deepEqual(getSupabaseConfig({
    NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-key',
    SUPABASE_SERVICE_ROLE_KEY: 'server-key',
  }), {
    url: 'https://project.supabase.co',
    anonKey: 'public-key',
    serviceKey: 'server-key',
  });
});
