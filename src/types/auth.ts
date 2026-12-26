export type RolUsuario = 'admin' | 'cajero' | 'vendedor';

export interface PerfilUsuario {
  id: string;
  rol: RolUsuario;
  created_at: string;
}
