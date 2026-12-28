import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import { config } from './env.ts';
import { pool, migrate } from './db.ts';
import { ensureAdmin } from './auth.ts';
import { registerApi } from './routes/api.ts';
import { registerAdmin } from './routes/admin.ts';

const app = Fastify({
  logger: { level: config.logLevel },
  bodyLimit: 1024 * 1024,
  trustProxy: true,
});

await app.register(formbody);

app.setErrorHandler((error: any, req, reply) => {
  const code = Number(error?.statusCode) || 500;
  if (code >= 500) app.log.error({ err: { message: error?.message } }, 'request failed');
  if (reply.sent) return;
  reply.code(code >= 400 && code < 600 ? code : 500).send({ ok: false, reason: code === 413 ? 'body-too-large' : code === 400 ? 'bad-request' : 'internal-error' });
});

app.setNotFoundHandler((_req, reply) => reply.code(404).send({ ok: false, reason: 'not-found' }));

await migrate();
await ensureAdmin();

await app.register(async (instance) => {
  await registerApi(instance);
  await registerAdmin(instance);
}, { prefix: config.basePath });

await app.listen({ host: config.host, port: config.port });
console.log(`[desk-kid-cloud] listening on http://${config.host}:${config.port}${config.basePath} (public: ${config.publicUrl || '-'})`);

async function shutdown(signal: string): Promise<void> {
  try { await app.close(); } catch { /* ignore */ }
  try { await pool.end(); } catch { /* ignore */ }
  console.log(`[desk-kid-cloud] ${signal} received, stopped`);
  process.exit(0);
}
process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
