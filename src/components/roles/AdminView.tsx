import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  DollarSign,
  Percent,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  TrendingUp,
  Upload,
  Users,
} from 'lucide-react';
import {
  obtenerUltimaConsultaBcvApi,
  sincronizarTasaBcvSiCorresponde,
} from '@/services/bcvApiService';
import {
  convertirImagenALogoDataUrl,
  DEFAULT_COMPANY_LOGO,
  guardarPerfilEmpresa,
  obtenerPerfilEmpresa,
  type CompanyProfile,
} from '@/services/companyProfileService';
import {
  formatearBs,
  formatearUsd,
  guardarComisionMlPct,
  guardarComisionVendedorBasePct,
  guardarMargenVesPct,
  obtenerComisionMlPct,
  obtenerComisionVendedorBasePct,
  obtenerEtiquetaMetodoPago,
  obtenerMargenVesPct,
} from '@/services/currencyService';
import { salesOrderService } from '@/services/salesOrderService';
import { syncService } from '@/services/syncService';
import type { VendedorPerfil, Venta } from '@/types';

interface AdminViewProps {
  tasaBcv: number;
  pendientes: number;
  ultimaSincronizacion: string | null;
  onTasaActualizada: (nuevaTasa: number) => void;
}

export function AdminView({
  tasaBcv,
  pendientes,
  ultimaSincronizacion,
  onTasaActualizada,
}: AdminViewProps) {
  const [tasaInput, setTasaInput] = useState(String(tasaBcv));
  const [margenVesInput, setMargenVesInput] = useState(
    String(obtenerMargenVesPct())
  );
  const [comisionMlInput, setComisionMlInput] = useState(
    String(obtenerComisionMlPct())
  );
  const [comisionVendedorBaseInput, setComisionVendedorBaseInput] = useState(
    String(obtenerComisionVendedorBasePct())
  );
  const [vendedores, setVendedores] = useState<VendedorPerfil[]>([]);
  const [empresa, setEmpresa] = useState<CompanyProfile>(() => obtenerPerfilEmpresa());
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [ventas, setVentas] = useState<Venta[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [consultandoBcvApi, setConsultandoBcvApi] = useState(false);
  const [ultimaConsultaBcv, setUltimaConsultaBcv] = useState<number | null>(() =>
    obtenerUltimaConsultaBcvApi()
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTasaInput(String(tasaBcv));
  }, [tasaBcv]);

  const cargarDatosAdmin = useCallback(async () => {
    if (navigator.onLine) {
      await salesOrderService.refrescarPedidosYVendedoresDesdeSupabase().catch(() => undefined);
    }
    const [historialVentas, listaVendedores] = await Promise.all([
      syncService.obtenerHistorialVentas(30),
      salesOrderService.obtenerVendedoresLocal(),
    ]);
    setVentas(historialVentas);
    setVendedores(listaVendedores.filter((v) => v.rol === 'vendedor'));
  }, []);

  useEffect(() => {
    void cargarDatosAdmin();
  }, [cargarDatosAdmin, ultimaSincronizacion]);

  const handleActualizarTasa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const valor = Number(tasaInput);
    if (!Number.isFinite(valor) || valor <= 0) {
      setError('Ingresa una tasa BCV válida mayor a 0.');
      return;
    }

    setGuardando(true);
    try {
      const guardada = await syncService.actualizarTasaBcv(valor);
      onTasaActualizada(guardada.tasa_bcv);
      setFeedback(`Tasa BCV actualizada a Bs. ${guardada.tasa_bcv.toFixed(2)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error actualizando tasa BCV.');
    } finally {
      setGuardando(false);
    }
  };

  const handleConsultarBcvApi = async () => {
    setError(null);
    setFeedback(null);
    setConsultandoBcvApi(true);
    try {
      const res = await sincronizarTasaBcvSiCorresponde(tasaBcv, true);
      setUltimaConsultaBcv(obtenerUltimaConsultaBcvApi());
      if (res.actualizada) {
        onTasaActualizada(res.tasa);
        setTasaInput(String(res.tasa));
        setFeedback(`Tasa BCV sincronizada desde API a Bs. ${res.tasa.toFixed(2)}.`);
      } else {
        setFeedback(`La tasa BCV ya está al día (Bs. ${res.tasa.toFixed(2)}).`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `No se pudo consultar la API BCV: ${err.message}`
          : 'No se pudo consultar la API BCV.'
      );
    } finally {
      setConsultandoBcvApi(false);
    }
  };

  const handleGuardarMargenVes = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const limpio = guardarMargenVesPct(Number(margenVesInput));
    setMargenVesInput(String(limpio));
    setFeedback(
      `Margen de incremento para pagos en Bolívares (VES) fijado en ${limpio}% (contado y crédito).`
    );
  };

  const handleGuardarComisionMl = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const limpio = guardarComisionMlPct(Number(comisionMlInput));
    setComisionMlInput(String(limpio));
    setFeedback(
      `Comisión de Mercado Libre fijada en ${limpio}% (se descuenta solo a ventas clasificadas en Mercado Libre).`
    );
  };

  const handleGuardarComisionVendedorBase = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const limpio = guardarComisionVendedorBasePct(Number(comisionVendedorBaseInput));
    setComisionVendedorBaseInput(String(limpio));
    setFeedback(`Comisión base de vendedores fijada en ${limpio}%.`);
  };

  const handleActualizarComisionVendedor = async (
    v: VendedorPerfil,
    nuevoPct: number,
    nuevoNombre: string
  ) => {
    setError(null);
    try {
      await salesOrderService.actualizarComisionVendedor(v.id, nuevoPct, nuevoNombre);
      await cargarDatosAdmin();
      setFeedback(`Comisión de ${nuevoNombre || v.email} actualizada a ${nuevoPct}%.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error actualizando comisión de vendedor.');
    }
  };

  const handleSubirLogoEmpresa = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await convertirImagenALogoDataUrl(file);
      const actualizado = guardarPerfilEmpresa({ ...empresa, logoDataUrl: dataUrl });
      setEmpresa(actualizado);
      setFeedback('Logotipo de la empresa actualizado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el logotipo.');
    }
  };

  const handleGuardarEmpresa = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const guardado = guardarPerfilEmpresa(empresa);
    setEmpresa(guardado);
    setFeedback('Datos de la empresa guardados para reportes y notas de entrega.');
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/50 bg-light-primary-container text-light-on-primary-container">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-headline text-2xl font-bold text-light-secondary">
              Configuración Administrativa y Reportes
            </h2>
            <p className="text-xs text-light-on-surface-variant">
              Tasa BCV, incremento en Bolívares (VES), comisión Mercado Libre y ventas recientes
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void cargarDatosAdmin()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:border-light-primary"
        >
          <RefreshCw className="h-3.5 w-3.5 text-light-primary" />
          Refrescar Vista
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-300 bg-success-container px-4 py-2.5 text-sm font-medium text-on-success-container">
          {feedback}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-300 bg-light-error-container px-4 py-2.5 text-sm font-medium text-light-on-error-container">
          {error}
        </div>
      )}

      {/* Widgets rápidos: Tasa BCV, Incremento Bolívares, Comisión ML y Estado de Cola */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <form
          onSubmit={handleActualizarTasa}
          className="rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-light-primary">
              <TrendingUp className="h-4 w-4" />
              Tasa BCV del Día
            </div>
            <button
              type="button"
              disabled={consultandoBcvApi}
              onClick={() => void handleConsultarBcvApi()}
              title="Consultar tasa oficial BCV en línea ahora"
              className="inline-flex items-center gap-1 rounded-md border border-light-primary/30 bg-light-primary-container px-2 py-1 text-[10px] font-bold text-light-on-primary-container hover:bg-light-primary hover:text-light-on-primary disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${consultandoBcvApi ? 'animate-spin' : ''}`} />
              {consultandoBcvApi ? 'Consultando...' : 'Sync API'}
            </button>
          </div>
          <div className="mt-3 flex gap-2">
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={tasaInput}
              onChange={(e) => setTasaInput(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold text-light-on-surface"
            />
            <button
              type="submit"
              disabled={guardando}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Guardar
            </button>
          </div>
          <p className="mt-2 text-[11px] text-light-on-surface-variant">
            Auto-consulta cada 6h (ve.dolarapi.com)
            {ultimaConsultaBcv
              ? ` · Última: ${new Date(ultimaConsultaBcv).toLocaleTimeString('es-VE', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </p>
        </form>

        <form
          onSubmit={handleGuardarMargenVes}
          className="rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
        >
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-on-warm-container">
            <DollarSign className="h-4 w-4 text-warm-accent" />
            Incremento Pagos en Bolívares (%)
          </div>
          <div className="mt-3 flex gap-2">
            <input
              type="number"
              step="0.5"
              min="0"
              value={margenVesInput}
              onChange={(e) => setMargenVesInput(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold text-light-on-surface"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-warm-accent bg-warm-container px-3 py-2 text-xs font-semibold text-on-warm-container hover:bg-warm-accent/30"
            >
              <Save className="h-3.5 w-3.5" />
              Aplicar
            </button>
          </div>
        </form>

        <form
          onSubmit={handleGuardarComisionMl}
          className="rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
        >
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-on-warm-container">
            <img
              src="/icons/mercadolibre-com-brandmark.svg"
              alt="Mercado Libre"
              className="h-4 w-4 object-contain"
            />
            Comisión Mercado Libre (%)
          </div>
          <div className="mt-3 flex gap-2">
            <input
              type="number"
              step="0.5"
              min="0"
              max="100"
              value={comisionMlInput}
              onChange={(e) => setComisionMlInput(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold text-light-on-surface"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-light-secondary px-3 py-2 text-xs font-semibold text-light-on-secondary hover:bg-light-primary"
            >
              <Save className="h-3.5 w-3.5" />
              Aplicar
            </button>
          </div>
        </form>

        <div className="rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs">
          <p className="text-xs font-bold uppercase text-light-on-surface-variant">
            Cola Offline &amp; Sincronización
          </p>
          <p className="mt-2 font-mono text-2xl font-bold text-light-secondary">
            {pendientes} pendiente{pendientes === 1 ? '' : 's'}
          </p>
          <p className="mt-1 text-xs text-light-on-surface-variant">
            Última sync:{' '}
            {ultimaSincronizacion
              ? new Date(ultimaSincronizacion).toLocaleString('es-VE')
              : 'Automática al reconectar'}
          </p>
        </div>

        <form
          onSubmit={handleGuardarComisionVendedorBase}
          className="rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
        >
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-light-secondary">
            <Percent className="h-4 w-4 text-light-primary" />
            Comisión Vendedor Base (%)
          </div>
          <div className="mt-3 flex gap-2">
            <input
              type="number"
              step="0.5"
              min="0"
              max="100"
              value={comisionVendedorBaseInput}
              onChange={(e) => setComisionVendedorBaseInput(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold text-light-on-surface"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
            >
              <Save className="h-3.5 w-3.5" />
              Aplicar
            </button>
          </div>
        </form>
      </div>

      {/* Comisiones individuales por vendedor */}
      {vendedores.length > 0 && (
        <div className="space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs">
          <div className="flex items-center gap-2 border-b border-light-outline-variant pb-2">
            <Users className="h-4 w-4 text-light-primary" />
            <h3 className="font-headline text-base font-bold text-light-secondary">
              Comisión por Vendedor Móvil
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {vendedores.map((v) => (
              <VendedorComisionRow
                key={v.id}
                vendedor={v}
                onSave={(pct, name) => void handleActualizarComisionVendedor(v, pct, name)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Datos y Logotipo de la Empresa */}
      <form
        onSubmit={handleGuardarEmpresa}
        className="space-y-4 rounded-xl border border-light-outline-variant bg-light-surface p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-light-primary" />
            <div>
              <h3 className="font-headline text-base font-bold text-light-secondary">
                Datos y Logotipo de la Empresa
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                Se muestran en el encabezado de los Reportes, Notas de Entrega y barra lateral
              </p>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-4 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
          >
            <Save className="h-3.5 w-3.5" />
            Guardar Datos de Empresa
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-light-outline-variant bg-light-surface-container p-4 lg:col-span-3">
            <div className="flex h-20 w-36 items-center justify-center overflow-hidden rounded-lg border border-light-outline-variant bg-light-surface p-2">
              <img
                src={empresa.logoDataUrl}
                alt="Logotipo de la empresa"
                className="max-h-full max-w-full object-contain"
              />
            </div>
            <input
              ref={logoInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleSubirLogoEmpresa(e)}
              className="hidden"
            />
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-light-primary bg-light-primary-container px-2.5 py-1 text-[11px] font-semibold text-light-on-primary-container hover:opacity-90"
              >
                <Upload className="h-3 w-3" />
                Subir Logotipo
              </button>
              {empresa.logoDataUrl !== DEFAULT_COMPANY_LOGO && (
                <button
                  type="button"
                  onClick={() => {
                    const rest = guardarPerfilEmpresa({
                      ...empresa,
                      logoDataUrl: DEFAULT_COMPANY_LOGO,
                    });
                    setEmpresa(rest);
                    setFeedback('Logotipo restablecido al predeterminado.');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-light-outline-variant bg-light-surface px-2 py-1 text-[11px] font-semibold text-light-on-surface-variant hover:text-light-on-surface"
                  title="Restaurar logotipo predeterminado"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-9">
            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Nombre o Razón Social
              </label>
              <input
                type="text"
                required
                value={empresa.nombre}
                onChange={(e) => setEmpresa({ ...empresa, nombre: e.target.value })}
                placeholder="Ej: Car Audio & Periquitos Express C.A."
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs text-light-on-surface"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                RIF
              </label>
              <input
                type="text"
                required
                value={empresa.rif}
                onChange={(e) => setEmpresa({ ...empresa, rif: e.target.value })}
                placeholder="Ej: J-40291834-2"
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-xs text-light-on-surface"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Teléfono de Contacto
              </label>
              <input
                type="text"
                required
                value={empresa.telefono}
                onChange={(e) => setEmpresa({ ...empresa, telefono: e.target.value })}
                placeholder="Ej: 0414-1234567"
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-xs text-light-on-surface"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Dirección Fiscal / Comercial
              </label>
              <input
                type="text"
                required
                value={empresa.direccion}
                onChange={(e) => setEmpresa({ ...empresa, direccion: e.target.value })}
                placeholder="Ej: Av. Principal Los Ruices, Local 4"
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs text-light-on-surface"
              />
            </div>
          </div>
        </div>
      </form>

      {/* Reporte de Ventas Recientes */}
      <div className="overflow-x-auto rounded-xl border border-light-outline-variant bg-light-surface shadow-xs">
        <div className="border-b border-light-outline-variant bg-light-surface-container px-4 py-3">
          <h3 className="font-headline text-base font-bold text-light-secondary">
            Reporte de Ventas Recientes (Nube + Cola Offline)
          </h3>
        </div>
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="border-b border-light-outline-variant bg-light-surface-container text-xs uppercase text-light-on-surface-variant">
            <tr>
              <th className="px-4 py-2.5">Nota</th>
              <th className="px-4 py-2.5">Canal</th>
              <th className="px-4 py-2.5">Cliente</th>
              <th className="px-4 py-2.5">Método</th>
              <th className="px-4 py-2.5 text-right">Total</th>
              <th className="px-4 py-2.5 text-center">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {ventas.map((v) => (
              <tr key={v.id} className="hover:bg-light-surface-container/60">
                <td className="px-4 py-2.5 font-mono text-xs font-semibold text-light-primary">
                  {v.numero_nota ? `#${v.numero_nota}` : `OFF-${v.id.slice(0, 6)}`}
                </td>
                <td className="px-4 py-2.5">
                  {v.canal_venta === 'mercadolibre' ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-warm-accent bg-warm-container px-2 py-0.5 text-[11px] font-semibold text-on-warm-container">
                      <img
                        src="/icons/mercadolibre-com-brandmark.svg"
                        alt="ML"
                        className="h-3.5 w-3.5 object-contain"
                      />
                      ML (-{Number(v.comision_ml_pct ?? 0)}%)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-light-primary-container px-2 py-0.5 text-[11px] font-semibold text-light-on-primary-container">
                      <img
                        src="/icons/tienda.png"
                        alt="Tienda"
                        className="h-3.5 w-3.5 object-contain"
                      />
                      Tienda
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 font-medium text-light-on-surface">{v.cliente_nombre}</td>
                <td className="px-4 py-2.5 text-light-on-surface-variant">
                  {obtenerEtiquetaMetodoPago(v.metodo_pago)} ({v.moneda_operacion})
                </td>
                <td className="px-4 py-2.5 text-right font-mono font-semibold text-light-secondary">
                  <div>
                    {v.moneda_operacion === 'USD'
                      ? formatearUsd(v.total_usd)
                      : formatearBs(v.total_bs)}
                  </div>
                  {v.canal_venta === 'mercadolibre' && Number(v.comision_ml_usd ?? 0) > 0 && (
                    <div className="text-[10px] font-normal text-on-warm-container">
                      Com. -{formatearUsd(Number(v.comision_ml_usd))}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2.5 text-center">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      v.estado_sincronizacion === 'sincronizado'
                        ? 'bg-success-container text-on-success-container'
                        : 'bg-warning-container text-on-warning-container'
                    }`}
                  >
                    {v.estado_sincronizacion}
                  </span>
                </td>
              </tr>
            ))}

            {ventas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-light-on-surface-variant">
                  Aún no hay ventas registradas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function VendedorComisionRow({
  vendedor,
  onSave,
}: {
  vendedor: VendedorPerfil;
  onSave: (pct: number, displayName: string) => void;
}) {
  const [nombre, setNombre] = useState(vendedor.display_name || vendedor.email);
  const [pct, setPct] = useState(String(vendedor.comision_pct));

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container p-2.5 text-xs">
      <input
        type="text"
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        placeholder="Nombre vendedor"
        className="min-w-[140px] flex-1 rounded border border-light-outline-variant bg-light-surface px-2.5 py-1.5 font-semibold"
      />
      <input
        type="number"
        step="0.5"
        min="0"
        max="100"
        value={pct}
        onChange={(e) => setPct(e.target.value)}
        className="w-20 rounded border border-light-outline-variant bg-light-surface px-2 py-1.5 text-center font-mono font-bold"
      />
      <button
        type="button"
        onClick={() => onSave(Number(pct) || 0, nombre)}
        className="inline-flex items-center gap-1 rounded bg-light-primary px-2.5 py-1.5 font-semibold text-light-on-primary hover:bg-light-secondary"
      >
        <Save className="h-3 w-3" />
        Guardar
      </button>
    </div>
  );
}
