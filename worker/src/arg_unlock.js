// The archive is a public Easter egg, not an authorization boundary. Never expose its signing key.
import { Hono } from 'hono';
import { HttpError, apiError, assertOrigin } from './membership/http.js';
const encoder=new TextEncoder();
const hex=buffer=>Array.from(new Uint8Array(buffer),x=>x.toString(16).padStart(2,'0')).join('');
const key=env=>crypto.subtle.importKey('raw',encoder.encode(env.ARG_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
export async function validArgUnlock(env,token){
  if(!env.ARG_SECRET||typeof token!=='string')return false;
  const match=/^(\d{10})\.([a-f0-9]{64})$/.exec(token);
  if(!match||Number(match[1])<Math.floor(Date.now()/1000))return false;
  const signature=Uint8Array.from(match[2].match(/../g),x=>parseInt(x,16));
  return crypto.subtle.verify('HMAC',await key(env),signature,encoder.encode('objectflix-arg:'+match[1]));
}
export const argUnlock=new Hono();
argUnlock.onError(apiError);
argUnlock.post('/unlock',async c=>{
  assertOrigin(c);
  if(!c.env.ARG_SECRET)throw new HttpError(503,'Archive is unavailable.','provider_not_configured');
  const expiry=Math.floor(Date.now()/1000)+3600;
  const signature=hex(await crypto.subtle.sign('HMAC',await key(c.env),encoder.encode('objectflix-arg:'+expiry)));
  c.header('Cache-Control','no-store');
  return c.json({success:true,token:expiry+'.'+signature,expiresAt:expiry});
});
