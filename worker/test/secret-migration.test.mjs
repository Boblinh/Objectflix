import test from 'node:test';
import assert from 'node:assert/strict';
import { database, environment, identity, request } from './helpers.mjs';
import { validArgUnlock } from '../src/arg_unlock.js';
const chat={messages:[{role:'user',content:'Hello'}]};
test('Legacy routes require verified sessions, fixed provider and server config',async t=>{
 const DB=database();t.after(()=>DB.sqlite.close());const env=environment(DB);
 assert.equal((await request(env,'/api/ai/legacy/groq/chat',{method:'POST',body:chat})).response.status,401);
 const auth=await identity(env);
 assert.equal((await request(env,'/api/ai/legacy/groq/chat',{method:'POST',auth,body:chat})).response.status,503);
 assert.equal((await request(env,'/api/ai/legacy/evil/chat',{method:'POST',auth,body:chat})).response.status,404);
});
test('Legacy Groq sends credential only upstream and rejects caller URL/key',async t=>{
 const DB=database();t.after(()=>DB.sqlite.close());const env={...environment(DB),GROQ_API_KEY:'fixture-private-key'};const auth=await identity(env);
 t.mock.method(globalThis,'fetch',async (url,init)=>{assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(init.headers.Authorization,'Bearer fixture-private-key');return Response.json({choices:[{message:{content:'OK'}}]});});
 const path='/api/ai/legacy/groq/chat';
 assert.equal((await request(env,path,{method:'POST',auth,body:{...chat,url:'https://evil.example'}})).response.status,400);
 const r=await request(env,path,{method:'POST',auth,body:chat});
 assert.equal(r.data.outputText,'OK');assert.ok(!JSON.stringify(r.data).includes('fixture-private-key'));
 const p=await request(env,'/api/ai/legacy/providers',{auth});assert.ok(p.data.providers.find(p=>p.id==='groq').configured);assert.ok(!JSON.stringify(p.data).includes('fixture-private-key'));
});
test('Discord config returns public identifier and ARG signs expiring tokens',async t=>{
 const DB=database();t.after(()=>DB.sqlite.close());const env={...environment(DB),DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'fixture-secret',ARG_SECRET:'fixture-arg-key'};
 const config=await request(env,'/api/auth/config');
 assert.equal(config.data.discordClientId,env.DISCORD_CLIENT_ID);assert.ok(!JSON.stringify(config.data).includes('fixture-secret'));
 const res=await request(env,'/api/arg/unlock',{method:'POST'});
 assert.ok(await validArgUnlock(env,res.data.token));assert.equal(await validArgUnlock(env,res.data.token.slice(0,-1)+'z'),false);assert.ok(!JSON.stringify(res.data).includes('fixture-arg-key'));
});
