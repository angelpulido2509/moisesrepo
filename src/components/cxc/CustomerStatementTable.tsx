import { Download, FileText, Printer, RotateCcw, Wallet } from 'lucide-react';
import { formatearUsd } from '@/services/currencyService';
import type { CustomerStatementRow, InvoiceStatus } from '@/types';

interface CustomerStatementTableProps {
  rows: CustomerStatementRow[];
  clienteFiltroNombre: string;
  onAbonarFactura: (invoiceId: string) => void;
  onNotaCreditoFactura: (invoiceId: string) => void;
}

const STATUS_BADGES: Record<InvoiceStatus, { label: string; cls: string }> = {
  draft: { label: 'Borrador', cls: 'bg-light-surface-container text-light-on-surface-variant' },
  issued: { label: 'Emitida', cls: 'bg-light-primary-container text-light-on-primary-container' },
  partially_paid: { label: 'Abonada', cls: 'bg-warning-container text-on-warning-container' },
  paid: { label: 'Pagada', cls: 'bg-success-container text-on-success-container' },
  overdue: { label: 'Vencida', cls: 'bg-light-error-container text-light-on-error-container' },
  voided: { label: 'Anulada', cls: 'bg-light-surface-container-high text-light-outline line-through' },
};

export function CustomerStatementTable({
  rows,
  clienteFiltroNombre,
  onAbonarFactura,
  onNotaCreditoFactura,
}: CustomerStatementTableProps) {
  const activas = rows.filter((r) => r.status !== 'voided');
  const totalFacturado = activas.reduce((acc, r) => acc + r.total_original, 0);
  const totalAbonado = activas.reduce((acc, r) => acc + r.abonos_aplicados, 0);
  const totalNotas = activas.reduce((acc, r) => acc + r.notas_credito_aplicadas, 0);
  const saldoPendiente = activas.reduce((acc, r) => acc + r.balance_due, 0);

  const exportarCsv = () => {
    const headers = [
      'Factura',
      'Cliente',
      'Documento',
      'Emision',
      'Vencimiento',
      'Estado',
      'Moneda',
      'Tasa_FX',
      'Total_Original',
      'Abonos_Aplicados',
      'Notas_Credito',
      'Saldo_Pendiente',
    ];

    const lines = rows.map((r) =>
      [
        r.invoice_number,
        `"${r.customer_name.replace(/"/g, '""')}"`,
        r.customer_document,
        r.issued_at.slice(0, 10),
        r.due_date ?? '',
        r.status,
        r.currency_code,
        r.fx_rate_applied.toFixed(2),
        r.total_original.toFixed(2),
        r.abonos_aplicados.toFixed(2),
        r.notas_credito_aplicadas.toFixed(2),
        r.balance_due.toFixed(2),
      ].join(',')
    );

    const csvContent = '\uFEFF' + [headers.join(','), ...lines].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `estado-cuenta-cxc-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Barra de acciones de exportación/impresión */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-light-on-surface-variant">
          Relación estricta por factura (sin FIFO ciego) ·{' '}
          <strong className="text-light-secondary">{clienteFiltroNombre}</strong>
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportarCsv}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:border-light-primary disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3 py-1.5 text-xs font-semibold text-light-on-primary hover:bg-light-secondary disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir Estado de Cuenta
          </button>
        </div>
      </div>

      {/* Área imprimible limpia para vendedores */}
      <div
        id="cxc-statement-printable"
        className="space-y-4 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-light-outline-variant pb-3">
          <div>
            <h3 className="flex items-center gap-2 font-headline text-lg font-bold text-light-secondary">
              <FileText className="no-print h-4 w-4 text-light-primary" />
              Estado de Cuenta por Factura — Sonido &amp; Periquitos
            </h3>
            <p className="text-xs text-light-on-surface-variant">
              Cliente / Filtro: {clienteFiltroNombre} · Generado:{' '}
              {new Date().toLocaleString('es-VE')}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-right sm:grid-cols-4">
            <div>
              <p className="text-[10px] font-semibold uppercase text-light-on-surface-variant">
                Facturado
              </p>
              <p className="font-mono text-sm font-bold text-light-secondary">
                {formatearUsd(totalFacturado)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-light-on-surface-variant">
                Abonos
              </p>
              <p className="font-mono text-sm font-bold text-success">
                {formatearUsd(totalAbonado)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-light-on-surface-variant">
                Notas Créd.
              </p>
              <p className="font-mono text-sm font-bold text-light-primary">
                {formatearUsd(totalNotas)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-light-on-surface-variant">
                Saldo Pend.
              </p>
              <p className="font-mono text-sm font-extrabold text-on-warm-container">
                {formatearUsd(saldoPendiente)}
              </p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="border-b border-light-outline-variant bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
              <tr>
                <th className="px-3 py-2.5">Factura</th>
                <th className="px-3 py-2.5">Cliente</th>
                <th className="px-3 py-2.5">Emisión / Vence</th>
                <th className="px-3 py-2.5">Estado</th>
                <th className="px-3 py-2.5 text-right">FX Orig.</th>
                <th className="px-3 py-2.5 text-right">Total</th>
                <th className="px-3 py-2.5 text-right">Abonos</th>
                <th className="px-3 py-2.5 text-right">Notas</th>
                <th className="px-3 py-2.5 text-right">Saldo</th>
                <th className="no-print px-3 py-2.5 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {rows.map((r) => {
                const badge = STATUS_BADGES[r.status] ?? STATUS_BADGES.issued;
                const operable =
                  r.balance_due > 0 && r.status !== 'voided' && r.status !== 'draft';

                return (
                  <tr key={r.invoice_id} className="hover:bg-light-surface-container/70">
                    <td className="px-3 py-2.5 font-mono text-xs font-semibold text-light-primary">
                      <div>{r.invoice_number}</div>
                      {r.pending_offline && (
                        <span className="no-print inline-block rounded bg-warning-container px-1.5 py-0.5 text-[10px] text-on-warning-container">
                          pendiente sync
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-light-on-surface">{r.customer_name}</div>
                      <div className="font-mono text-[11px] text-light-on-surface-variant">
                        {r.customer_document}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-light-on-surface-variant">
                      <div>{r.issued_at.slice(0, 10)}</div>
                      {r.due_date && <div className="text-[11px]">Vence: {r.due_date}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {r.status === 'partially_paid' && r.is_past_due && (
                        <span className="ml-1 rounded-full bg-light-error-container px-1.5 py-0.5 text-[10px] font-bold text-light-on-error-container">
                          Atrasada
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs text-light-on-surface-variant">
                      {r.currency_code} · {Number(r.fx_rate_applied).toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-light-secondary">
                      {formatearUsd(r.total_original)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-success">
                      {formatearUsd(r.abonos_aplicados)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-light-primary">
                      {formatearUsd(r.notas_credito_aplicadas)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-on-warm-container">
                      {formatearUsd(r.balance_due)}
                    </td>
                    <td className="no-print px-3 py-2.5">
                      {operable ? (
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onAbonarFactura(r.invoice_id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-success-container px-2 py-1 text-[11px] font-semibold text-on-success-container hover:opacity-85"
                            title="Registrar abono a esta factura"
                          >
                            <Wallet className="h-3 w-3" />
                            Abonar
                          </button>
                          <button
                            type="button"
                            onClick={() => onNotaCreditoFactura(r.invoice_id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-light-primary-container px-2 py-1 text-[11px] font-semibold text-light-on-primary-container hover:opacity-85"
                            title="Devolución / Nota de crédito"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Nota
                          </button>
                        </div>
                      ) : (
                        <span className="block text-center text-[11px] text-light-outline">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="px-4 py-10 text-center text-sm text-light-on-surface-variant"
                  >
                    No hay facturas registradas en CxC para el filtro seleccionado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
