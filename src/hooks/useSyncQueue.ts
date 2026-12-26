import { useCallback, useEffect, useState } from 'react';
import { syncService, type EstadoMotorSync } from '@/services/syncService';

export function useSyncQueue() {
  const [estado, setEstado] = useState<EstadoMotorSync>({
    sincronizando: false,
    pendientes: 0,
    ultimaSincronizacion: null,
    ultimoError: null,
  });

  useEffect(() => {
    const desuscribir = syncService.suscribir(setEstado);
    const detenerMotor = syncService.iniciarMotorSincronizacion();

    return () => {
      desuscribir();
      detenerMotor();
    };
  }, []);

  const sincronizarAhora = useCallback(() => {
    return syncService.sincronizarTodo();
  }, []);

  return {
    ...estado,
    sincronizarAhora,
  };
}
