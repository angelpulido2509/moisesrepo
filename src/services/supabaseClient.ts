import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

/**
 * Modo estricto ("siempre pedir credenciales al abrir el enlace"):
 * Activable vía `VITE_STRICT_LOGIN_ON_OPEN=true` en `.env.local` o
 * `localStorage.setItem('pos_strict_login_mode', 'true')`.
 * Nota offline: al desactivar `persistSession`, abrir la app sin internet
 * exigirá conexión para volver a autenticarse.
 */
export const isStrictLoginMode =
  import.meta.env.VITE_STRICT_LOGIN_ON_OPEN === 'true' ||
  (typeof window !== 'undefined' &&
    window.localStorage.getItem('pos_strict_login_mode') === 'true');

export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: !isStrictLoginMode,
      autoRefreshToken: !isStrictLoginMode,
      detectSessionInUrl: !isStrictLoginMode,
    },
  }
);
