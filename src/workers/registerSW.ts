import { registerSW } from 'virtual:pwa-register';

export function registrarServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;

  registerSW({
    immediate: true,
    onOfflineReady() {
      console.info('[PWA] Sistema POS listo para operar sin conexión.');
    },
    onNeedRefresh() {
      console.info('[PWA] Nueva versión disponible.');
    },
  });
}
