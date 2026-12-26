import { useEffect, useMemo, useState } from 'react';
import { Layers, Lock, Plus, Trash2, X } from 'lucide-react';
import {
  calcularTotalesOperacion,
  convertirMontoOriginalAUsd,
  formatearBs,
  formatearPorMoneda,
  formatearUsd,
  obtenerMargenVesPct,
  redondear,
  resolverMonedaOperacion,
  validarPagosMixtos,
} from '@/services/currencyService';
import {
  METODOS_PAGO_CATALOGO,
  type MetodoPago,
  type MetodoPagoSimple,
  type SalePaymentLine,
} from '@/types';

interface PaymentModalProps {
  open: boolean;
  subtotalUsd: number;
  tasaBcv: number;
  clienteNombre: string;
  clienteDocumento: string;
  onClose: () => void;
  onConfirm: (datos: {
    cliente_nombre: string;
    cliente_documento: string;
    metodo_pago: MetodoPago;
    margen_ves_pct: number;
    rounding_adjustment_usd: number;
    pagos: SalePaymentLine[];
  }) => Promise<void>;
}

export function PaymentModal({
  open,
  subtotalUsd,
  tasaBcv,
  clienteNombre,
  clienteDocumento,
  onClose,
  onConfirm,
}: PaymentModalProps) {
  const [modoMixto, setModoMixto] = useState(false);
  const [metodoSimple, setMetodoSimple] = useState<MetodoPagoSimple>('pago_movil');

  const [lineasMixtas, setLineasMixtas] = useState<SalePaymentLine[]>([]);
  const [nuevoMetodo, setNuevoMetodo] = useState<MetodoPagoSimple>('cash_usd');
  const [nuevoMonto, setNuevoMonto] = useState<string>('');
  const [nuevaRef, setNuevaRef] = useState<string>('');

  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const margenVesPct = obtenerMargenVesPct();

  useEffect(() => {
    if (!open) return;
    setLineasMixtas([]);
    setNuevoMonto('');
    setNuevaRef('');
    setError(null);
  }, [open]);

  const metodoEfectivo: MetodoPago = modoMixto ? 'mixto' : metodoSimple;

  const calculo = useMemo(
    () =>
      calcularTotalesOperacion({
        subtotalUsd,
        metodoPago: metodoEfectivo,
        tasaBcv,
        margenVesPct,
      }),
    [subtotalUsd, metodoEfectivo, tasaBcv, margenVesPct]
  );

  const validacionMixto = useMemo(
    () =>
      validarPagosMixtos({
        totalUsdObjetivo: calculo.totalUsd,
        lineas: lineasMixtas,
      }),
    [calculo.totalUsd, lineasMixtas]
  );

  if (!open) return null;

  const metodosVes = METODOS_PAGO_CATALOGO.filter((m) => m.moneda === 'VES');
  const metodosUsd = METODOS_PAGO_CATALOGO.filter((m) => m.moneda === 'USD');

  const monedaNuevoMetodo = resolverMonedaOperacion(nuevoMetodo);
  const fxNuevoMetodo = monedaNuevoMetodo === 'VES' ? tasaBcv : 1;

  const restanteUsd = Math.max(
    0,
    redondear(
      calculo.totalUsd - lineasMixtas.reduce((acc, l) => acc + l.amount_usd_eq, 0),
      4
    )
  );

  const autocompletarRestante = () => {
    if (restanteUsd <= 0) return;
    if (monedaNuevoMetodo === 'USD') {
      setNuevoMonto(redondear(restanteUsd, 2).toFixed(2));
    } else {
      setNuevoMonto(redondear(restanteUsd * tasaBcv, 2).toFixed(2));
    }
  };

  const agregarFraccionMixta = () => {
    const montoOrig = Number(nuevoMonto);
    if (!Number.isFinite(montoOrig) || montoOrig <= 0) return;

    const eqUsd = convertirMontoOriginalAUsd(montoOrig, monedaNuevoMetodo, fxNuevoMetodo);
    const linea: SalePaymentLine = {
      id: crypto.randomUUID(),
      payment_method: nuevoMetodo,
      currency_code: monedaNuevoMetodo,
      amount_original: redondear(montoOrig, 2),
      fx_rate_applied: fxNuevoMetodo,
      amount_usd_eq: eqUsd,
      reference_code: nuevaRef.trim() || undefined,
    };

    setLineasMixtas((prev) => [...prev, linea]);
    setNuevoMonto('');
    setNuevaRef('');
  };

  const handleConfirmar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (modoMixto && !validacionMixto.valido) {
      setError(validacionMixto.mensaje ?? 'Las líneas del pago mixto no cuadran con el total.');
      return;
    }

    const pagos: SalePaymentLine[] = modoMixto
      ? lineasMixtas
      : [
          {
            id: crypto.randomUUID(),
            payment_method: metodoSimple,
            currency_code: calculo.monedaOperacion,
            amount_original: calculo.montoLiquidar,
            fx_rate_applied: calculo.monedaOperacion === 'VES' ? tasaBcv : 1,
            amount_usd_eq: calculo.totalUsd,
          },
        ];

    setProcesando(true);
    try {
      await onConfirm({
        cliente_nombre: clienteNombre.trim() || 'Consumidor Final',
        cliente_documento: clienteDocumento.trim(),
        metodo_pago: metodoEfectivo,
        margen_ves_pct: modoMixto ? 0 : margenVesPct,
        rounding_adjustment_usd: modoMixto ? validacionMixto.ajusteRedondeoUsd : 0,
        pagos,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el cobro.');
    } finally {
      setProcesando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={handleConfirmar}
        className="my-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-light-outline-variant bg-light-surface text-light-on-surface shadow-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant bg-light-surface px-6 py-4">
          <div>
            <h3 className="font-headline text-xl font-bold text-light-secondary">
              Liquidación Contado (USD / VES)
            </h3>
            <p className="text-xs text-light-on-surface-variant">
              Cliente: <strong className="text-light-on-surface">{clienteNombre.trim() || 'Consumidor Final'}</strong>
              {clienteDocumento.trim() ? ` · ${clienteDocumento.trim()}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setModoMixto((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                modoMixto
                  ? 'border-warm-accent bg-warm-container text-on-warm-container'
                  : 'border-light-outline-variant bg-light-surface-container text-light-on-surface-variant hover:border-light-primary hover:text-light-on-surface'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              {modoMixto ? 'Pago Mixto Activo' : 'Activar Pago Mixto'}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="space-y-4 bg-light-surface-container p-6">
          <div className="flex items-center justify-between rounded-xl border border-light-outline-variant bg-light-surface px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-1.5 text-light-on-surface-variant">
              <Lock className="h-3.5 w-3.5 text-light-primary" />
              Tasa BCV vigente: <strong className="font-mono text-light-secondary">Bs. {tasaBcv.toFixed(2)}</strong>
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                modoMixto || calculo.monedaOperacion === 'USD'
                  ? 'border-emerald-300 bg-success-container text-on-success-container'
                  : 'border-accent bg-light-primary-container text-light-on-primary-container'
              }`}
            >
              {modoMixto ? 'MIXTO (USD + VES)' : calculo.monedaOperacion}
            </span>
          </div>

          {!modoMixto ? (
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-light-outline-variant bg-light-surface p-4 md:grid-cols-2">
              <div>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-light-secondary">
                  Bolívares (VES
                  {margenVesPct > 0 ? ` · +${margenVesPct}% incremento Bs.` : ''})
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {metodosVes.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMetodoSimple(m.id)}
                      className={`rounded-lg border px-2 py-2.5 text-xs font-semibold transition ${
                        metodoSimple === m.id
                          ? 'border-light-primary bg-light-primary-container text-light-on-primary-container ring-1 ring-light-primary'
                          : 'border-light-outline-variant bg-light-surface text-light-on-surface hover:border-light-primary'
                      }`}
                    >
                      {m.etiqueta}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-on-success-container">
                  Divisas (USD · Precio de lista)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {metodosUsd.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMetodoSimple(m.id)}
                      className={`rounded-lg border px-2 py-2.5 text-xs font-semibold transition ${
                        metodoSimple === m.id
                          ? 'border-emerald-500 bg-success-container text-on-success-container ring-1 ring-emerald-500'
                          : 'border-light-outline-variant bg-light-surface text-light-on-surface hover:border-light-primary'
                      }`}
                    >
                      {m.etiqueta}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-light-secondary">
                  Fracciones del Pago Mixto (Objetivo: {formatearUsd(calculo.totalUsd)})
                </span>
                <button
                  type="button"
                  onClick={autocompletarRestante}
                  className="font-semibold text-light-primary underline hover:text-light-secondary"
                >
                  Cargar saldo restante ({formatearUsd(restanteUsd)})
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <select
                  value={nuevoMetodo}
                  onChange={(e) => setNuevoMetodo(e.target.value as MetodoPagoSimple)}
                  className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 text-xs sm:col-span-5"
                >
                  {METODOS_PAGO_CATALOGO.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.etiqueta} ({m.moneda})
                    </option>
                  ))}
                </select>

                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder={`Monto (${monedaNuevoMetodo})`}
                  value={nuevoMonto}
                  onChange={(e) => setNuevoMonto(e.target.value)}
                  className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 font-mono text-xs font-bold sm:col-span-3"
                />

                <input
                  type="text"
                  placeholder="Ref."
                  value={nuevaRef}
                  onChange={(e) => setNuevaRef(e.target.value)}
                  className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 text-xs sm:col-span-2"
                />

                <button
                  type="button"
                  onClick={agregarFraccionMixta}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-light-primary px-2.5 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary sm:col-span-2"
                >
                  <Plus className="h-3.5 w-3.5" /> Añadir
                </button>
              </div>

              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {lineasMixtas.map((l) => {
                  const meta = METODOS_PAGO_CATALOGO.find((m) => m.id === l.payment_method);
                  return (
                    <div
                      key={l.id}
                      className="flex items-center justify-between rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-1.5 text-xs"
                    >
                      <span>
                        <strong>{meta?.etiqueta}</strong>:{' '}
                        {formatearPorMoneda(l.amount_original, l.currency_code)}
                        {l.reference_code ? ` (${l.reference_code})` : ''}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-success tabular-nums">
                          ≈ {formatearUsd(l.amount_usd_eq)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setLineasMixtas((prev) => prev.filter((x) => x.id !== l.id))
                          }
                          className="text-light-on-surface-variant hover:text-light-error"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between border-t border-light-outline-variant pt-2 text-xs">
                <span>
                  Cubierto: <strong className="font-mono">{formatearUsd(validacionMixto.sumaUsdEq)}</strong>
                </span>
                {validacionMixto.valido && Math.abs(validacionMixto.ajusteRedondeoUsd) > 0 && (
                  <span className="rounded-full border border-warm-accent bg-warm-container px-2.5 py-0.5 font-mono text-[11px] font-semibold text-on-warm-container">
                    Ajuste redondeo corte X/Z: {validacionMixto.ajusteRedondeoUsd > 0 ? '+' : ''}
                    {validacionMixto.ajusteRedondeoUsd.toFixed(4)} USD
                  </span>
                )}
                {!validacionMixto.valido && validacionMixto.mensaje && (
                  <span className="font-semibold text-warning">{validacionMixto.mensaje}</span>
                )}
              </div>
            </div>
          )}

          {/* Tarjetas de equivalencia en USD y VES */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div
              className={`rounded-xl border p-4 transition ${
                !modoMixto && calculo.monedaOperacion === 'VES'
                  ? 'border-light-primary bg-light-primary-container ring-2 ring-accent/50'
                  : 'border-light-outline-variant bg-light-surface'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-light-on-surface-variant">
                  Bolívares (VES · BCV)
                </span>
                {!modoMixto && calculo.monedaOperacion === 'VES' && (
                  <span className="rounded-full bg-light-primary px-2 py-0.5 text-[10px] font-bold text-light-on-primary">
                    COBRAR
                  </span>
                )}
              </div>
              <p className="mt-1.5 font-mono text-2xl font-bold text-light-secondary tabular-nums">
                {formatearBs(calculo.totalBs)}
              </p>
              {calculo.recargoUsd > 0 && (
                <p className="mt-0.5 text-[11px] font-medium text-light-on-surface-variant">
                  Incluye +{calculo.margenVesAplicadoPct}% recargo Bs. ({formatearUsd(calculo.recargoUsd)})
                </p>
              )}
            </div>

            <div
              className={`rounded-xl border p-4 transition ${
                modoMixto || calculo.monedaOperacion === 'USD'
                  ? 'border-emerald-400 bg-success-container ring-2 ring-emerald-300'
                  : 'border-light-outline-variant bg-light-surface'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-light-on-surface-variant">
                  Divisas (USD)
                </span>
                {(modoMixto || calculo.monedaOperacion === 'USD') && (
                  <span className="rounded-full bg-success px-2 py-0.5 text-[10px] font-bold text-on-success">
                    COBRAR
                  </span>
                )}
              </div>
              <p className="mt-1.5 font-mono text-2xl font-bold text-on-success-container tabular-nums">
                {formatearUsd(calculo.totalUsd)}
              </p>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={procesando || (modoMixto && !validacionMixto.valido)}
            className="w-full rounded-lg bg-light-primary py-3 text-sm font-bold text-light-on-primary transition-colors hover:bg-light-secondary disabled:opacity-45"
          >
            {procesando
              ? 'Registrando venta...'
              : modoMixto
                ? `Confirmar Pago Mixto (${formatearUsd(validacionMixto.sumaUsdEq)})`
                : `Confirmar Pago en ${calculo.monedaOperacion} (${formatearPorMoneda(
                    calculo.montoLiquidar,
                    calculo.monedaOperacion
                  )})`}
          </button>
        </div>
      </form>
    </div>
  );
}
