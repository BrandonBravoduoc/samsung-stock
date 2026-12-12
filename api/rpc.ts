/* Función serverless de Vercel: toda la API de la app vive en POST /api/rpc. */
import { authConfigFromEnv, type AuthConfig } from '../server/auth.js';
import { type Db, neonDb } from '../server/db.js';
import { createHandler } from '../server/handler.js';

let db: Db | undefined;
let auth: AuthConfig | undefined;

const handle = createHandler(
  () => (db ??= neonDb()),
  () => (auth ??= authConfigFromEnv()),
);

export default { fetch: handle };
