import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// Picks the backend: Supabase when configured, otherwise the in-browser demo.
// ?demo in the URL forces demo mode even when Supabase is configured.
export async function openStore() {
  const forceDemo = new URLSearchParams(location.search).has('demo');
  if (SUPABASE_URL && SUPABASE_ANON_KEY && !forceDemo) {
    const { SupabaseStore } = await import('./store-supabase.js');
    return new SupabaseStore(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  const { LocalStore } = await import('./store-local.js');
  return new LocalStore();
}
