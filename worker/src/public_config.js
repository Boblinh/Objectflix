import { Hono } from 'hono';
import { apiError, assertOrigin, HttpError } from './membership/http.js';
export const publicConfig = new Hono();
publicConfig.onError(apiError);
publicConfig.get('/auth/config', c => {
  assertOrigin(c);
  c.header('Cache-Control', 'no-store');
  const id = String(c.env.DISCORD_CLIENT_ID || '');
  if (!/^\d{17,22}$/.test(id) || !c.env.DISCORD_CLIENT_SECRET) throw new HttpError(503, 'Discord sign-in is not configured.', 'provider_not_configured');
  return c.json({ success: true, discordClientId: id });
});
