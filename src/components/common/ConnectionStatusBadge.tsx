import { CloudOff, RefreshCw, Wifi } from 'lucide-react';

interface ConnectionStatusBadgeProps {
  isOnline: boolean;
  pendientes: number;
  sincronizando: boolean;
  onSyncClick: () => void;
}

export function ConnectionStatusBadge({
  isOnline,
  pendientes,
  sincronizando,
  onSyncClick,
}: ConnectionStatusBadgeProps) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
          isOnline
            ? 'border-emerald-300 bg-success-container text-on-success-container'
            : 'border-amber-300 bg-warning-container text-on-warning-container'
        }`}
      >
        <span
          className={`h-2 w-2 rounded-full ${isOnline ? 'bg-success' : 'bg-warning'}`}
          aria-hidden="true"
        />
        {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <CloudOff className="h-3.5 w-3.5" />}
        {isOnline ? 'Sync OK' : 'Modo Offline'}
      </span>

      {pendientes > 0 && (
        <button
          type="button"
          onClick={onSyncClick}
          disabled={!isOnline || sincronizando}
          className="inline-flex items-center gap-1.5 rounded-full border border-accent bg-light-primary-container px-3 py-1 text-xs font-semibold text-light-on-primary-container hover:bg-accent/25 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${sincronizando ? 'animate-spin' : ''}`} />
          {pendientes} pendiente{pendientes === 1 ? '' : 's'}
        </button>
      )}
    </div>
  );
}
