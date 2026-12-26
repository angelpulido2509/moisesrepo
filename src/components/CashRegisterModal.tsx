import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Calculator,
  Lock,
  Printer,
  Unlock,
  X,
} from 'lucide-react';
import { cashSessionService } from '@/services/cashSessionService';
import {
  formatearBs,
  formatearPorMoneda,
  formatearUsd,
  obtenerEtiquetaMetodoPago,
} from '@/services/currencyService';
import type { CashSession, CorteCajaResumen } from '@/types';

interface CashRegisterModalProps {
  open: boolean;
  cashierEmail: string;
  activeSession: CashSession | null;
  onClose: () => void;
  onSessionChanged: (session: CashSession | null) => void;
}

export function CashRegisterModal({
  open,
  cashierEmail,
  activeSession,
  onClose,
  onSessionChanged,
}: CashRegisterModalProps) {
  const [tab, setTab] = useState<'corte_x' | 'corte_z'>('corte_x');
  const [formatoPrint, setFormatoPrint] = useState<'thermal' | 'letter'>('thermal');
  const [resumen, setResumen] = useState<CorteCajaResumen | null>(null);
  const [closedReport, setClosedReport] = useState<CashSession | null>(null);

  const [openUsd, setOpenUsd] = useState('0');
  const [openVes, setOpenVes] = useState('0');
  const [openNotes, setOpenNotes] = useState('');

  const [declUsd, setDeclUsd] = useState('0');
  const [declVes, setDeclVes] = useState('0');
  const [closeNotes, setCloseNotes] = useState('');
  const [confirmOfflineClose, setConfirmOfflineClose] = useState(false);

  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setClosedReport(null);
    setConfirmOfflineClose(false);
    setTab('corte_x');

    if (activeSession) {
      void cashSessionService.calcularCorteCaja(activeSession.id).then((res) => {
        setResumen(res);
        setDeclUsd(String(res.esperadoEnCaja.USD));
        setDeclVes(String(res.esperadoEnCaja.VES));
      });
    } else {
      setResumen(null);
    }
  }, [open, activeSession]);

  if (!open) return null;

  const handleAbrirTurno = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setProcesando(true);
    try {
      const nueva = await cashSessionService.abrirSesionCaja({
        cashier_email: cashierEmail,
        opening_usd: Number(openUsd) || 0,
        opening_ves: Number(openVes) || 0,
        notes: openNotes,
      });
      onSessionChanged(nueva);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error abriendo turno de caja.');
    } finally {
      setProcesando(false);
    }
  };

  const handleCerrarCorteZ = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setError(null);
    setProcesando(true);
    try {
      const cerrada = await cashSessionService.cerrarCorteZ({
        session_id: activeSession.id,
        declared_usd: Number(declUsd) || 0,
        declared_ves: Number(declVes) || 0,
        notes: closeNotes,
        confirmarConPendientesOffline: confirmOfflineClose,
      });
      setClosedReport(cerrada);
      onSessionChanged(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error ejecutando Corte Z.');
    } finally {
      setProcesando(false);
    }
  };

  if (!activeSession && !closedReport) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
        <form
          onSubmit={handleAbrirTurno}
          className="w-full max-w-md rounded-2xl border border-light-outline-variant bg-light-surface p-6 text-light-on-surface shadow-2xl"
        >
          <div className="mb-4 flex items-center justify-between border-b border-light-outline-variant pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-success-container text-on-success-container">
                <Unlock className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-headline text-lg font-bold text-light-secondary">
                  Apertura de Turno de Caja
                </h3>
                <p className="text-xs text-light-on-surface-variant">Cajero: {cashierEmail}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-surface-container"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                  Fondo USD
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={openUsd}
                  onChange={(e) => setOpenUsd(e.target.value)}
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                  Fondo Bs. (VES)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={openVes}
                  onChange={(e) => setOpenVes(e.target.value)}
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold"
                />
              </div>
            </div>

            <input
              type="text"
              placeholder="Observaciones de apertura (opcional)"
              value={openNotes}
              onChange={(e) => setOpenNotes(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />

            {error && (
              <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
                {error}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={procesando}
            className="mt-5 w-full rounded-lg bg-light-primary py-2.5 text-sm font-bold text-light-on-primary hover:bg-light-secondary disabled:opacity-50"
          >
            {procesando ? 'Abriendo...' : 'Abrir Caja e Iniciar Facturación'}
          </button>
        </form>
      </div>
    );
  }

  const tieneErroresCola = (resumen?.saludCola.erroresReales ?? 0) > 0;
  const tienePendientesCola = (resumen?.saludCola.pendientesNormales ?? 0) > 0;

  const esCorteZAbierto = !closedReport && tab === 'corte_z';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/65 p-3 sm:p-4 backdrop-blur-[2px]">
      <div
        className={`my-auto w-full space-y-3 ${
          esCorteZAbierto ? 'max-w-4xl' : 'max-w-2xl'
        }`}
      >
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-light-outline-variant bg-light-surface px-4 py-2.5 text-light-on-surface shadow-sm">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-light-primary" />
            <span className="font-headline text-base font-bold text-light-secondary">
              {closedReport ? 'Comprobante Corte Z Cerrado' : 'Arqueo de Caja (Corte X / Corte Z)'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!closedReport && (
              <div className="inline-flex rounded-lg border border-light-outline-variant bg-light-surface-container p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTab('corte_x')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    tab === 'corte_x'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-light-on-surface-variant'
                  }`}
                >
                  Corte X (Parcial)
                </button>
                <button
                  type="button"
                  onClick={() => setTab('corte_z')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    tab === 'corte_z'
                      ? 'bg-warm-container text-on-warm-container'
                      : 'text-light-on-surface-variant'
                  }`}
                >
                  Corte Z (Cerrar)
                </button>
              </div>
            )}

            <select
              value={formatoPrint}
              onChange={(e) => setFormatoPrint(e.target.value as 'thermal' | 'letter')}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-1 text-xs"
            >
              <option value="thermal">80mm</option>
              <option value="letter">Carta</option>
            </select>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 rounded-lg bg-light-primary px-3 py-1.5 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-light-on-surface-variant hover:bg-light-surface-container"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          className={
            esCorteZAbierto
              ? 'grid grid-cols-1 items-start gap-3 md:grid-cols-2'
              : 'space-y-3'
          }
        >
        {resumen && (
          <div
            id="cash-cut-printable"
            data-print-format={formatoPrint}
            className={`mx-auto rounded-xl bg-white p-4 text-slate-900 shadow-xl ${
              formatoPrint === 'thermal' ? 'w-full max-w-[340px] text-xs' : 'w-full text-sm'
            }`}
          >
            <div className="border-b border-dashed border-slate-300 pb-2 text-center">
              <h4 className="font-extrabold uppercase">Sonido &amp; Periquitos — Arqueo de Caja</h4>
              <p className="font-mono text-xs font-bold">
                {closedReport ? 'CORTE Z (CIERRE DEFINITIVO)' : 'CORTE X (CONSULTA PARCIAL)'}
              </p>
              <p className="text-[11px] text-slate-600">
                Cajero: {resumen.session.cashier_email}
              </p>
              <p className="text-[11px] text-slate-600">
                Apertura: {new Date(resumen.session.opened_at).toLocaleString('es-VE')}
              </p>
              {closedReport?.closed_at && (
                <p className="text-[11px] text-slate-600">
                  Cierre: {new Date(closedReport.closed_at).toLocaleString('es-VE')}
                </p>
              )}
            </div>

            <div className="my-2.5 space-y-1 border-b border-dashed border-slate-300 pb-2.5 text-[11px]">
              <div className="flex justify-between">
                <span>Ventas contado en el turno:</span>
                <strong>{resumen.salesCount}</strong>
              </div>
              <div className="flex justify-between">
                <span>Fondo Inicial (USD / VES):</span>
                <span>
                  {formatearUsd(resumen.session.opening_usd)} /{' '}
                  {formatearBs(resumen.session.opening_ves)}
                </span>
              </div>
              <div className="flex justify-between font-semibold text-slate-800">
                <span>Ajuste Redondeo (±$0.01):</span>
                <span>
                  {resumen.roundingAdjustmentTotalUsd >= 0 ? '+' : ''}
                  {resumen.roundingAdjustmentTotalUsd.toFixed(4)} USD ({resumen.roundingSalesCount}{' '}
                  op.)
                </span>
              </div>
            </div>

            <div className="my-2.5 space-y-1 border-b border-dashed border-slate-300 pb-2.5 text-[11px]">
              <p className="font-bold uppercase text-slate-700">Ingresos por Método</p>
              {Object.entries(resumen.ingresosPorMetodo).map(([metodo, info]) => (
                <div key={metodo} className="flex justify-between">
                  <span>{obtenerEtiquetaMetodoPago(metodo)}:</span>
                  <span className="font-semibold">
                    {formatearPorMoneda(info.monto, info.moneda)}
                  </span>
                </div>
              ))}
              {Object.keys(resumen.ingresosPorMetodo).length === 0 && (
                <p className="text-slate-500">Sin cobros registrados en el turno.</p>
              )}
            </div>

            <div className="space-y-1 text-[11px]">
              <p className="font-bold uppercase text-slate-700">
                Efectivo Esperado en Gaveta (Apertura + Efectivo − Gastos)
              </p>
              <div className="flex justify-between">
                <span>Efectivo USD:</span>
                <strong>{formatearUsd(resumen.esperadoEnCaja.USD)}</strong>
              </div>
              <div className="flex justify-between">
                <span>Efectivo VES:</span>
                <strong>{formatearBs(resumen.esperadoEnCaja.VES)}</strong>
              </div>

              {closedReport && (
                <div className="mt-2 border-t border-dashed border-slate-300 pt-2">
                  <p className="font-bold uppercase text-slate-700">Declarado vs Diferencia</p>
                  <div className="flex justify-between">
                    <span>Declarado USD ({formatearUsd(closedReport.declared_usd ?? 0)}):</span>
                    <strong>Dif: {formatearUsd(closedReport.diff_usd ?? 0)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Declarado VES ({formatearBs(closedReport.declared_ves ?? 0)}):</span>
                    <strong>Dif: {formatearBs(closedReport.diff_ves ?? 0)}</strong>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {esCorteZAbierto && resumen && (
          <form
            onSubmit={handleCerrarCorteZ}
            className="no-print space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 text-light-on-surface shadow-sm"
          >
            <h4 className="flex items-center gap-2 font-headline text-base font-bold text-light-secondary">
              <Lock className="h-4 w-4 text-warm-accent" />
              Declaración de Conteo Físico para Corte Z
            </h4>

            {tieneErroresCola && (
              <div className="rounded-xl border border-red-300 bg-light-error-container p-3 text-xs text-light-on-error-container">
                <p className="flex items-center gap-1.5 font-bold">
                  <AlertOctagon className="h-4 w-4" />
                  Cierre Z Bloqueado: {resumen.saludCola.erroresReales} operación(es) con error real en cola
                </p>
                <ul className="mt-1 list-disc pl-5 text-[11px]">
                  {resumen.saludCola.detalleErrores.slice(0, 3).map((d, idx) => (
                    <li key={idx}>{d}</li>
                  ))}
                </ul>
              </div>
            )}

            {!tieneErroresCola && tienePendientesCola && (
              <div className="space-y-2 rounded-xl border border-amber-300 bg-warning-container p-3 text-xs text-on-warning-container">
                <p className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-4 w-4" />
                  Advertencia Offline: hay {resumen.saludCola.pendientesNormales} operación(es) en cola pendientes por sincronizar.
                </p>
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={confirmOfflineClose}
                    onChange={(e) => setConfirmOfflineClose(e.target.checked)}
                    className="h-4 w-4 accent-light-primary"
                  />
                  Confirmo cerrar el Corte Z dejando constancia de cola pendiente offline
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                  Efectivo Físico USD
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={declUsd}
                  onChange={(e) => setDeclUsd(e.target.value)}
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                  Efectivo Físico Bs. (VES)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={declVes}
                  onChange={(e) => setDeclVes(e.target.value)}
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold"
                />
              </div>
            </div>

            <input
              type="text"
              placeholder="Notas de cierre / justificación de diferencias"
              value={closeNotes}
              onChange={(e) => setCloseNotes(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />

            {error && (
              <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={
                procesando ||
                tieneErroresCola ||
                (tienePendientesCola && !confirmOfflineClose)
              }
              className="w-full rounded-lg bg-light-secondary py-2.5 text-sm font-bold text-light-on-secondary hover:bg-light-primary disabled:cursor-not-allowed disabled:opacity-40"
            >
              {procesando ? 'Cerrando turno...' : 'Confirmar y Emitir Corte Z Definitivo'}
            </button>
          </form>
        )}
        </div>
      </div>
    </div>
  );
}
