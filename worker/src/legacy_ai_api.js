// Fixed, authenticated proxies for the former browser-key providers.
import { Hono } from 'hono';
import { z } from 'zod';
import { HttpError, apiError, assertOrigin, jsonBody, rateLimit } from './membership/http.js';
import { requireIdentity } from './membership/identity.js';

export const PROVIDERS = Object.freeze({
  gemini: {key:'GEMINI_API_KEY',kind:'gemini',models:['gemini-3.7-flash','gemini-3.6-flash','gemini-3.5-flash','gemini-3.5-flash-lite','gemini-3.1-flash-lite']},
  groq: {key:'GROQ_API_KEY',url:'https://api.groq.com/openai/v1/chat/completions',models:['openai/gpt-oss-120b','openai/gpt-oss-20b','groq/compound','groq/compound-mini','llama-3.3-70b-versatile','llama-3.1-8b-instant']},
  ares: {key:'PROJECT_ARES_API_KEY',kind:'messages',url:'https://api.projectares.ai/v1/messages',models:['gpt-5.6-luna','gpt-5','claude-sonnet-4-20250514','ares-mock']},
  callmissed: {key:'CALLMISSED_API_KEY',url:'https://api.callmissed.com/v1/chat/completions',models:['gpt-5.6-luna','kimi-k2.5','glm-5']},
  cerebras: {key:'CEREBRAS_API_KEY',url:'https://api.cerebras.ai/v1/chat/completions',models:['llama-3.3-70b','llama-3.1-8b']},
  mistral: {key:'MISTRAL_API_KEY',url:'https://api.mistral.ai/v1/chat/completions',models:['mistral-small-latest','open-mistral-nemo']},
});
const schema=z.object({messages:z.array(z.object({role:z.enum(['system','user','assistant']),content:z.string().min(1).max(30000)}).strict()).min(1).max(24),preferLuna:z.boolean().default(false)}).strict().refine(b=>b.messages.some(m=>m.role==='user')&&b.messages.reduce((n,m)=>n+m.content.length,0)<=60000);
const keys=(env,p)=>String(env[p.key]||'').split(',').map(k=>k.trim()).filter(Boolean);
function requestFor(p,id,model,key,messages) {
  const headers={'Content-Type':'application/json'};
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  const turns=messages.filter(m=>m.role!=='system');
  if(p.kind==='gemini'){
    headers['x-goog-api-key']=key;
    return {url:'https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',headers,body:{...(system?{systemInstruction:{parts:[{text:system}]}}:{}),contents:turns.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]})),tools:[{googleSearch:{}}],generationConfig:{maxOutputTokens:4096}}};
  }
  if(p.kind==='messages'){
    headers['x-api-key']=key; headers['anthropic-version']='2023-06-01';
    return {url:p.url,headers,body:{model,max_tokens:4096,messages:turns,...(system?{system}:{})}};
  }
  headers.Authorization='Bearer '+key;
  const body={model,messages,max_tokens:4096};
  if(id==='groq'&&model.startsWith('openai/gpt-oss')){body.tools=[{type:'browser_search'}];body.reasoning_effort='low';}
  return {url:p.url,headers,body};
}
function output(p,data){
  if(p.kind==='gemini')return data?.candidates?.[0]?.content?.parts?.map(x=>x.text||'').join('')||'';
  if(p.kind==='messages')return data?.content?.map(x=>x.text||'').join('')||'';
  return data?.choices?.[0]?.message?.content||'';
}
export const legacyAI=new Hono();
legacyAI.onError(apiError);
legacyAI.use('*',requireIdentity);
legacyAI.get('/providers',c=>{c.header('Cache-Control','no-store');return c.json({success:true,providers:Object.entries(PROVIDERS).map(([id,p])=>({id,configured:keys(c.env,p).length>0,models:p.models}))});});
legacyAI.post('/:id/chat',async c=>{
  assertOrigin(c);
  const id=c.req.param('id'),p=Object.hasOwn(PROVIDERS,id)?PROVIDERS[id]:null;
  if(!p)throw new HttpError(404,'Unknown AI provider.','unknown_provider');
  const secretKeys=keys(c.env,p);
  if(!secretKeys.length)throw new HttpError(503,'Provider is not configured.','provider_not_configured');
  const body=await jsonBody(c,schema,65536);
  await rateLimit(c.env,'legacy-ai-minute:'+c.get('user').id,6);
  await rateLimit(c.env,'legacy-ai-day:'+c.get('user').id,100,86400);
  const models=body.preferLuna?p.models.filter(m=>/gpt-5\.6-luna/i.test(m)):p.models;
  const deadline=Date.now()+45000;let attempts=0;
  for(const model of models)for(const k of secretKeys){
    if(Date.now()>=deadline||++attempts>12||c.req.raw.signal.aborted)break;
    try{
      const req=requestFor(p,id,model,k,body.messages);
      const res=await fetch(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(req.body),redirect:'error',signal:AbortSignal.any([c.req.raw.signal,AbortSignal.timeout(Math.max(1,Math.min(15000,deadline-Date.now())))])});
      if(!res.ok){await res.body?.cancel().catch(()=>{});continue;}
      const text=output(p,await res.json());
      if(typeof text==='string'&&text.trim())return c.json({success:true,outputText:text,model});
    }catch{}
  }
  throw new HttpError(502,'The configured provider could not complete this request.','provider_unavailable');
});
