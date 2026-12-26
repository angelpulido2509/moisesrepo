import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { obtenerPerfilEmpresa } from '@/services/companyProfileService';
import { db } from '@/services/db';
import {
  isStrictLoginMode,
  isSupabaseConfigured,
  supabase,
} from '@/services/supabaseClient';
import type { RolUsuario } from '@/types';

export interface AuthSessionContext {
  userId: string;
  email: string;
  rol: RolUsuario;
  cerrarSesion: () => Promise<void>;
}

interface AuthGuardProps {
  children: (auth: AuthSessionContext) => ReactNode;
}

export function AuthGuard({ children }: AuthGuardProps) {
  const [cargando, setCargando] = useState(true);
  const [usuario, setUsuario] = useState<{
    id: string;
    email: string;
    rol: RolUsuario;
  } | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [errorAuth, setErrorAuth] = useState<string | null>(null);

  const limpiarDatosDeSesion = useCallback(async () => {
    await db.auth_cache.clear();
    // Limpiar cachés de lectura por usuario para evitar fugas entre sesiones
    await db.transaction(
      'rw',
      [db.customers, db.sales_orders, db.sales_order_items, db.vendedores_cache],
      async () => {
        await db.customers.clear();
        await db.sales_orders.clear();
        await db.sales_order_items.clear();
        await db.vendedores_cache.clear();
      }
    );
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('pos_last_user_id');
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
          window.localStorage.removeItem(key);
        }
      }
      if ('caches' in window) {
        await window.caches.delete('pos-supabase-read-v1').catch(() => undefined);
      }
    }
  }, []);

  const asegurarAislamientoUsuario = useCallback(async (userId: string) => {
    if (typeof window === 'undefined') return;
    const previo = window.localStorage.getItem('pos_last_user_id');
    if (previo && previo !== userId) {
      await db.transaction(
        'rw',
        [db.customers, db.sales_orders, db.sales_order_items, db.vendedores_cache],
        async () => {
          await db.customers.clear();
          await db.sales_orders.clear();
          await db.sales_order_items.clear();
          await db.vendedores_cache.clear();
        }
      );
      if ('caches' in window) {
        await window.caches.delete('pos-supabase-read-v1').catch(() => undefined);
      }
    }
    window.localStorage.setItem('pos_last_user_id', userId);
  }, []);

  const resolverRolUsuario = useCallback(
    async (userId: string, email: string): Promise<RolUsuario | null> => {
      // Si estamos offline y no es modo login estricto, usar respaldo en IndexedDB
      if (!navigator.onLine) {
        if (isStrictLoginMode) return null;
        const cache = await db.auth_cache.get(userId);
        return cache?.rol ?? null;
      }

      const { data, error } = await supabase
        .from('perfiles_usuario')
        .select('rol')
        .eq('id', userId)
        .maybeSingle();

      if (error || !data?.rol) {
        return null;
      }

      const rol = data.rol as RolUsuario;
      if (!isStrictLoginMode) {
        await db.auth_cache.put({
          id: userId,
          email,
          rol,
          updated_at: new Date().toISOString(),
        });
      }

      return rol;
    },
    []
  );

  const sincronizarSesionActual = useCallback(async () => {
    setCargando(true);
    setErrorAuth(null);

    try {
      if (!isSupabaseConfigured) {
        throw new Error('Faltan variables de entorno de Supabase en .env.local.');
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user && isStrictLoginMode) {
        await limpiarDatosDeSesion();
        setUsuario(null);
        return;
      }

      if (session?.user) {
        const email = session.user.email ?? 'usuario@pos.local';
        const rol = await resolverRolUsuario(session.user.id, email);
        if (!rol) {
          setErrorAuth(
            'Tu usuario no tiene un rol asignado en perfiles_usuario. Contacta al administrador.'
          );
          setUsuario(null);
        } else {
          await asegurarAislamientoUsuario(session.user.id);
          setUsuario({ id: session.user.id, email, rol });
        }
        return;
      }

      // Respaldo offline solo cuando no hay red, no está en modo estricto y existe caché local
      if (!navigator.onLine && !isStrictLoginMode) {
        const caches = await db.auth_cache.orderBy('updated_at').reverse().limit(1).toArray();
        if (caches[0]) {
          await asegurarAislamientoUsuario(caches[0].id);
          setUsuario({
            id: caches[0].id,
            email: caches[0].email,
            rol: caches[0].rol,
          });
          return;
        }
      }

      setUsuario(null);
    } catch (err) {
      setErrorAuth(err instanceof Error ? err.message : 'Error verificando sesión.');
      setUsuario(null);
    } finally {
      setCargando(false);
    }
  }, [resolverRolUsuario]);

  useEffect(() => {
    void sincronizarSesionActual();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        if (navigator.onLine || isStrictLoginMode) {
          setUsuario(null);
        }
        return;
      }
      const email = session.user.email ?? 'usuario@pos.local';
      void resolverRolUsuario(session.user.id, email)
        .then(async (rol) => {
          if (rol) {
            await asegurarAislamientoUsuario(session.user.id);
            setUsuario({ id: session.user.id, email, rol });
            setErrorAuth(null);
          } else {
            setUsuario(null);
            setErrorAuth('Usuario sin rol asignado en perfiles_usuario.');
          }
        })
        .catch((err) => {
          setUsuario(null);
          setErrorAuth(err instanceof Error ? err.message : 'Error consultando rol.');
        });
    });

    return () => subscription.unsubscribe();
  }, [asegurarAislamientoUsuario, resolverRolUsuario, sincronizarSesionActual]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorAuth(null);

    if (!navigator.onLine) {
      setErrorAuth('Se requiere conexión a internet para el primer inicio de sesión.');
      return;
    }

    setEnviando(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: emailInput.trim(),
        password: passwordInput,
      });

      if (error) {
        throw new Error(error.message);
      }

      await sincronizarSesionActual();
    } catch (err) {
      setErrorAuth(
        err instanceof Error ? err.message : 'Credenciales inválidas o error de conexión.'
      );
    } finally {
      setEnviando(false);
    }
  };

  const cerrarSesion = useCallback(async () => {
    setUsuario(null);
    setPasswordInput('');
    await limpiarDatosDeSesion();
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    if (navigator.onLine) {
      await supabase.auth.signOut().catch(() => undefined);
    }
  }, [limpiarDatosDeSesion]);

  if (cargando) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas-bg text-light-on-surface">
        <div className="flex items-center gap-2.5 rounded-xl border border-light-outline-variant bg-light-surface px-5 py-3.5 text-sm font-medium shadow-xs">
          <Loader2 className="h-5 w-5 animate-spin text-light-primary" />
          Verificando credenciales y permisos...
        </div>
      </div>
    );
  }

  if (!usuario) {
    const empresa = obtenerPerfilEmpresa();
    return (
      <div className="flex min-h-screen flex-col justify-between bg-canvas-bg text-light-on-surface">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#B5122A] via-[#800020] to-[#111111]" />
        <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 pt-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-lg border border-light-secondary bg-light-surface p-1 shadow-xs">
              <img
                src={empresa.logoDataUrl}
                alt={empresa.nombre}
                className="h-full w-full object-contain"
              />
            </div>
            <div>
              <span className="font-headline text-xl font-bold uppercase tracking-wide text-light-secondary">
                {empresa.nombre}
              </span>
              <p className="text-xs text-light-on-surface-variant">
                Sistema POS Offline-First
              </p>
            </div>
          </div>
        </header>

        <main className="mx-auto my-8 w-full max-w-md px-4">
          <form
            onSubmit={handleLogin}
            className="overflow-hidden rounded-xl border border-light-secondary/25 bg-light-surface shadow-lg"
          >
            <div className="bg-sidebar-bg px-6 py-5 text-on-sidebar sm:px-7">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
                Acceso al Sistema
              </p>
              <h1 className="mt-1 font-headline text-2xl font-bold uppercase tracking-wide text-on-sidebar">
                Iniciar sesión en mostrador
              </h1>
              <p className="mt-1 font-[var(--font-editorial)] text-sm italic text-on-sidebar/80">
                Ingresa tus credenciales para cargar tu perfil operativo.
              </p>
            </div>

            <div className="space-y-4 p-6 sm:p-7">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-light-on-surface-variant">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="admin@gmail.com"
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3.5 py-2.5 text-sm text-light-on-surface placeholder:text-light-outline focus:border-light-primary focus:bg-light-surface focus:outline-none focus:ring-2 focus:ring-accent/25"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-light-on-surface-variant">
                  Contraseña
                </label>
                <input
                  type="password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3.5 py-2.5 text-sm text-light-on-surface placeholder:text-light-outline focus:border-light-primary focus:bg-light-surface focus:outline-none focus:ring-2 focus:ring-accent/25"
                />
              </div>

              {errorAuth && (
                <div className="flex items-start gap-2 rounded-lg border border-accent/40 bg-light-error-container p-3 text-xs font-medium text-light-on-error-container">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorAuth}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={enviando}
                className="mt-2 w-full rounded-lg bg-light-primary py-2.5 text-sm font-semibold uppercase tracking-wider text-light-on-primary transition-colors hover:bg-warm-accent disabled:opacity-50"
              >
                {enviando ? 'Ingresando...' : 'Iniciar Sesión'}
              </button>
            </div>
          </form>
        </main>

        <footer className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 pb-4 text-xs text-light-on-surface-variant sm:px-6">
          <span>IndexedDB + Workbox Offline-First</span>
          <span>Control por roles activo</span>
        </footer>
      </div>
    );
  }

  return (
    <>
      {children({
        userId: usuario.id,
        email: usuario.email,
        rol: usuario.rol,
        cerrarSesion,
      })}
    </>
  );
}
