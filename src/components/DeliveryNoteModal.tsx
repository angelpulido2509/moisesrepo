import { useState } from 'react';
import { Printer, Receipt, X } from 'lucide-react';
import { obtenerPerfilEmpresa } from '@/services/companyProfileService';
import {
  formatearBs,
  formatearPorMoneda,
  formatearUsd,
  obtenerEtiquetaMetodoPago,
} from '@/services/currencyService';
import type { VentaConDetalles } from '@/types';

export interface VentaNotaExtendida extends VentaConDetalles {
  es_credito?: boolean;
  credit_days?: number;
  due_date?: string;
  payment_currency_mode?: 'USD' | 'VES';
  ves_surcharge_pct?: number;
  invoice_number_ref?: string;
}

interface DeliveryNoteModalProps {
  venta: VentaNotaExtendida | null;
  onClose: () => void;
}

export function DeliveryNoteModal({ venta, onClose }: DeliveryNoteModalProps) {
  const [formatoImpresion, setFormatoImpresion] = useState<'thermal' | 'letter'>('thermal');

  if (!venta) return null;

  const empresa = obtenerPerfilEmpresa();

  const correlativo = venta.invoice_number_ref
    ? venta.invoice_number_ref
    : venta.numero_nota
      ? `N° ${String(venta.numero_nota).padStart(6, '0')}`
      : `OFFLINE-${venta.id.slice(0, 8).toUpperCase()}`;

  const fechaFormateada = new Date(venta.created_at).toLocaleString('es-VE', {
    dateStyle: 'short',
    timeStyle: 'short',
  });

  const montoPrincipal =
    venta.moneda_operacion === 'USD'
      ? formatearUsd(venta.total_usd)
      : formatearBs(venta.total_bs);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/65 p-4 backdrop-blur-[2px]">
      <div className="my-auto flex w-full max-w-2xl flex-col gap-3">
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-light-outline-variant bg-light-surface px-4 py-2.5 text-light-on-surface shadow-sm">
          <div className="flex items-center gap-2 font-headline text-base font-bold text-light-secondary">
            <Receipt className="h-4 w-4 text-light-primary" />
            {venta.es_credito ? 'Factura a Crédito Emitida' : 'Nota de Entrega Generada'}
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-light-outline-variant bg-light-surface-container p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFormatoImpresion('thermal')}
                className={`rounded-md px-2.5 py-1 font-semibold ${
                  formatoImpresion === 'thermal'
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant'
                }`}
              >
                Térmica 80mm
              </button>
              <button
                type="button"
                onClick={() => setFormatoImpresion('letter')}
                className={`rounded-md px-2.5 py-1 font-semibold ${
                  formatoImpresion === 'letter'
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant'
                }`}
              >
                Carta / PDF
              </button>
            </div>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-light-secondary px-3 py-1.5 text-xs font-semibold text-light-on-secondary hover:bg-light-primary"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-surface-container"
              aria-label="Cerrar nota"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          id="delivery-note-printable"
          data-print-format={formatoImpresion}
          className={`mx-auto rounded-xl bg-white p-6 text-slate-900 shadow-2xl ${
            formatoImpresion === 'thermal' ? 'w-full max-w-[330px] text-xs' : 'w-full text-sm'
          }`}
        >
          <div className="border-b border-dashed border-slate-300 pb-3 text-center">
            <img
              src={empresa.logoDataUrl}
              alt={empresa.nombre}
              className="mx-auto mb-1.5 h-10 w-auto object-contain"
            />
            <h4 className="text-base font-extrabold uppercase tracking-wide">
              {empresa.nombre}
            </h4>
            <p className="font-mono text-[10px] text-slate-600">
              RIF: {empresa.rif} · Tel: {empresa.telefono}
            </p>
            <p className="text-[10px] text-slate-600">{empresa.direccion}</p>
            <p className="mt-1 text-[11px] font-bold text-slate-700">
              {venta.es_credito ? 'FACTURA A CRÉDITO (CxC)' : 'NOTA DE ENTREGA'}
            </p>
            <p className="mt-1 font-mono text-sm font-bold text-slate-900">{correlativo}</p>
            {venta.estado_sincronizacion === 'pendiente' && (
              <p className="mt-0.5 text-[10px] font-semibold uppercase text-amber-700">
                * Emitida en modo offline (pendiente de sincronización) *
              </p>
            )}
          </div>

          <div className="my-3 space-y-1 border-b border-dashed border-slate-300 pb-3 text-[12px]">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-slate-600">Fecha/Hora:</span>
              <span>{fechaFormateada}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-slate-600">Cliente:</span>
              <span className="text-right font-medium">{venta.cliente_nombre}</span>
            </div>
            {venta.cliente_documento && (
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-slate-600">Cédula/RIF:</span>
                <span>{venta.cliente_documento}</span>
              </div>
            )}

            {venta.es_credito ? (
              <>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-600">Plazo / Vence:</span>
                  <span className="font-semibold">
                    {venta.credit_days ?? 0} días ({venta.due_date})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-600">Modo Pago Pactado:</span>
                  <span className="font-semibold">
                    {venta.payment_currency_mode === 'VES'
                      ? `Bolívares (+${venta.ves_surcharge_pct ?? 0}%)`
                      : 'Divisas (USD Lista)'}
                  </span>
                </div>
              </>
            ) : (
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-slate-600">Modalidad Pago:</span>
                <span className="font-medium">
                  {obtenerEtiquetaMetodoPago(venta.metodo_pago)} ({venta.moneda_operacion})
                </span>
              </div>
            )}
          </div>

          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-slate-300 text-slate-600">
                <th className="py-1">Artículo</th>
                <th className="py-1 text-center">Cant</th>
                <th className="py-1 text-right">P.Unit</th>
                <th className="py-1 text-right">Subt.</th>
              </tr>
            </thead>
            <tbody>
              {venta.detalles.map((d) => (
                <tr key={d.id} className="border-b border-slate-100">
                  <td className="py-1.5 pr-1">
                    <div className="font-medium leading-tight">{d.nombre_producto}</div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {d.codigo_producto}
                    </div>
                  </td>
                  <td className="py-1.5 text-center font-semibold">{d.cantidad}</td>
                  <td className="py-1.5 text-right">{formatearUsd(d.precio_unitario_usd)}</td>
                  <td className="py-1.5 text-right font-semibold">
                    {formatearUsd(d.subtotal_usd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {venta.pagos && venta.pagos.length > 1 && (
            <div className="mt-2.5 border-t border-dashed border-slate-300 pt-2 text-[11px]">
              <p className="font-bold text-slate-700">Desglose de Pago Mixto:</p>
              {venta.pagos.map((p) => (
                <div key={p.id} className="flex justify-between">
                  <span>{obtenerEtiquetaMetodoPago(p.payment_method)}:</span>
                  <span>
                    {formatearPorMoneda(p.amount_original, p.currency_code)} (≈{' '}
                    {formatearUsd(p.amount_usd_eq)})
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 space-y-1 border-t border-dashed border-slate-300 pt-3">
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>Tasa BCV Referencial:</span>
              <span>Bs. {venta.tasa_aplicada.toFixed(2)} / USD</span>
            </div>

            {venta.total_usd !== venta.subtotal_usd && (
              <div className="flex justify-between text-[11px] text-slate-600">
                <span>Subtotal Lista USD:</span>
                <span>{formatearUsd(venta.subtotal_usd)}</span>
              </div>
            )}

            {Boolean(venta.rounding_adjustment_usd) && (
              <div className="flex justify-between text-[11px] text-slate-600">
                <span>Ajuste Redondeo:</span>
                <span>
                  {(venta.rounding_adjustment_usd ?? 0) >= 0 ? '+' : ''}
                  {(venta.rounding_adjustment_usd ?? 0).toFixed(4)} USD
                </span>
              </div>
            )}

            <div className="flex items-baseline justify-between pt-1 text-base font-extrabold">
              <span>{venta.es_credito ? 'SALDO PENDIENTE:' : `TOTAL (${venta.moneda_operacion}):`}</span>
              <span>{venta.es_credito ? formatearUsd(venta.total_usd) : montoPrincipal}</span>
            </div>

            <div className="flex justify-between text-[11px] text-slate-500">
              <span>Equivalente USD / VES:</span>
              <span>
                {formatearUsd(venta.total_usd)} / {formatearBs(venta.total_bs)}
              </span>
            </div>
          </div>

          <p className="mt-4 border-t border-dashed border-slate-300 pt-2 text-center text-[10px] text-slate-500">
            Gracias por su compra · Documento no fiscal
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="no-print mx-auto w-full max-w-xs rounded-lg bg-light-primary py-2.5 text-sm font-bold text-light-on-primary hover:bg-light-secondary"
        >
          Cerrar y Nueva Venta
        </button>
      </div>
    </div>
  );
}
