import { useMemo, useState } from 'react';
import { Lock, Wallet, X } from 'lucide-react';
import { cxpSyncService } from '@/services/cxpSyncService';
import {
  formatearUsd,
  redondear,
  resolverMonedaOperacion,
} from '@/services/currencyService';
import {
  METODOS_PAGO_CATALOGO,
  type AccountPayable,
  type MetodoPago,
} from '@/types';

interface PayablePaymentModalProps {
  open: boolean;
  payable: AccountPayable | null;
  supplierName: string;
  tasaBcv: number;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void>;
}

export function PayablePaymentModal({
  open,
  payable,
  supplierName,
  tasaBcv,
  onClose,
  onSaved,
}: PayablePaymentModalProps) {
  const [metodoPago, setMetodoPago] = useState<MetodoPago>('pago_movil');
  const [tasaMov, setTasaMov] = useState(String(tasaBcv));
  const [amountPaid, setAmountPaid] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const moneda = resolverMonedaOperacion(metodoPago);
  const tasaNum = Number(tasaMov) > 0 ? Number(tasaMov) : tasaBcv;
  const amountNum = Number(amountPaid) > 0 ? Number(amountPaid) : 0;

  const eqUsd = useMemo(() => {
    if (moneda === 'USD') return redondear(amountNum, 2);
    return tasaNum > 0 ? redondear(amountNum / tasaNum, 2) : 0;
  }, [moneda, amountNum, tasaNum]);

  if (!open || !payable) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (eqUsd <= 0) {
      setError('Ingresa un monto válido mayor a 0.');
      return;
    }
    if (eqUsd > payable.balance_due_usd) {
      setError(
        `El equivalente (${formatearUsd(eqUsd)}) supera el saldo pendiente (${formatearUsd(payable.balance_due_usd)}).`
      );
      return;
    }

    setGuardando(true);
    try {
      await cxpSyncService.registrarAbonoProveedor({
        payable_id: payable.id,
        payment_method: metodoPago,
        currency_code: moneda,
        amount_paid: amountNum,
        fx_rate_applied: tasaNum,
        amount_base_eq_usd: eqUsd,
        reference_code: referenceCode,
      });

      await onSaved(`Abono de ${formatearUsd(eqUsd)} aplicado a ${payable.reference_number}.`);
      setAmountPaid('');
      setReferenceCode('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando pago a proveedor.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-light-outline-variant bg-light-surface p-6 text-light-on-surface shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-light-outline-variant pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-success-container text-on-success-container">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-headline text-lg font-bold text-light-secondary">
                Abonar a Proveedor (CxP)
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                {supplierName} · Ref: {payable.reference_number}
              </p>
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
          <div className="flex items-center justify-between rounded-xl border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs">
            <span className="font-mono text-light-on-surface-variant">
              FX congelado CxP: Bs. {Number(payable.fx_rate_applied).toFixed(2)}
            </span>
            <span className="font-mono font-bold text-on-warm-container">
              Saldo: {formatearUsd(payable.balance_due_usd)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
                <span>Método</span>
                <span className="inline-flex items-center gap-1 font-mono text-light-primary">
                  <Lock className="h-3 w-3" /> {moneda}
                </span>
              </label>
              <select
                value={metodoPago}
                onChange={(e) => setMetodoPago(e.target.value as MetodoPago)}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 text-xs"
              >
                {METODOS_PAGO_CATALOGO.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.etiqueta} ({m.moneda})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Tasa FX Mov.
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={tasaMov}
                onChange={(e) => setTasaMov(e.target.value)}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Monto ({moneda})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Referencia
              </label>
              <input
                type="text"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="TRF-00123"
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="rounded-xl border border-emerald-300 bg-success-container px-3 py-2 text-xs text-on-success-container">
            Equivalente a descontar de CxP:{' '}
            <strong className="font-mono text-sm">{formatearUsd(eqUsd)}</strong>
          </div>

          {error && (
            <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
              {error}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={guardando}
          className="mt-4 w-full rounded-lg bg-light-primary py-2.5 text-sm font-bold text-light-on-primary hover:bg-light-secondary disabled:opacity-50"
        >
          {guardando ? 'Aplicando...' : 'Aplicar Pago'}
        </button>
      </form>
    </div>
  );
}
