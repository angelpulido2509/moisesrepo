import type { ReactNode } from 'react';

interface AppCardProps {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}

/**
 * Tarjeta base reutilizable con la superficie y bordes del sistema Stitch.
 */
export function AppCard({ children, className = '', padded = true }: AppCardProps) {
  return (
    <div
      className={`rounded-lg border border-light-outline-variant bg-light-surface shadow-xs ${
        padded ? 'p-4 sm:p-5' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}

interface StatusBadgeProps {
  children: ReactNode;
  tone?: 'neutral' | 'primary' | 'warm' | 'success' | 'warning' | 'error';
  className?: string;
}

const TONE_CLASSES: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
  neutral: 'bg-light-surface-container text-light-on-surface-variant border-light-outline-variant',
  primary: 'bg-light-primary-container text-light-on-primary-container border-accent',
  warm: 'bg-warm-container text-on-warm-container border-warm-accent',
  success: 'bg-success-container text-on-success-container border-emerald-300',
  warning: 'bg-warning-container text-on-warning-container border-amber-300',
  error: 'bg-light-error-container text-light-on-error-container border-red-300',
};

/**
 * Badge semantico para estados operativos, FX y sincronizacion.
 */
export function StatusBadge({ children, tone = 'neutral', className = '' }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
}

/**
 * Encabezado estandar de modulo dentro del area central.
 */
export function SectionHeader({ title, subtitle, icon, actions }: SectionHeaderProps) {
  return (
    <div className="flex flex-col gap-3 border-b border-light-secondary/20 pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        {icon ? (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-light-secondary text-light-on-secondary border border-accent/60 shadow-xs">
            {icon}
          </div>
        ) : null}
        <div>
          <h2 className="font-headline text-2xl font-bold uppercase tracking-wide text-light-secondary">
            {title}
          </h2>
          {subtitle ? (
            <p className="mt-0.5 text-sm text-light-on-surface-variant">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

interface ModalShellProps {
  children: ReactNode;
  maxWidthClass?: string;
  className?: string;
}

/**
 * Contenedor modal estandar sobre backdrop negro (#111111).
 */
export function ModalShell({
  children,
  maxWidthClass = 'max-w-3xl',
  className = '',
}: ModalShellProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sidebar-bg/70 p-3 sm:p-5 backdrop-blur-[2px]">
      <div
        className={`w-full ${maxWidthClass} max-h-[92vh] overflow-y-auto rounded-xl border border-light-outline-variant bg-light-surface text-light-on-surface shadow-2xl ${className}`}
      >
        {children}
      </div>
    </div>
  );
}

export const INPUT_SURFACE_CLASS =
  'w-full rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-sm text-light-on-surface placeholder:text-light-outline focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-accent/25';

export const BTN_PRIMARY_CLASS =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-light-primary px-4 py-2 text-sm font-semibold tracking-wide text-light-on-primary transition-colors hover:bg-warm-accent disabled:cursor-not-allowed disabled:opacity-50';

export const BTN_SECONDARY_CLASS =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3.5 py-2 text-sm font-semibold text-light-on-surface transition-colors hover:bg-light-surface-container disabled:cursor-not-allowed disabled:opacity-50';

export const BTN_WARM_CLASS =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-warm-accent bg-warm-container px-3.5 py-2 text-sm font-semibold text-on-warm-container transition-colors hover:bg-warm-accent hover:text-on-warm-accent disabled:cursor-not-allowed disabled:opacity-50';
