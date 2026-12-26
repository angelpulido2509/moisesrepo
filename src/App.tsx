import { useEffect, useState } from 'react';
import {
  BarChart3,
  CreditCard,
  FileSpreadsheet,
  LogOut,
  Package,
  RefreshCw,
  Settings,
  ShoppingBag,
  Truck,
  User,
} from 'lucide-react';
import { AuthGuard, type AuthSessionContext } from '@/components/AuthGuard';
import { ComprasView } from '@/components/ComprasView';
import { ConnectionStatusBadge } from '@/components/common/ConnectionStatusBadge';
import { CxCView } from '@/components/CxCView';
import { CxPView } from '@/components/CxPView';
import { POSView } from '@/components/POSView';
import { ReportsView } from '@/components/ReportsView';
import { VendorMobileView } from '@/components/VendorMobileView';
import { AdminView } from '@/components/roles/AdminView';
import { InventoryReadOnlyView } from '@/components/roles/InventoryReadOnlyView';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useSyncQueue } from '@/hooks/useSyncQueue';
import {
  BCV_POLL_INTERVAL_MS,
  sincronizarTasaBcvSiCorresponde,
} from '@/services/bcvApiService';
import { obtenerPerfilEmpresa } from '@/services/companyProfileService';
import { syncService } from '@/services/syncService';

type VistaActiva = 'pos' | 'cxc' | 'compras' | 'cxp' | 'inventario' | 'reportes' | 'admin';

