import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// A setup problem the site can explain in plain words.
export class SetupError extends Error {}

// Accepts the Supabase URL in any of the forms the dashboard shows and returns
// the bare project address, e.g. https://abcd1234.supabase.co
export function normalizeUrl(raw) {
  let s = String(raw || '').trim().replace(/^['"`]+|['"`]+$/g, '');
  if (!s) return '';
  const dash = s.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dash) return `https://${dash[1].toLowerCase()}.supabase.co`;
  if (/^[a-z0-9]{20}$/i.test(s)) return `https://${s.toLowerCase()}.supabase.co`; // just the project ref
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new SetupError(`SUPABASE_URL in js/config.js isn't a web address: "${raw}". It should look like https://abcd1234.supabase.co`); }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) || /%/.test(u.hostname)) throw new SetupError(`SUPABASE_URL in js/config.js isn't a web address: "${raw}". It should look like https://abcd1234.supabase.co`);
  if (/^(ey|sb_)/.test(u.hostname)) throw new SetupError('SUPABASE_URL in js/config.js looks like a key, not a web address. It should look like https://abcd1234.supabase.co');
  return u.origin; // drops paths like /rest/v1/ that the dashboard sometimes shows
}

function jwtPayload(key) {
  try { return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; }
}

export function checkKey(raw, url) {
  const key = String(raw || '').trim().replace(/^['"`]+|['"`]+$/g, '');
  if (/^https?:\/\//i.test(key)) throw new SetupError('SUPABASE_ANON_KEY in js/config.js is a web address. Paste the anon public key there (a long code starting with "eyJ" or "sb_publishable_"), and the Project URL in SUPABASE_URL.');
  if (/^sb_secret_/.test(key)) throw new SetupError('SUPABASE_ANON_KEY in js/config.js is your secret key. Remove it from the site right away, and in Supabase, rotate it (Project Settings → API Keys). Use the publishable / anon public key instead.');
  if (/\s/.test(key)) throw new SetupError('SUPABASE_ANON_KEY in js/config.js has spaces or line breaks in it. Copy the key again with the copy button in Supabase.');
  if (key.startsWith('ey')) {
    const p = jwtPayload(key);
    if (!p) throw new SetupError('SUPABASE_ANON_KEY in js/config.js is cut off or mistyped. Copy it again with the copy button in Supabase.');
    if (p.role === 'service_role') throw new SetupError('SUPABASE_ANON_KEY in js/config.js is the service_role key, which must never go on a website. Remove it, rotate it in Supabase (Project Settings → API), and use the anon public key instead.');
    const host = url && new URL(url).hostname;
    if (p.ref && host && host.endsWith('.supabase.co') && host !== `${p.ref}.supabase.co`) {
      throw new SetupError(`SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js come from different Supabase projects. The key belongs to https://${p.ref}.supabase.co`);
    }
  } else if (!/^sb_publishable_/.test(key)) {
    throw new SetupError('SUPABASE_ANON_KEY in js/config.js doesn\'t look like a Supabase key. It should start with "eyJ" (anon public) or "sb_publishable_".');
  }
  return key;
}

// Picks the backend: Supabase when configured, otherwise the in-browser demo.
// ?demo in the URL forces demo mode even when Supabase is configured.
export async function openStore() {
  const forceDemo = new URLSearchParams(location.search).has('demo');
  if ((SUPABASE_URL || SUPABASE_ANON_KEY) && !forceDemo) {
    if (!SUPABASE_URL) throw new SetupError('SUPABASE_URL in js/config.js is empty. Paste your Project URL there, like https://abcd1234.supabase.co');
    if (!SUPABASE_ANON_KEY) throw new SetupError('SUPABASE_ANON_KEY in js/config.js is empty. Paste your anon public key there.');
    const url = normalizeUrl(SUPABASE_URL);
    const key = checkKey(SUPABASE_ANON_KEY, url);
    let mod;
    try { mod = await import('./store-supabase.js?v=4'); } catch (e) {
      throw new SetupError(`Couldn't load the Supabase library from cdn.jsdelivr.net (${e.message}). Check your internet connection or any ad blocker, then reload.`);
    }
    const { SupabaseStore } = mod;
    return new SupabaseStore(url, key);
  }
  const { LocalStore } = await import('./store-local.js?v=4');
  return new LocalStore();
}
