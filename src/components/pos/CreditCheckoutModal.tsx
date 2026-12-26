import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calendar, FileCheck2, UserPlus, X } from 'lucide-react';
import { CustomerSearchSelect } from '@/components/common/CustomerSearchSelect';
import {
  calcularTotalFacturaCredito,
  convertirUsdABs,
  formatearBs,
  formatearUsd,
  obtenerMargenVesPct,
} from '@/services/currencyService';
import { cxcSyncService } from '@/services/cxcSyncService';
import type {
  Customer,
  CustomerPriceTier,
  MonedaOperacion,
} from '@/types';

interface CreditCheckoutModalProps {
  open: boolean;
  subtotalUsd: number;
  tasaBcv: number;
  onClose: () => void;
  onConfirm: (datos: {
    customer: Customer;
    credit_days: number;
    due_date: string;
    payment_currency_mode: MonedaOperacion;
    ves_surcharge_pct: number;
    notes: string;
  }) => Promise<void>;
}

export function CreditCheckoutModal({
  open,
  subtotalUsd,
  tasaBcv,
  onClose,
  onConfirm,
}: CreditCheckoutModalProps) {
  const [clientes, setClientes] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [deudaActualCliente, setDeudaActualCliente] = useState(0);

  const [creditDays, setCreditDays] = useState<number>(15);
  const [paymentMode, setPaymentMode] = useState<MonedaOperacion>('USD');
  const [notes, setNotes] = useState('');

  // Alta rápida de cliente dentro del modal
  const [mostrarNuevoCliente, setMostrarNuevoCliente] = useState(false);
  const [nuevoDoc, setNuevoDoc] = useState('');
  const [nuevoNombre, setNuevoNombre] = useState('');
  const [nuevoTel, setNuevoTel] = useState('');
  const [nuevoLimite, setNuevoLimite] = useState('500');
  const [nuevoTier, setNuevoTier] = useState<CustomerPriceTier>('natural');

  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const margenVesPct = obtenerMargenVesPct();

  useEffect(() => {
    if (!open) return;
    setError(null);
    setMostrarNuevoCliente(false);
    void cxcSyncService.obtenerClientesLocal().then((lista) => {
      setClientes(lista);
      if (lista[0] && !customerId) {
        setCustomerId(lista[0].id);
      }
    });
  }, [open, customerId]);

  const clienteSeleccionado = useMemo(
    () => clientes.find((c) => c.id === customerId) ?? null,
    [clientes, customerId]
  );

  useEffect(() => {
    if (!open || !customerId) {
      setDeudaActualCliente(0);
      return;
    }
    void cxcSyncService.obtenerEstadoCuentaPorFactura(customerId).then((rows) => {
      const saldo = rows
        .filter((r) => r.status !== 'voided')
        .reduce((acc, r) => acc + r.balance_due, 0);
      setDeudaActualCliente(saldo);
    });
  }, [open, customerId]);

  const calculoCredito = useMemo(
    () =>
      calcularTotalFacturaCredito({
        subtotalUsd,
        paymentCurrencyMode: paymentMode,
        margenVesPct,
      }),
    [subtotalUsd, paymentMode, margenVesPct]
  );

  const dueDateIso = useMemo(() => {
    const dias = Math.max(1, creditDays);
    return new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
  }, [creditDays]);

  if (!open) return null;

  const nuevaDeudaProyectada = deudaActualCliente + calculoCredito.totalOriginalUsd;
  const excedeLimite =
    Boolean(clienteSeleccionado) &&
    (clienteSeleccionado?.credit_limit_usd ?? 0) > 0 &&
    nuevaDeudaProyectada > (clienteSeleccionado?.credit_limit_usd ?? 0);

  const handleCrearClienteRapido = async () => {
    if (!nuevoDoc.trim() || !nuevoNombre.trim()) {
      setError('Documento y nombre son obligatorios para crear el cliente.');
      return;
    }
    setError(null);
    try {
      const creado = await cxcSyncService.crearCliente({
        document: nuevoDoc,
        name: nuevoNombre,
        phone: nuevoTel,
        price_tier: nuevoTier,
        credit_limit_usd: Number(nuevoLimite) || 0,
      });
      const actualizados = await cxcSyncService.obtenerClientesLocal();
      setClientes(actualizados);
      setCustomerId(creado.id);
      setMostrarNuevoCliente(false);
      setNuevoDoc('');
      setNuevoNombre('');
      setNuevoTel('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el cliente.');
    }
  };

  const handleEmitir = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!clienteSeleccionado) {
      setError('Selecciona o crea un cliente para emitir la factura a crédito.');
      return;
    }

    setProcesando(true);
    try {
      await onConfirm({
        customer: clienteSeleccionado,
        credit_days: Math.max(1, creditDays),
        due_date: dueDateIso,
        payment_currency_mode: paymentMode,
        ves_surcharge_pct: calculoCredito.vesSurchargePct,
        notes,
      });
      setNotes('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error emitiendo factura a crédito.');
    } finally {
      setProcesando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={handleEmitir}
        className="my-auto w-full max-w-lg rounded-2xl border border-light-outline-variant bg-light-surface p-6 text-light-on-surface shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-light-outline-variant pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-warm-accent bg-warm-container text-on-warm-container">
              <FileCheck2 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-headline text-lg font-bold text-light-secondary">
                Emitir Factura a Crédito (CxC)
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                Se envía directo a Cuentas por Cobrar con tasa BCV congelada
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          {/* Cliente */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-semibold text-light-on-surface-variant">
                Cliente (obligatorio)
              </label>
              <button
                type="button"
                onClick={() => setMostrarNuevoCliente((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-light-primary hover:text-light-secondary"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {mostrarNuevoCliente ? 'Cancelar alta' : 'Nuevo Cliente'}
              </button>
            </div>

            {!mostrarNuevoCliente ? (
              <CustomerSearchSelect
                clientes={clientes}
                selectedId={customerId}
                showLimit
                placeholder="Buscar cliente por razón social o RIF/Cédula..."
                onSelect={(c) => setCustomerId(c?.id ?? '')}
              />
            ) : (
              <div className="space-y-2 rounded-xl border border-light-outline-variant bg-light-surface-container p-3">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="RIF / Cédula"
                    value={nuevoDoc}
                    onChange={(e) => setNuevoDoc(e.target.value)}
                    className="rounded-lg border border-light-outline-variant bg-light-surface px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Nombre, Cliente o Instalador"
                    value={nuevoNombre}
                    onChange={(e) => setNuevoNombre(e.target.value)}
                    className="rounded-lg border border-light-outline-variant bg-light-surface px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Teléfono"
                    value={nuevoTel}
                    onChange={(e) => setNuevoTel(e.target.value)}
                    className="rounded-lg border border-light-outline-variant bg-light-surface px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={nuevoTier}
                    onChange={(e) => setNuevoTier(e.target.value as CustomerPriceTier)}
                    className="rounded-lg border border-light-outline-variant bg-light-surface px-2 py-1.5 text-xs"
                  >
                    <option value="natural">Natural</option>
                    <option value="mecanico">Mecánico</option>
                    <option value="mayorista">Mayorista</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    placeholder="Límite USD"
                    value={nuevoLimite}
                    onChange={(e) => setNuevoLimite(e.target.value)}
                    className="rounded-lg border border-light-outline-variant bg-light-surface px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleCrearClienteRapido()}
                  className="w-full rounded-lg bg-light-primary py-1.5 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
                >
                  Guardar Cliente y Seleccionar
                </button>
              </div>
            )}
          </div>

          {/* Advertencia de límite de crédito (no bloquea) */}
          {excedeLimite && clienteSeleccionado && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-warning-container p-3 text-xs text-on-warning-container">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div>
                <strong>Advertencia de límite de crédito:</strong> deuda actual{' '}
                {formatearUsd(deudaActualCliente)} + factura{' '}
                {formatearUsd(calculoCredito.totalOriginalUsd)} ={' '}
                <strong>{formatearUsd(nuevaDeudaProyectada)}</strong> supera el límite asignado (
                {formatearUsd(clienteSeleccionado.credit_limit_usd)}). Puedes continuar bajo tu
                autorización.
              </div>
            </div>
          )}

          {/* Días de crédito */}
          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-light-primary" />
                Días de Crédito
              </span>
              <span className="font-mono text-light-on-surface">Vence: {dueDateIso}</span>
            </label>
            <div className="grid grid-cols-4 gap-2">
              {[7, 15, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setCreditDays(d)}
                  className={`rounded-lg border py-2 text-xs font-bold transition ${
                    creditDays === d
                      ? 'border-light-primary bg-light-primary-container text-light-on-primary-container'
                      : 'border-light-outline-variant bg-light-surface text-light-on-surface-variant hover:border-light-primary'
                  }`}
                >
                  {d} días
                </button>
              ))}
              <input
                type="number"
                min="1"
                value={creditDays}
                onChange={(e) => setCreditDays(Math.max(1, Number(e.target.value) || 1))}
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 text-center font-mono text-xs font-bold"
                title="Días personalizados"
              />
            </div>
          </div>

          {/* Modo de pago futuro: Divisas vs Bolívares */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-light-on-surface-variant">
              Modo de Pago Futuro (congela el total de la factura)
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPaymentMode('USD')}
                className={`rounded-xl border p-3 text-left transition ${
                  paymentMode === 'USD'
                    ? 'border-emerald-400 bg-success-container ring-1 ring-emerald-400'
                    : 'border-light-outline-variant bg-light-surface hover:border-light-primary'
                }`}
              >
                <p className="text-xs font-bold text-on-success-container">Divisas (USD)</p>
                <p className="mt-0.5 text-[11px] text-light-on-surface-variant">
                  Precio de lista sin recargo
                </p>
                <p className="mt-1.5 font-mono text-base font-extrabold text-success tabular-nums">
                  {formatearUsd(subtotalUsd)}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMode('VES')}
                className={`rounded-xl border p-3 text-left transition ${
                  paymentMode === 'VES'
                    ? 'border-warm-accent bg-warm-container ring-1 ring-warm-accent'
                    : 'border-light-outline-variant bg-light-surface hover:border-light-primary'
                }`}
              >
                <p className="text-xs font-bold text-on-warm-container">
                  Bolívares (VES {margenVesPct > 0 ? `+${margenVesPct}%` : ''})
                </p>
                <p className="mt-0.5 text-[11px] text-light-on-surface-variant">
                  Incremento Bs. aplicado al total
                </p>
                <p className="mt-1.5 font-mono text-base font-extrabold text-light-secondary tabular-nums">
                  {formatearUsd(
                    calcularTotalFacturaCredito({
                      subtotalUsd,
                      paymentCurrencyMode: 'VES',
                      margenVesPct,
                    }).totalOriginalUsd
                  )}
                </p>
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-light-outline-variant bg-light-surface-container p-3 text-xs">
            <div className="flex justify-between">
              <span className="text-light-on-surface-variant">Total Congelado de Factura:</span>
              <strong className="font-mono text-sm text-light-secondary tabular-nums">
                {formatearUsd(calculoCredito.totalOriginalUsd)}
              </strong>
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-light-on-surface-variant">
              <span>Referencia BCV ({tasaBcv.toFixed(2)}):</span>
              <span className="font-mono tabular-nums">
                {formatearBs(convertirUsdABs(calculoCredito.totalOriginalUsd, tasaBcv))}
              </span>
            </div>
          </div>

          <input
            type="text"
            placeholder="Notas de la factura a crédito (opcional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs focus:border-light-primary focus:bg-light-surface focus:outline-none"
          />

          {error && (
            <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
              {error}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={procesando || !clienteSeleccionado}
          className="mt-5 w-full rounded-lg bg-light-primary py-3 text-sm font-bold text-light-on-primary transition-colors hover:bg-light-secondary disabled:opacity-45"
        >
          {procesando
            ? 'Emitiendo factura...'
            : `Emitir Factura a Crédito (${formatearUsd(calculoCredito.totalOriginalUsd)})`}
        </button>
      </form>
    </div>
  );
}