function PosWorkspace({ auth }: { auth: AuthSessionContext }) {
  if (!auth.userId || !auth.rol) {
    return null;
  }
  const isOnline = useNetworkStatus();
  const { pendientes, sincronizando, ultimaSincronizacion, sincronizarAhora } = useSyncQueue();
  const [vista, setVista] = useState<VistaActiva>('pos');
  const [tasaBcv, setTasaBcv] = useState<number>(46.5);
  const [empresa, setEmpresa] = useState(() => obtenerPerfilEmpresa());

  useEffect(() => {
    const onProfileChange = () => setEmpresa(obtenerPerfilEmpresa());
    window.addEventListener('pos:company-profile-changed', onProfileChange);
    return () => window.removeEventListener('pos:company-profile-changed', onProfileChange);
  }, []);

  const [forzarPosCentral, setForzarPosCentral] = useState(false);

  const esSubdominioORutaPedidos =
    typeof window !== 'undefined' &&
    (window.location.hostname.startsWith('pedidos.') ||
      window.location.pathname.startsWith('/pedidos'));

  useEffect(() => {
    void syncService.obtenerUltimaTasaLocal().then((tasa) => {
      if (tasa?.tasa_bcv) {
        setTasaBcv(tasa.tasa_bcv);
      }
    });
  }, [ultimaSincronizacion]);

  // Auto-consulta de tasa BCV cada 6 horas cuando el admin está en línea
  useEffect(() => {
    if (auth.rol !== 'admin' || !isOnline) return;
    let cancelado = false;

    const verificarTasaApi = async () => {
      try {
        const local = await syncService.obtenerUltimaTasaLocal();
        const base = local?.tasa_bcv ?? tasaBcv;
        const res = await sincronizarTasaBcvSiCorresponde(base, false);
        if (!cancelado && res.actualizada) {
          setTasaBcv(res.tasa);
        }
      } catch {
        // Silencioso si la API externa falla temporalmente; conserva tasa local
      }
    };

    void verificarTasaApi();
    const timer = window.setInterval(() => {
      void verificarTasaApi();
    }, BCV_POLL_INTERVAL_MS);

    return () => {
      cancelado = true;
      window.clearInterval(timer);
    };
  }, [auth.rol, isOnline]);

  if (auth.rol === 'vendedor' || (esSubdominioORutaPedidos && !forzarPosCentral)) {
    return (
      <VendorMobileView
        auth={auth}
        isOnline={isOnline}
        pendientes={pendientes}
        sincronizando={sincronizando}
        tasaBcv={tasaBcv}
        ultimaSincronizacion={ultimaSincronizacion}
        onSyncClick={() => void sincronizarAhora()}
        onVolverPosCentral={
          auth.rol === 'admin' ? () => setForzarPosCentral(true) : undefined
        }
      />
    );
  }

  const vistaSegura: VistaActiva =
    (vista === 'admin' || vista === 'compras' || vista === 'reportes') && auth.rol !== 'admin'
      ? 'pos'
      : vista;

  const navItems: Array<{
    id: VistaActiva;
    label: string;
    shortLabel: string;
    icon: typeof ShoppingBag;
    visible: boolean;
  }> = [
    { id: 'pos', label: 'Punto de Venta', shortLabel: 'POS', icon: ShoppingBag, visible: true },
    { id: 'cxc', label: 'CxC', shortLabel: 'CxC', icon: FileSpreadsheet, visible: true },
    {
      id: 'compras',
      label: 'Compras',
      shortLabel: 'Compras',
      icon: Truck,
      visible: auth.rol === 'admin',
    },
    {
      id: 'cxp',
      label: auth.rol === 'admin' ? 'CxP / Gastos' : 'Gastos',
      shortLabel: auth.rol === 'admin' ? 'CxP' : 'Gastos',
      icon: CreditCard,
      visible: true,
    },
    { id: 'inventario', label: 'Inventario', shortLabel: 'Stock', icon: Package, visible: true },
    {
      id: 'reportes',
      label: 'Reportes',
      shortLabel: 'Reportes',
      icon: BarChart3,
      visible: auth.rol === 'admin',
    },
    {
      id: 'admin',
      label: 'Admin & Tasa',
      shortLabel: 'Admin',
      icon: Settings,
      visible: auth.rol === 'admin',
    },
  ];

  return (
    <div className="flex min-h-screen bg-canvas-bg text-light-on-surface">
      {/* Sidebar izquierdo Bold & Powerful (#111111) */}
      <aside
        aria-label="Navegación principal"
        className="no-print hidden md:flex w-20 shrink-0 flex-col items-center justify-between border-r border-light-on-surface-variant/40 bg-sidebar-bg py-4 text-on-sidebar"
      >
        <div className="flex w-full flex-col items-center gap-5">
          <div
            className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl border border-accent bg-light-surface p-1 shadow-xs"
            title="POS Sonido Automotriz & Periquitos"
          >
            <img
              src={empresa.logoDataUrl}
              alt={empresa.nombre}
              className="h-full w-full object-contain"
            />
          </div>

          <nav className="flex w-full flex-col items-center gap-1.5 px-1.5">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                const activo = vistaSegura === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setVista(item.id)}
                    aria-current={activo ? 'page' : undefined}
                    className={`flex w-full flex-col items-center gap-1 rounded-lg px-1 py-2 text-[11px] font-semibold transition-colors ${
                      activo
                        ? 'border-l-2 border-on-sidebar bg-light-primary text-light-on-primary shadow-xs'
                        : 'text-on-sidebar/80 hover:bg-light-on-surface-variant/40 hover:text-on-sidebar'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="truncate">{item.shortLabel}</span>
                  </button>
                );
              })}
          </nav>
        </div>

        <button
          type="button"
          onClick={() => void auth.cerrarSesion()}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-on-sidebar/80 transition-colors hover:bg-light-primary hover:text-on-sidebar"
          title="Cerrar sesión"
          aria-label="Cerrar sesión"
        >
          <LogOut className="h-5 w-5" />
        </button>
      </aside>

      {/* Contenedor central + barra superior */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print border-b border-light-outline-variant bg-light-surface">
          <div className="h-1 w-full bg-gradient-to-r from-[#B5122A] via-[#800020] to-[#111111]" />
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-lg border border-accent bg-light-surface p-0.5 md:hidden">
                <img
                  src={empresa.logoDataUrl}
                  alt={empresa.nombre}
                  className="h-full w-full object-contain"
                />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="font-headline text-lg font-bold uppercase tracking-wide text-light-secondary sm:text-xl">
                    {empresa.nombre}
                  </h1>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      auth.rol === 'admin'
                        ? 'border-emerald-300 bg-success-container text-on-success-container'
                        : 'border-accent bg-light-primary-container text-light-on-primary-container'
                    }`}
                  >
                    {auth.rol}
                  </span>
                </div>
                <p className="text-xs text-light-on-surface-variant">
                  Sistema de gestión de ventas e inventario
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Indicador Tasa BCV con acento Burgundy (#800020) */}
              <div className="inline-flex items-center gap-1.5 rounded-full border border-warm-accent bg-warm-container px-3 py-1 font-mono text-xs font-semibold text-on-warm-container tabular-nums">
                <RefreshCw className="h-3.5 w-3.5" />
                BCV: Bs. {tasaBcv.toFixed(2)}
              </div>

              <ConnectionStatusBadge
                isOnline={isOnline}
                pendientes={pendientes}
                sincronizando={sincronizando}
                onSyncClick={() => void sincronizarAhora()}
              />

              <div className="hidden items-center gap-2 border-l border-light-outline-variant pl-3 sm:flex">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-light-primary-container text-light-on-primary-container">
                  <User className="h-4 w-4" />
                </div>
                <span className="max-w-[180px] truncate text-xs font-medium text-light-on-surface-variant">
                  {auth.email}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void auth.cerrarSesion()}
                className="inline-flex items-center gap-1 rounded-lg border border-light-outline-variant bg-light-surface px-2.5 py-1.5 text-xs font-semibold text-light-on-surface-variant hover:border-red-300 hover:bg-light-error-container hover:text-light-on-error-container md:hidden"
                title="Cerrar sesión"
              >
                <LogOut className="h-3.5 w-3.5" />
                Salir
              </button>
            </div>
          </div>

          {/* Navegación móvil */}
          <nav className="mx-auto flex max-w-[1440px] gap-1.5 overflow-x-auto px-4 pb-3 sm:px-6 md:hidden">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                const activo = vistaSegura === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setVista(item.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      activo
                        ? 'bg-light-primary text-light-on-primary'
                        : 'border border-light-outline-variant bg-light-surface-container text-light-on-surface-variant'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
          </nav>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 sm:px-6">
          {vistaSegura === 'pos' && (
            <POSView
              cashierEmail={auth.email}
              tasaBcv={tasaBcv}
              ultimaSincronizacion={ultimaSincronizacion}
            />
          )}

          {vistaSegura === 'cxc' && (
            <CxCView tasaBcv={tasaBcv} ultimaSincronizacion={ultimaSincronizacion} />
          )}

          {vistaSegura === 'compras' && auth.rol === 'admin' && (
            <ComprasView tasaBcv={tasaBcv} ultimaSincronizacion={ultimaSincronizacion} />
          )}

          {vistaSegura === 'cxp' && (
            <CxPView
              rol={auth.rol}
              tasaBcv={tasaBcv}
              ultimaSincronizacion={ultimaSincronizacion}
            />
          )}

          {vistaSegura === 'inventario' && (
            <InventoryReadOnlyView
              rol={auth.rol}
              tasaBcv={tasaBcv}
              ultimaSincronizacion={ultimaSincronizacion}
            />
          )}

          {vistaSegura === 'reportes' && auth.rol === 'admin' && <ReportsView />}

          {vistaSegura === 'admin' && auth.rol === 'admin' && (
            <AdminView
              tasaBcv={tasaBcv}
              pendientes={pendientes}
              ultimaSincronizacion={ultimaSincronizacion}
              onTasaActualizada={setTasaBcv}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export function App() {
  return (
    <AuthGuard>
      {(auth) => <PosWorkspace key={auth.userId} auth={auth} />}
    </AuthGuard>
  );
}

export default App;
