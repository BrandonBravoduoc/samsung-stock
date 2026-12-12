/* Acceso con PIN numérico.
   - El PIN vive en la variable de entorno APP_PIN (nunca en el código del navegador).
   - Al acertar, el servidor entrega una cookie HttpOnly firmada (HMAC-SHA256) que dura 30 días.
   - Cambiar APP_PIN invalida todas las sesiones abiertas. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'ss_session';
export const SESSION_DAYS = 30;

export interface AuthConfig {
  pin: string;
  /** Secreto para firmar la cookie. Si no se define, se deriva del PIN y de la URL de la base. */
  secret: string;
}

export function authConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const pin = (env.APP_PIN ?? '').trim();
  if (!/^\d{4,12}$/.test(pin)) {
    throw new Error('CONFIGURACION: define APP_PIN con 4 a 12 dígitos en las variables de entorno');
  }
  const secret = env.SESSION_SECRET?.trim() || createHash('sha256').update(`${pin}|${env.DATABASE_URL ?? ''}|samsung-stock`).digest('hex');
  return { pin, secret };
}

const sha = (s: string): Buffer => createHash('sha256').update(s).digest();

/** Compara en tiempo constante (no revela cuántos dígitos coinciden). */
export function pinMatches(input: string, cfg: AuthConfig): boolean {
  return timingSafeEqual(sha(input), sha(cfg.pin));
}

const sign = (payload: string, cfg: AuthConfig): string =>
  createHmac('sha256', cfg.secret).update(payload).digest('base64url');

export function createToken(cfg: AuthConfig, now = Date.now()): string {
  const exp = String(now + SESSION_DAYS * 86_400_000);
  return `v1.${exp}.${sign(exp, cfg)}`;
}

export function verifyToken(token: string | undefined, cfg: AuthConfig, now = Date.now()): boolean {
  if (!token) return false;
  const [v, exp, mac] = token.split('.');
  if (v !== 'v1' || !exp || !mac || !/^\d+$/.test(exp) || Number(exp) < now) return false;
  const expected = Buffer.from(sign(exp, cfg));
  const given = Buffer.from(mac);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function readCookie(req: Request, name = COOKIE): string | undefined {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

export function sessionCookie(token: string, req: Request): string {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86_400}${secure}`;
}

export function clearCookie(req: Request): string {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}
