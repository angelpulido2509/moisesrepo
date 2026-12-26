import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileBarChart2, Printer } from 'lucide-react';
import { formatearUsd, obtenerEtiquetaMetodoPago } from '@/services/currencyService';
import type {
  MovimientoFacturaHistorial,
  ResumenClienteCartera,
} from '@/services/cxcSyncService';
import type { CustomerStatementRow } from '@/types';

interface PortfolioReportPanelProps {
  resumenClientes: ResumenClienteCartera[];
  facturas: CustomerStatementRow[];
  movimientosPorFactura: Record<string, MovimientoFacturaHistorial[]>;
}

const ESTADO_CARTERA_BADGE: Record<
  ResumenClienteCartera['estado_cartera'],
  { label: string; cls: string }
> = {
  con_deuda: { label: 'Con deuda', cls: 'bg-light-error-container text-light-on-error-container' },
  abonado_parcial: { label: 'Abonado parcial', cls: 'bg-warning-container text-on-warning-container' },
  cancelado: { label: 'Cancelado completo', cls: 'bg-success-container text-on-success-container' },
};

export function PortfolioReportPanel({
  resumenClientes,
  facturas,
  movimientosPorFactura,
}: PortfolioReportPanelProps) {
  const [filtroEstado, setFiltroEstado] = useState<'todos' | ResumenClienteCartera['estado_cartera']>('todos');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [clienteExpandidoId, setClienteExpandidoId] = useState<string | null>(null);

  const clientesFiltrados = useMemo(() => {
    return resumenClientes.filter((c) => {
      if (filtroEstado !== 'todos' && c.estado_cartera !== filtroEstado) return false;
      return true;
    });
  }, [resumenClientes, filtroEstado]);

  const facturasFiltradas = useMemo(() => {
    return facturas.filter((f) => {
      const fecha = f.issued_at.slice(0, 10);
      if (fechaDesde && fecha < fechaDesde) return false;
      if (fechaHasta && fecha > fechaHasta) return false;
      return true;
    });
  }, [facturas, fechaDesde, fechaHasta]);

  const exportarCarteraCsv = () => {
    const headers = [
      'Cliente',
      'Documento',
      'Estado_Cartera',
      'Facturas',
      'Con_Deuda',
      'Total_Facturado_USD',
      'Total_Abonado_USD',
      'Total_Notas_USD',
      'Saldo_Pendiente_USD',
    ];
    const lines = clientesFiltrados.map((c) =>
      [
        `"${c.customer_name.replace(/"/g, '""')}"`,
        c.customer_document,
        c.estado_cartera,
        c.facturas_totales,
        c.facturas_con_deuda,
        c.total_facturado_usd.toFixed(2),
        c.total_abonado_usd.toFixed(2),
        c.total_notas_usd.toFixed(2),
        c.saldo_pendiente_usd.toFixed(2),
      ].join(',')
    );
    const csv = '\uFEFF' + [headers.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reporte-cartera-cxc-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Filtros y acciones */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filtroEstado}
            onChange={(e) =>
              setFiltroEstado(
                e.target.value as 'todos' | ResumenClienteCartera['estado_cartera']
              )
            }
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-1.5 text-xs text-light-on-surface"
          >
            <option value="todos">Todos los estados ({resumenClientes.length})</option>
            <option value="con_deuda">Con deuda activa (sin abonos)</option>
            <option value="abonado_parcial">Abonado parcial</option>
            <option value="cancelado">Cancelado completo</option>
          </select>

          <input
            type="date"
            value={fechaDesde}
            onChange={(e) => setFechaDesde(e.target.value)}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-1.5 text-xs"
            title="Desde"
          />
          <input
            type="date"
            value={fechaHasta}
            onChange={(e) => setFechaHasta(e.target.value)}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-1.5 text-xs"
            title="Hasta"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportarCarteraCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:border-light-primary"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3 py-1.5 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir Reporte
          </button>
        </div>
      </div>

      {/* Área imprimible de Reporte de Cartera */}
      <div
        id="cxc-statement-printable"
        className="space-y-4 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-3">
          <div>
            <h3 className="flex items-center gap-2 font-headline text-lg font-bold text-light-secondary">
              <FileBarChart2 className="no-print h-4 w-4 text-light-primary" />
              Reporte de Cartera y Trazabilidad de Acciones
            </h3>
            <p className="text-xs text-light-on-surface-variant">
              Clientes con deuda activa: {resumenClientes.filter((c) => c.saldo_pendiente_usd > 0).length} · Generado:{' '}
              {new Date().toLocaleString('es-VE')}
            </p>
          </div>
          <div className="text-right text-xs">
            <span className="text-light-on-surface-variant">Saldo Global en Calle: </span>
            <strong className="font-mono text-base text-on-warm-container">
              {formatearUsd(
                clientesFiltrados.reduce((acc, c) => acc + c.saldo_pendiente_usd, 0)
              )}
            </strong>
          </div>
        </div>

        {/* Resumen por Cliente */}
        <div className="space-y-2">
          {clientesFiltrados.map((c) => {
            const badge = ESTADO_CARTERA_BADGE[c.estado_cartera];
            const expandido = clienteExpandidoId === c.customer_id;
            const facturasDelCliente = facturasFiltradas.filter(
              (f) => f.customer_id === c.customer_id
            );

            return (
              <div
                key={c.customer_id}
                className="rounded-xl border border-light-outline-variant bg-light-surface-container"
              >
                <button
                  type="button"
                  onClick={() =>
                    setClienteExpandidoId(expandido ? null : c.customer_id)
                  }
                  className="flex w-full flex-wrap items-center justify-between gap-3 p-3.5 text-left hover:bg-light-surface-container-high/50"
                >
                  <div className="flex items-center gap-2">
                    {expandido ? (
                      <ChevronDown className="no-print h-4 w-4 text-light-primary" />
                    ) : (
                      <ChevronRight className="no-print h-4 w-4 text-light-on-surface-variant" />
                    )}
                    <div>
                      <p className="text-sm font-bold text-light-on-surface">
                        {c.customer_name}{' '}
                        <span className="font-mono text-xs font-normal text-light-on-surface-variant">
                          ({c.customer_document})
                        </span>
                      </p>
                      <p className="text-[11px] text-light-on-surface-variant">
                        {c.facturas_totales} factura(s) · {c.facturas_con_deuda} con deuda ·{' '}
                        {c.facturas_pagadas} cancelada(s)
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <span className={`rounded-full px-2.5 py-0.5 font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <div className="text-right">
                      <span className="block text-[10px] text-light-on-surface-variant">Facturado</span>
                      <strong className="font-mono">{formatearUsd(c.total_facturado_usd)}</strong>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] text-light-on-surface-variant">Abonado</span>
                      <strong className="font-mono text-success">
                        {formatearUsd(c.total_abonado_usd)}
                      </strong>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] text-light-on-surface-variant">Saldo</span>
                      <strong className="font-mono text-on-warm-container">
                        {formatearUsd(c.saldo_pendiente_usd)}
                      </strong>
                    </div>
                  </div>
                </button>

                {/* Detalle cronológico de facturas y sus acciones */}
                {expandido && (
                  <div className="space-y-3 border-t border-light-outline-variant p-3.5">
                    {facturasDelCliente.map((f) => {
                      const movs = movimientosPorFactura[f.invoice_id] ?? [];
                      return (
                        <div
                          key={f.invoice_id}
                          className="rounded-lg border border-light-outline-variant bg-light-surface p-3 text-xs"
                        >
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-2">
                            <div>
                              <span className="font-mono font-bold text-light-primary">
                                {f.invoice_number}
                              </span>
                              <span className="ml-2 text-light-on-surface-variant">
                                Emisión: {f.issued_at.slice(0, 10)} · Vence:{' '}
                                {f.due_date ?? 'N/D'}
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span>
                                Total: <strong className="font-mono">{formatearUsd(f.total_original)}</strong>
                              </span>
                              <span>
                                Saldo:{' '}
                                <strong className="font-mono text-on-warm-container">
                                  {formatearUsd(f.balance_due)}
                                </strong>
                              </span>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {movs.map((m) => (
                              <div
                                key={m.id}
                                className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-light-on-surface-variant">
                                    {new Date(m.fecha).toLocaleString('es-VE', {
                                      dateStyle: 'short',
                                      timeStyle: 'short',
                                    })}
                                  </span>
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-semibold uppercase ${
                                      m.tipo === 'abono'
                                        ? 'bg-success-container text-on-success-container'
                                        : m.tipo === 'nota_credito'
                                          ? 'bg-light-primary-container text-light-on-primary-container'
                                          : m.tipo === 'reverso'
                                            ? 'bg-light-error-container text-light-on-error-container'
                                            : 'bg-light-surface-container text-light-on-surface-variant'
                                    }`}
                                  >
                                    {m.tipo.replace('_', ' ')}
                                  </span>
                                  <span className="text-light-on-surface">
                                    {m.metodo
                                      ? `Abono (${obtenerEtiquetaMetodoPago(m.metodo)})`
                                      : m.descripcion}
                                  </span>
                                  {m.referencia && (
                                    <span className="font-mono text-light-on-surface-variant">
                                      Ref: {m.referencia}
                                    </span>
                                  )}
                                  {m.fx_rate && (
                                    <span className="font-mono text-light-on-surface-variant">
                                      FX: {Number(m.fx_rate).toFixed(2)}
                                    </span>
                                  )}
                                </div>
                                <strong
                                  className={`font-mono ${
                                    m.tipo === 'abono'
                                      ? 'text-success'
                                      : m.tipo === 'nota_credito'
                                        ? 'text-light-primary'
                                        : 'text-light-secondary'
                                  }`}
                                >
                                  {formatearUsd(m.monto_usd)}
                                </strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {clientesFiltrados.length === 0 && (
            <p className="py-8 text-center text-sm text-slate-500">
              No hay clientes para los filtros seleccionados.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
