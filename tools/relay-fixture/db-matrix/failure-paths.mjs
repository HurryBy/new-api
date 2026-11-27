import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { requestSpec } from '../../relay-bench/protocols.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const configuration = JSON.parse(await fs.readFile(path.resolve(process.argv[2]), 'utf8'));
const port = 18104;
let mode = 'partial';
const connections = [];
const upstream = http.createServer(async (request, response) => {
  const chunks=[];for await (const chunk of request)chunks.push(chunk);
  connections.push({ key:request.headers.authorization, body:JSON.parse(Buffer.concat(chunks).toString('utf8')) });
  if(mode==='retry') {
    if(request.headers.authorization==='Bearer local-retry-first') { response.writeHead(503,{'Content-Type':'application/json'});response.end('{"error":{"type":"server_error","message":"Local retry first attempt"}}');return; }
    const forward=http.request(new URL(request.url,'http://127.0.0.1:18100'),{method:'POST',headers:request.headers},upstream=>{response.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(response);});forward.end(Buffer.concat(chunks));return;
  }
  if(mode==='reject') { response.writeHead(429,{'Content-Type':'application/json'});response.end('{"error":{"type":"rate_limit_error","message":"Local controlled rejection"}}');return; }
  response.writeHead(200,{'Content-Type':'text/event-stream'});
  response.write('data: {"id":"held","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\n');
  response.write('data: {"id":"held","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":"partial reply"},"finish_reason":null}]}\n\n');
  // Explicit upstream prompt/output usage precedes a controlled client abort.
  response.write('data: {"id":"held","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[],"usage":{"prompt_tokens":16,"completion_tokens":2,"total_tokens":18}}\n\n');
  const close=setTimeout(()=>response.destroy(),10000);
  response.on('close',()=>clearTimeout(close));
});
await new Promise(resolve=>upstream.listen({host:'127.0.0.1',port,backlog:10000},resolve));

function jsonRequest(base, endpoint, options={}) {
  const body=options.body===undefined?undefined:JSON.stringify(options.body);
  return new Promise((resolve,reject)=>{
    const request=http.request(new URL(endpoint,base),{method:options.method??'GET',headers:{...options.headers,...(body===undefined?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)})}},response=>{
      let text='';response.setEncoding('utf8');response.on('data',chunk=>text+=chunk);response.on('end',()=>{let data;try{data=JSON.parse(text);}catch{data=text;}resolve({status:response.statusCode,data});});response.on('error',reject);
    });request.on('error',reject);request.end(body);
  });
}

