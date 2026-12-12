/* Cliente tipado de la API: rpc('registerSale', {...}) devuelve el tipo correcto. */
import type { Action, ApiErrorBody, Params, Result } from '../shared/types';

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); }
}

/** Se llama cuando el servidor responde que la sesión expiró (para volver a pedir el PIN). */
let onSessionExpired: (() => void) | null = null;
export const setSessionExpiredHandler = (fn: () => void): void => { onSessionExpired = fn; };

export async function rpc<A extends Action>(action: A, params: Params<A> = {} as Params<A>): Promise<Result<A>> {
  let res: Response;
  try {
    res = await fetch('/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ action, params }),
    });
  } catch {
    throw new ApiError('SIN_CONEXION', 'Sin conexión con el servidor. Revisa tu internet y vuelve a intentar.', 0);
  }
  const body = (await res.json().catch(() => null)) as Result<A> | ApiErrorBody | null;
  if (!res.ok || !body || (typeof body === 'object' && 'error' in body)) {
    const err = body && typeof body === 'object' && 'error' in body ? body.error : { code: 'ERROR', message: `Error del servidor (${res.status})` };
    if (err.code === 'SIN_SESION' && onSessionExpired) onSessionExpired();
    throw new ApiError(err.code, err.message, res.status);
  }
  return body as Result<A>;
}
