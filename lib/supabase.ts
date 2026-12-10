import { createClient, type SupabaseClient as SupabaseClientType } from '@supabase/supabase-js';

type SupabaseEnvironment = Record<string, string | undefined>;
// The project applies SQL migrations directly; generated DB types are not maintained here.
// Keep this boundary dynamic until a generated Database type is checked in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = SupabaseClientType<any, 'public', any>;

export function getSupabaseConfig(env: SupabaseEnvironment = process.env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !anonKey) throw new Error('Supabase server configuration is missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY.');
  return { url, anonKey, serviceKey: serviceKey || null };
}

let serverClient: SupabaseClient | null = null;
let browserClient: SupabaseClient | null = null;

function createServerClient() {
  const { url, anonKey, serviceKey } = getSupabaseConfig();
  return createClient(url, serviceKey ?? anonKey) as unknown as SupabaseClient;
}

function createBrowserClient() {
  const { url, anonKey } = getSupabaseConfig();
  return createClient(url, anonKey) as unknown as SupabaseClient;
}

// Keep configuration access lazy so build and public UI rendering work without database secrets.
// The service role is only instantiated when a server API route makes its first database call.
export const supabaseServer = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    serverClient ??= createServerClient();
    const value = Reflect.get(serverClient, property, serverClient);
    return typeof value === 'function' ? value.bind(serverClient) : value;
  },
});

export const supabaseBrowser = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    browserClient ??= createBrowserClient();
    const value = Reflect.get(browserClient, property, browserClient);
    return typeof value === 'function' ? value.bind(browserClient) : value;
  },
});