const report={at:new Date().toISOString(),command:`node tools/relay-fixture/db-matrix/failure-paths.mjs ${process.argv[2]}`,fixtures:[]};
try {
  for(const item of configuration.fixtures){
    const manifest=JSON.parse((await fs.readFile(path.join(root,`tools/relay-fixture/run-${item.port}.local.json`),'utf8')).replace(/^\uFEFF/,''));
    const base=`http://127.0.0.1:${item.port}`;const relayBase=`http://127.0.0.1:${item.relayPort??item.port}`;
    const login=await jsonRequest(base,'/api/user/login',{method:'POST',body:{username:'relaybench',password:'Local-only-relay-fixture-2026!'}});assert.equal(login.data.success,true);
    const management=async(endpoint,options={})=>{const reply=await jsonRequest(base,endpoint,{...options,headers:{Authorization:`Bearer ${login.data.data.access_token}`}});assert.equal(reply.status,200);assert.equal(reply.data.success,true);return reply.data.data;};
    const label=`db-failure-${Date.now()}-${item.port}`;
    await management('/api/token/',{method:'POST',body:{name:label,expired_time:-1,remain_quota:1000000,unlimited_quota:false,group:'default',allow_ips:'127.0.0.1'}});
    const list=await management('/api/token/?page_size=100');const token=list.items.find(token=>token.name===label);assert.ok(token);
    const key=(await management(`/api/token/${token.id}/key`,{method:'POST',body:{}})).key;
    await management('/api/channel/',{method:'POST',body:{mode:'single',channel:{type:1,name:label,key:'local-held-upstream',status:1,base_url:`http://127.0.0.1:${port}`,models:'gpt-4o-mini',group:'default',weight:1,priority:-100,auto_ban:0}}});
    const channels=await management('/api/channel/?page_size=100');const channel=channels.items.find(channel=>channel.name===label);assert.ok(channel);
    await management('/api/channel/fix',{method:'POST',body:{}});
    const spec=requestSpec('chat','gpt-4o-mini',64,true);
    const before=await management(`/api/token/${token.id}`);
    const began=connections.length;mode='partial';
    await new Promise((resolve,reject)=>{
      const body=JSON.stringify(spec.body);const request=http.request(new URL(spec.path,relayBase),{method:'POST',headers:{Authorization:`Bearer ${key}-${channel.id}`,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},response=>{
        assert.equal(response.statusCode,200);response.setEncoding('utf8');let text='';response.on('data',chunk=>{text+=chunk;if(text.includes('"completion_tokens":2')){response.destroy();request.destroy();resolve();}});response.on('error',()=>resolve());
      });request.on('error',error=>error.code==='ECONNRESET'?resolve():reject(error));request.setTimeout(15000,()=>{request.destroy();reject(new Error('Timed out waiting for held upstream usage'));});request.end(body);
    });
    let after;let logs;
    for(let attempt=0;attempt<100;attempt++){after=await management(`/api/token/${token.id}`);logs=await management(`/api/log/?type=2&token_name=${encodeURIComponent(label)}&page_size=100`);if(logs.total===1&&after.used_quota===logs.items[0].quota&&before.remain_quota-after.remain_quota===after.used_quota)break;await new Promise(resolve=>setTimeout(resolve,100));}
    assert.equal(logs.total,1,'client abort records exactly one consumption');assert.equal(after.used_quota,logs.items[0].quota,'partial charge matches token usage');assert.equal(before.remain_quota-after.remain_quota,after.used_quota,'partial reserved amount reconciles');assert.equal(after.remain_quota+after.used_quota,1000000,'limited token budget preserved');
    const partial={requests:connections.length-began,charge:after.used_quota,prompt:logs.items[0].prompt_tokens,output:logs.items[0].completion_tokens,streamStatus:JSON.parse(logs.items[0].other??'{}').stream_status};
    mode='reject';const rejectedBefore=after;const response=await jsonRequest(relayBase,spec.path,{method:'POST',body:spec.body,headers:{Authorization:`Bearer ${key}-${channel.id}`}});assert.equal(response.status,429);
    let refunded;for(let attempt=0;attempt<100;attempt++){refunded=await management(`/api/token/${token.id}`);if(refunded.remain_quota===rejectedBefore.remain_quota&&refunded.used_quota===rejectedBefore.used_quota)break;await new Promise(resolve=>setTimeout(resolve,100));}
    assert.equal(refunded.remain_quota,rejectedBefore.remain_quota,'upstream rejection refunds complete reservation');assert.equal(refunded.used_quota,rejectedBefore.used_quota,'rejection adds no charge');
    const retryGroup='default';
    await management('/api/option/',{method:'PUT',body:{key:'RetryTimes',value:'1'}});
    for(const[stage,priority]of[['first',100],['second',50]])await management('/api/channel/',{method:'POST',body:{mode:'single',channel:{type:1,name:`${label}-${stage}`,key:`local-retry-${stage}`,status:1,base_url:`http://127.0.0.1:${port}`,models:'gpt-4o-mini',group:retryGroup,weight:1,priority,auto_ban:0}}});
    await management('/api/channel/fix',{method:'POST',body:{}});
    const retryBefore=await management(`/api/token/${token.id}`);const retryStart=connections.length;mode='retry';
    const nonStream=requestSpec('chat','gpt-4o-mini',64,false);const retried=await jsonRequest(relayBase,nonStream.path,{method:'POST',body:nonStream.body,headers:{Authorization:`Bearer ${key}`, 'New-Api-Group':retryGroup}});
    assert.equal(retried.status,200,'retry returns complete response');
    let retryAfter;for(let attempt=0;attempt<100;attempt++){retryAfter=await management(`/api/token/${token.id}`);const rows=await management(`/api/log/?type=2&token_name=${encodeURIComponent(label)}&page_size=100`);if(rows.total===2&&retryAfter.used_quota-retryBefore.used_quota===rows.items[0].quota)break;await new Promise(resolve=>setTimeout(resolve,100));}
    const retry={attempts:connections.slice(retryStart).map(row=>row.key),charge:retryAfter.used_quota-retryBefore.used_quota};
    assert.deepEqual(retry.attempts,['Bearer local-retry-first','Bearer local-retry-second'],'503 retries once through lower-priority healthy channel');assert.equal(retry.charge,20,'one final charge, no double reservation');assert.equal(retryAfter.remain_quota+retryAfter.used_quota,1000000,'retry preserves budget');
    const retryChannels=await management('/api/channel/?page_size=100');for(const channel of retryChannels.items.filter(channel=>channel.name===`${label}-first`||channel.name===`${label}-second`))await management(`/api/channel/${channel.id}`,{method:'DELETE'});await management('/api/channel/fix',{method:'POST',body:{}});
    report.fixtures.push({engine:item.engine,port:item.port,relayPort:item.relayPort??item.port,partial,retry,refundPassed:true,passed:true});
  }
  for(const engine of new Set(report.fixtures.map(fixture=>fixture.engine))){const rows=report.fixtures.filter(fixture=>fixture.engine===engine);if(rows.length===2)assert.deepEqual(rows[0].partial,rows[1].partial,`${engine} Go/native partial accounting matches`);}
  report.passed=true;
}catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;}
finally{await new Promise(resolve=>{upstream.close(resolve);upstream.closeAllConnections();});await fs.writeFile(path.resolve(configuration.output??'tools/relay-fixture/db-matrix/failure-paths.local.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,fixtures:report.fixtures,error:report.error}));}
