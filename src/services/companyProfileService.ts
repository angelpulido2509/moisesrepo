export interface CompanyProfile {
  nombre: string;
  rif: string;
  direccion: string;
  telefono: string;
  logoDataUrl: string;
}

const COMPANY_PROFILE_STORAGE_KEY = 'pos_company_profile_v1';
export const DEFAULT_COMPANY_LOGO = '/icons/mopar-logo.svg';

const DEFAULT_PROFILE: CompanyProfile = {
  nombre: 'Sonido Automotriz & Periquitos',
  rif: 'J-00000000-0',
  direccion: 'Dirección del negocio',
  telefono: '0414-0000000',
  logoDataUrl: DEFAULT_COMPANY_LOGO,
};

export function obtenerPerfilEmpresa(): CompanyProfile {
  if (typeof window === 'undefined') return DEFAULT_PROFILE;
  try {
    const raw = window.localStorage.getItem(COMPANY_PROFILE_STORAGE_KEY);
    if (!raw) return DEFAULT_PROFILE;
    const parsed = JSON.parse(raw) as Partial<CompanyProfile>;
    return {
      nombre: parsed.nombre?.trim() || DEFAULT_PROFILE.nombre,
      rif: parsed.rif?.trim() || DEFAULT_PROFILE.rif,
      direccion: parsed.direccion?.trim() || DEFAULT_PROFILE.direccion,
      telefono: parsed.telefono?.trim() || DEFAULT_PROFILE.telefono,
      logoDataUrl: parsed.logoDataUrl || DEFAULT_COMPANY_LOGO,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function guardarPerfilEmpresa(perfil: CompanyProfile): CompanyProfile {
  const limpio: CompanyProfile = {
    nombre: perfil.nombre.trim() || DEFAULT_PROFILE.nombre,
    rif: perfil.rif.trim() || DEFAULT_PROFILE.rif,
    direccion: perfil.direccion.trim() || DEFAULT_PROFILE.direccion,
    telefono: perfil.telefono.trim() || DEFAULT_PROFILE.telefono,
    logoDataUrl: perfil.logoDataUrl || DEFAULT_COMPANY_LOGO,
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(COMPANY_PROFILE_STORAGE_KEY, JSON.stringify(limpio));
    window.dispatchEvent(new CustomEvent('pos:company-profile-changed', { detail: limpio }));
  }
  return limpio;
}

/**
 * Convierte una imagen subida (PNG, JPG, SVG, WebP) a Data URL optimizada para
 * guardarse localmente sin saturar localStorage.
 */
export async function convertirImagenALogoDataUrl(file: File): Promise<string> {
  if (file.type === 'image/svg+xml') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? DEFAULT_COMPANY_LOGO));
      reader.onerror = () => reject(new Error('No se pudo leer el archivo SVG.'));
      reader.readAsDataURL(file);
    });
  }

  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });

  // Redimensionar suavemente a máx. 320px manteniendo transparencia
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 320;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}
