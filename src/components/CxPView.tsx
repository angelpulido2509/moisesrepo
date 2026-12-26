import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ReceiptText,
  Undo2,
  Wallet,
} from 'lucide-react';
import { PayablePaymentModal } from '@/components/cxp/PayablePaymentModal';
import { cxpSyncService } from '@/services/cxpSyncService';
import {
  formatearUsd,
  redondear,
  resolverMonedaOperacion,
} from '@/services/currencyService';
import {
  METODOS_PAGO_CATALOGO,
  type AccountPayable,
  type Expense,
  type ExpenseCategory,
  type MetodoPago,
  type RolUsuario,
  type Supplier,
} from '@/types';

interface CxPViewProps {
  rol: RolUsuario;
  tasaBcv: number;
  ultimaSincronizacion: string | null;
}

const CATEGORIAS_GASTO: readonly { id: ExpenseCategory; label: string }[] = [
  { id: 'flete', label: 'Flete / Transporte' },
  { id: 'servicios', label: 'Servicios' },
  { id: 'nomina', label: 'Nómina' },
  { id: 'mantenimiento', label: 'Mantenimiento' },
  { id: 'impuestos', label: 'Impuestos' },
  { id: 'otros', label: 'Otros' },
] as const;

export function CxPView({ rol, tasaBcv, ultimaSincronizacion }: CxPViewProps) {
  const esAdmin = rol === 'admin';
  const [subVista, setSubVista] = useState<'cxp' | 'gastos'>(esAdmin ? 'cxp' : 'gastos');
  const [proveedores, setProveedores] = useState<Supplier[]>([]);
  const [payables, setPayables] = useState<AccountPayable[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [payableModalItem, setPayableModalItem] = useState<AccountPayable | null>(null);

  // Alta rápida CxP (admin)
  const [formAp, setFormAp] = useState({
    supplier_id: '',
    reference_number: '',
    status: 'pendiente' as 'pendiente' | 'pagado_anticipado',
    total_amount_usd: '',
    due_date: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
  });

  // Alta rápida gasto diario (admin y cajero)
  const [formGasto, setFormGasto] = useState({
    category: 'flete' as ExpenseCategory,
    description: '',
    payment_method: 'pago_movil' as MetodoPago,
    amount_original: '',
    fx_rate_applied: String(tasaBcv),
    reference_code: '',
    status: 'pendiente' as 'pendiente' | 'pagado_anticipado',
    expense_date: new Date().toISOString().slice(0, 10),
  });
  const [dupWarningCount, setDupWarningCount] = useState(0);
  const [allowDupOverride, setAllowDupOverride] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    if (navigator.onLine) {
      await cxpSyncService.refrescarCacheCxpDesdeSupabase(esAdmin);
    }
    const [sups, aps, exps] = await Promise.all([
      esAdmin ? cxpSyncService.obtenerProveedoresLocal() : Promise.resolve([]),
      esAdmin ? cxpSyncService.obtenerCxpLocal() : Promise.resolve([]),
      cxpSyncService.obtenerGastosLocal(),
    ]);
    setProveedores(sups);
    setPayables(aps);
    setExpenses(exps);
    setFormAp((prev) => ({ ...prev, supplier_id: prev.supplier_id || sups[0]?.id || '' }));
  }, [esAdmin]);

  useEffect(() => {
    void cargar();
  }, [cargar, ultimaSincronizacion]);

  useEffect(() => {
    setFormGasto((prev) => ({ ...prev, fx_rate_applied: String(tasaBcv) }));
  }, [tasaBcv]);

  useEffect(() => {
    const ref = formGasto.reference_code.trim();
    if (!ref) {
      setDupWarningCount(0);
      setAllowDupOverride(false);
      return;
    }
    void cxpSyncService.verificarReferenciaGastoDuplicada(ref).then((dups) => {
      setDupWarningCount(dups.length);
    });
  }, [formGasto.reference_code]);

  const proveedorMap = useMemo(
    () => new Map(proveedores.map((p) => [p.id, p])),
    [proveedores]
  );

  const monedaGasto = resolverMonedaOperacion(formGasto.payment_method);
  const tasaGastoNum = Number(formGasto.fx_rate_applied) > 0 ? Number(formGasto.fx_rate_applied) : tasaBcv;
  const montoGastoEqUsd = useMemo(() => {
    const raw = Number(formGasto.amount_original) || 0;
    if (monedaGasto === 'USD') return redondear(raw, 2);
    return tasaGastoNum > 0 ? redondear(raw / tasaGastoNum, 2) : 0;
  }, [monedaGasto, formGasto.amount_original, tasaGastoNum]);

  const handleCrearCxp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await cxpSyncService.crearObligacionCxp({
        supplier_id: formAp.supplier_id,
        reference_number: formAp.reference_number,
        status: formAp.status,
        currency_code: 'USD',
        fx_rate_applied: tasaBcv,
        total_amount_usd: Number(formAp.total_amount_usd),
        due_date: formAp.due_date,
      });
      setFormAp((prev) => ({ ...prev, reference_number: '', total_amount_usd: '' }));
      setFeedback('Obligación CxP registrada.');
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando CxP.');
    }
  };

  const handleCrearGasto = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (dupWarningCount > 0 && !allowDupOverride) {
      setError(
        `Hay ${dupWarningCount} gasto(s) con la misma referencia "${formGasto.reference_code}". Marca la confirmación si deseas registrarlo igualmente.`
      );
      return;
    }

    try {
      await cxpSyncService.registrarGastoDiario({
        category: formGasto.category,
        description: formGasto.description,
        payment_method: formGasto.payment_method,
        currency_code: monedaGasto,
        amount_original: Number(formGasto.amount_original),
        fx_rate_applied: tasaGastoNum,
        amount_base_eq_usd: montoGastoEqUsd,
        reference_code: formGasto.reference_code,
        status: formGasto.status,
        expense_date: formGasto.expense_date,
        allow_duplicate_ref: allowDupOverride,
      });

      setFormGasto((prev) => ({
        ...prev,
        description: '',
        amount_original: '',
        reference_code: '',
      }));
      setAllowDupOverride(false);
      setFeedback('Gasto diario registrado sin modificar inventario.');
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando gasto.');
    }
  };

  const handleAccionAdmin = async (
    targetType: 'expense' | 'payable',
    targetId: string,
    action: 'reconcile' | 'reverse'
  ) => {
    setError(null);
    try {
      await cxpSyncService.reversarOConciliarAdmin(targetType, targetId, action);
      setFeedback(
        action === 'reconcile'
          ? 'Registro marcado como conciliado.'
          : 'Registro reversado por contra-asiento.'
      );
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error ejecutando acción.');
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-warm-accent bg-warm-container text-on-warm-container">
            <CreditCard className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-headline text-2xl font-bold text-light-secondary">
              {esAdmin ? 'Cuentas por Pagar (CxP) y Gastos Diarios' : 'Gastos Diarios (Alta operativa)'}
            </h2>
            <p className="text-xs text-light-on-surface-variant">
              {esAdmin
                ? 'FX congelado en CxP · Detección de referencias duplicadas · Sin tocar inventario'
                : 'Solo registro operativo (sin reversos ni conciliación)'}
            </p>
          </div>
        </div>

        {esAdmin && (
          <div className="inline-flex rounded-lg border border-light-outline-variant bg-light-surface p-1 text-xs">
            <button
              type="button"
              onClick={() => setSubVista('cxp')}
              className={`rounded-md px-3 py-1.5 font-semibold transition-colors ${
                subVista === 'cxp'
                  ? 'border border-warm-accent bg-warm-container text-on-warm-container'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              CxP Proveedores
            </button>
            <button
              type="button"
              onClick={() => setSubVista('gastos')}
              className={`rounded-md px-3 py-1.5 font-semibold transition-colors ${
                subVista === 'gastos'
                  ? 'bg-light-secondary text-light-on-secondary'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              Gastos Diarios
            </button>
          </div>
        )}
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

      {esAdmin && subVista === 'cxp' ? (
        <div className="space-y-4">
          <form
            onSubmit={handleCrearCxp}
            className="grid grid-cols-1 gap-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs sm:grid-cols-6"
          >
            <select
              required
              value={formAp.supplier_id}
              onChange={(e) => setFormAp({ ...formAp, supplier_id: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs sm:col-span-2"
            >
              <option value="" disabled>
                Proveedor...
              </option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.document})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Ref. / Factura"
              value={formAp.reference_number}
              onChange={(e) => setFormAp({ ...formAp, reference_number: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              placeholder="Monto USD"
              value={formAp.total_amount_usd}
              onChange={(e) => setFormAp({ ...formAp, total_amount_usd: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-xs"
            />
            <select
              value={formAp.status}
              onChange={(e) =>
                setFormAp({
                  ...formAp,
                  status: e.target.value as 'pendiente' | 'pagado_anticipado',
                })
              }
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-2 text-xs"
            >
              <option value="pendiente">Pendiente</option>
              <option value="pagado_anticipado">Pagado Anticipado</option>
            </select>
            <button
              type="submit"
              disabled={proveedores.length === 0}
              className="rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary disabled:opacity-40"
            >
              Crear CxP
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-light-outline-variant bg-light-surface shadow-xs">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-light-outline-variant bg-light-surface-container text-xs uppercase text-light-on-surface-variant">
                <tr>
                  <th className="px-4 py-3">Ref.</th>
                  <th className="px-4 py-3">Proveedor</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">FX Congelado</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Saldo</th>
                  <th className="px-4 py-3 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {payables.map((ap) => {
                  const sup = proveedorMap.get(ap.supplier_id);
                  const operable =
                    ap.balance_due_usd > 0 &&
                    ap.status !== 'voided' &&
                    ap.status !== 'conciliado';
                  return (
                    <tr key={ap.id} className="hover:bg-light-surface-container/60">
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold text-light-primary">
                        {ap.reference_number}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-light-on-surface">
                        {sup?.name ?? 'Proveedor'}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="rounded-full bg-light-surface-container px-2.5 py-0.5 text-[11px] font-semibold capitalize text-light-on-surface-variant">
                          {ap.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs text-light-on-surface-variant">
                        {ap.currency_code} · {Number(ap.fx_rate_applied).toFixed(2)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-light-secondary">
                        {formatearUsd(ap.total_amount_usd)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-on-warm-container">
                        {formatearUsd(ap.balance_due_usd)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-center gap-1.5">
                          {operable && (
                            <button
                              type="button"
                              onClick={() => setPayableModalItem(ap)}
                              className="inline-flex items-center gap-1 rounded-lg bg-success-container px-2 py-1 text-[11px] font-semibold text-on-success-container hover:opacity-85"
                            >
                              <Wallet className="h-3 w-3" /> Abonar
                            </button>
                          )}
                          {ap.status !== 'conciliado' && ap.status !== 'voided' && (
                            <button
                              type="button"
                              onClick={() => void handleAccionAdmin('payable', ap.id, 'reconcile')}
                              className="rounded-lg bg-light-primary-container p-1 text-light-on-primary-container hover:opacity-85"
                              title="Conciliar"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {ap.status !== 'voided' && (
                            <button
                              type="button"
                              onClick={() => void handleAccionAdmin('payable', ap.id, 'reverse')}
                              className="rounded-lg bg-light-error-container p-1 text-light-on-error-container hover:opacity-85"
                              title="Reversar / Anular"
                            >
                              <Undo2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {payables.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-light-on-surface-variant">
                      No hay cuentas por pagar registradas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handleCrearGasto}
            className="space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <select
                value={formGasto.category}
                onChange={(e) =>
                  setFormGasto({
                    ...formGasto,
                    category: e.target.value as ExpenseCategory,
                  })
                }
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
              >
                {CATEGORIAS_GASTO.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>

              <input
                type="text"
                required
                placeholder="Descripción del gasto / transferencia"
                value={formGasto.description}
                onChange={(e) => setFormGasto({ ...formGasto, description: e.target.value })}
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs sm:col-span-2"
              />

              <input
                type="date"
                value={formGasto.expense_date}
                onChange={(e) => setFormGasto({ ...formGasto, expense_date: e.target.value })}
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
              <select
                value={formGasto.payment_method}
                onChange={(e) =>
                  setFormGasto({
                    ...formGasto,
                    payment_method: e.target.value as MetodoPago,
                  })
                }
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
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
                required
                placeholder={`Monto (${monedaGasto})`}
                value={formGasto.amount_original}
                onChange={(e) =>
                  setFormGasto({ ...formGasto, amount_original: e.target.value })
                }
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-xs"
              />

              <input
                type="number"
                step="0.01"
                min="0.01"
                value={formGasto.fx_rate_applied}
                onChange={(e) =>
                  setFormGasto({ ...formGasto, fx_rate_applied: e.target.value })
                }
                className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-xs"
                title="Tasa FX del movimiento"
              />

              <input
                type="text"
                placeholder="Referencia (control duplicados)"
                value={formGasto.reference_code}
                onChange={(e) =>
                  setFormGasto({ ...formGasto, reference_code: e.target.value })
                }
                className={`rounded-lg border bg-light-surface-container px-3 py-2 text-xs ${
                  dupWarningCount > 0 ? 'border-warning' : 'border-light-outline-variant'
                }`}
              />

              <button
                type="submit"
                className="rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
              >
                Registrar ({formatearUsd(montoGastoEqUsd)})
              </button>
            </div>

            {dupWarningCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-warning-container px-3 py-2 text-xs text-on-warning-container">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-warning" />
                  Advertencia: ya existe {dupWarningCount} gasto(s) activo(s) con la referencia{' '}
                  <strong>{formGasto.reference_code}</strong>.
                </span>
                <label className="flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={allowDupOverride}
                    onChange={(e) => setAllowDupOverride(e.target.checked)}
                    className="accent-light-primary"
                  />
                  Confirmar duplicado intencional
                </label>
              </div>
            )}
          </form>

          <div className="overflow-x-auto rounded-xl border border-light-outline-variant bg-light-surface shadow-xs">
            <div className="flex items-center gap-2 border-b border-light-outline-variant bg-light-surface-container px-4 py-3 font-headline text-sm font-bold text-light-secondary">
              <ReceiptText className="h-4 w-4 text-light-primary" />
              Gastos Diarios Registrados
            </div>
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-light-outline-variant bg-light-surface-container text-xs uppercase text-light-on-surface-variant">
                <tr>
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Categoría / Descripción</th>
                  <th className="px-4 py-2.5">Ref.</th>
                  <th className="px-4 py-2.5 text-right">Equiv. USD</th>
                  <th className="px-4 py-2.5">Estado</th>
                  {esAdmin && <th className="px-4 py-2.5 text-center">Admin</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {expenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-light-surface-container/60">
                    <td className="px-4 py-2.5 font-mono text-xs text-light-on-surface-variant">
                      {ex.expense_date}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="mr-1.5 rounded bg-light-primary-container px-1.5 py-0.5 text-[10px] font-semibold uppercase text-light-on-primary-container">
                        {ex.category}
                      </span>
                      {ex.description}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-light-on-surface-variant">
                      {ex.reference_code || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-success">
                      {formatearUsd(ex.amount_base_eq_usd)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-full bg-light-surface-container px-2 py-0.5 text-[11px] font-semibold capitalize text-light-on-surface-variant">
                        {ex.status.replace('_', ' ')}
                      </span>
                    </td>
                    {esAdmin && (
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-center gap-1.5">
                          {ex.status !== 'conciliado' && ex.status !== 'reversed' && (
                            <button
                              type="button"
                              onClick={() => void handleAccionAdmin('expense', ex.id, 'reconcile')}
                              className="rounded-lg bg-light-primary-container p-1 text-light-on-primary-container hover:opacity-85"
                              title="Conciliar gasto"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {ex.status !== 'reversed' && (
                            <button
                              type="button"
                              onClick={() => void handleAccionAdmin('expense', ex.id, 'reverse')}
                              className="rounded-lg bg-light-error-container p-1 text-light-on-error-container hover:opacity-85"
                              title="Reversar gasto"
                            >
                              <Undo2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {expenses.length === 0 && (
                  <tr>
                    <td
                      colSpan={esAdmin ? 6 : 5}
                      className="px-4 py-8 text-center text-light-on-surface-variant"
                    >
                      Sin gastos diarios registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {esAdmin && (
        <PayablePaymentModal
          open={Boolean(payableModalItem)}
          payable={payableModalItem}
          supplierName={
            payableModalItem
              ? proveedorMap.get(payableModalItem.supplier_id)?.name ?? 'Proveedor'
              : ''
          }
          tasaBcv={tasaBcv}
          onClose={() => setPayableModalItem(null)}
          onSaved={async (msg) => {
            setFeedback(msg);
            await cargar();
          }}
        />
      )}
    </section>
  );
}
