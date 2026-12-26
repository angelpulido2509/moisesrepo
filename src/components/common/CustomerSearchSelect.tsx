import { useMemo, useState } from 'react';
import { Search, UserCheck, X } from 'lucide-react';
import { formatearUsd } from '@/services/currencyService';
import type { Customer } from '@/types';

interface CustomerSearchSelectProps {
  clientes: Customer[];
  selectedId?: string;
  selectedPreview?: { name: string; document?: string } | null;
  onSelect: (customer: Customer | null) => void;
  onTextChange?: (text: string) => void;
  textValue?: string;
  placeholder?: string;
  emptyLabel?: string;
  showLimit?: boolean;
  compact?: boolean;
}

export function CustomerSearchSelect({
  clientes,
  selectedId,
  selectedPreview,
  onSelect,
  onTextChange,
  textValue,
  placeholder = 'Buscar cliente por razón social o RIF/Cédula...',
  emptyLabel,
  showLimit = false,
  compact = false,
}: CustomerSearchSelectProps) {
  const [internalQuery, setInternalQuery] = useState('');
  const [abierto, setAbierto] = useState(false);

  const query = textValue !== undefined ? textValue : internalQuery;

  const clienteSeleccionado = useMemo(() => {
    if (selectedId) {
      return clientes.find((c) => c.id === selectedId) ?? null;
    }
    return null;
  }, [clientes, selectedId]);

  const previewActivo = clienteSeleccionado
    ? { name: clienteSeleccionado.name, document: clienteSeleccionado.document }
    : selectedPreview ?? null;

  const filtrados = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clientes.slice(0, 12);
    return clientes
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.document.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [clientes, query]);

  const actualizarTexto = (nuevo: string) => {
    if (onTextChange) {
      onTextChange(nuevo);
    } else {
      setInternalQuery(nuevo);
    }
  };

  const handleElegir = (c: Customer | null) => {
    onSelect(c);
    setInternalQuery('');
    setAbierto(false);
  };

  return (
    <div className="relative">
      {previewActivo && (
        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border border-light-primary/30 bg-light-primary-container/60 px-2.5 py-1.5 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            <UserCheck className="h-3.5 w-3.5 shrink-0 text-light-primary" />
            <span className="truncate font-semibold text-light-on-primary-container">
              {previewActivo.name}
            </span>
            {previewActivo.document && (
              <span className="shrink-0 font-mono text-[10px] text-light-secondary">
                {previewActivo.document}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => handleElegir(null)}
            className="shrink-0 rounded p-0.5 text-light-on-surface-variant hover:bg-light-surface"
            title="Quitar cliente"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-light-on-surface-variant" />
        <input
          type="text"
          value={query}
          onFocus={() => setAbierto(true)}
          onBlur={() => {
            window.setTimeout(() => setAbierto(false), 150);
          }}
          onChange={(e) => {
            actualizarTexto(e.target.value);
            setAbierto(true);
          }}
          placeholder={placeholder}
          className={`w-full rounded-lg border border-light-outline-variant bg-light-surface-container pl-8 pr-7 text-light-on-surface placeholder:text-light-outline focus:border-light-primary focus:bg-light-surface focus:outline-none ${
            compact ? 'py-2 text-xs' : 'py-2 text-xs sm:text-sm'
          }`}
        />
        {query && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              actualizarTexto('');
              setAbierto(true);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-light-on-surface-variant hover:text-light-on-surface"
            aria-label="Limpiar búsqueda"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {abierto && (
        <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-light-outline-variant bg-light-surface p-1 shadow-lg">
          {emptyLabel && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleElegir(null);
              }}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-light-on-surface-variant hover:bg-light-surface-container"
            >
              <span>{emptyLabel}</span>
            </button>
          )}

          {filtrados.map((c) => (
            <button
              key={c.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleElegir(c);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-light-primary-container/60 ${
                selectedId === c.id ? 'bg-light-primary-container/40 font-semibold' : ''
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-light-on-surface">{c.name}</p>
                {c.phone && (
                  <p className="text-[10px] text-light-on-surface-variant">Tel: {c.phone}</p>
                )}
              </div>
              <div className="shrink-0 text-right">
                <span className="inline-block rounded bg-light-surface-container px-1.5 py-0.5 font-mono text-[10px] font-semibold text-light-secondary">
                  {c.document}
                </span>
                {showLimit && (
                  <span className="mt-0.5 block font-mono text-[10px] text-light-on-surface-variant">
                    Lím: {formatearUsd(c.credit_limit_usd)}
                  </span>
                )}
              </div>
            </button>
          ))}

          {filtrados.length === 0 && (
            <p className="px-3 py-3 text-center text-xs text-light-on-surface-variant">
              {query.trim()
                ? `Sin clientes registrados para "${query}"`
                : 'No hay clientes registrados aún'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
