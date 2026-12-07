import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { openDb } from '../src/database/connection.ts';
import { migrate } from '../src/database/migrate.ts';
import { requestHandler } from '../src/server/router.ts';

test('Streamable HTTP uses independent credentials and enforces grants, paging and revocation',async()=>{
  process.env.DB_DRIVER='sqlite';
  process.env.SQLITE_PATH=':memory:';
  const db=await openDb();
  await migrate(db);
  const server=createServer(requestHandler(db,'fixture-password',null));
  server.listen(0,'127.0.0.1');
  try{
    await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    const post=(path,data,headers={})=>fetch(base+path,{method:'POST',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...headers},body:JSON.stringify(data)});
    const setup=await post('/api/login',{password:'fixture-password'},{'x-workspace':'1'});
    assert.equal(setup.status,200);
    const admin={cookie:setup.headers.get('set-cookie').split(';')[0],'x-workspace':'1'};
    const init={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',
      capabilities:{},clientInfo:{name:'workspace-test',version:'1'}}};
    assert.equal((await post('/mcp',init)).status,404);
    const config=await fetch(base+'/api/mcp',{method:'PUT',headers:{...admin,'content-type':'application/json'},
      body:JSON.stringify({enabled:true,maxItems:1,disabledTools:['workspace_delete_task']})});
    assert.equal(config.status,200);
    assert.equal((await post('/mcp',init,admin)).status,401);
    assert.equal((await post('/api/mcp/tokens',{label:'denied',tools:['workspace_list_tasks']},{'x-workspace':'1'})).status,401);
    const issue=async tools=>{
      const response=await post('/api/mcp/tokens',{label:'fixture',tools},admin);
      assert.equal(response.status,201);
      return response.json();
    };
    const writer=await issue(['workspace_create_task']);
    const reader=await issue(['workspace_list_tasks','workspace_delete_task']);
    const headers=key=>({authorization:'Bearer '+key.token,'mcp-protocol-version':'2025-11-25'});
    const result=async (key,method,params={})=>{
      const response=await post('/mcp',{jsonrpc:'2.0',id:2,method,params},headers(key));
      assert.equal(response.status,200);
      if(response.headers.get('content-type').includes('text/event-stream')){
        const event=(await response.text()).split(/\r?\n/).find(line=>line.startsWith('data: '));
        return JSON.parse(event.slice(6));
      }
      return response.json();
    };
    assert.equal((await post('/mcp',init,{...headers(reader),origin:'https://untrusted.example'})).status,403);
    assert.equal((await post('/mcp',init,headers(reader))).status,200);
    assert.equal((await post('/mcp',init,headers(writer))).status,200);
    assert.deepEqual((await result(reader,'tools/list')).result.tools.map(tool=>tool.name),['workspace_list_tasks']);
    const modern=await post('/mcp',{jsonrpc:'2.0',id:3,method:'tools/list',params:{_meta:{
      'io.modelcontextprotocol/protocolVersion':'2026-07-28',
      'io.modelcontextprotocol/clientCapabilities':{},
      'io.modelcontextprotocol/clientInfo':{name:'workspace-test',version:'1'},
    }}},{authorization:'Bearer '+reader.token,'mcp-protocol-version':'2026-07-28','mcp-method':'tools/list'});
    assert.equal(modern.status,200);
    assert.equal((await modern.text()).includes('workspace_list_tasks'),true);
    const call=(key,name,args)=>result(key,'tools/call',{name,arguments:args});
    const forbidden=await call(reader,'workspace_create_task',{id:randomUUID(),record:{title:'禁止'}});
    assert.ok(forbidden.error||forbidden.result?.isError);
    for(const title of ['受信した通知','予定確認']){
      const created=await call(writer,'workspace_create_task',{id:randomUUID(),record:{title}});
      assert.equal(created.result.isError??false,false,JSON.stringify(created));
      assert.ok(created.result.structuredContent.data.id);
    }
    const first=(await call(reader,'workspace_list_tasks',{})).result.structuredContent.data;
    assert.equal(first.items.length,1);
    assert.equal(first.nextOffset,1);
    const second=(await call(reader,'workspace_list_tasks',{offset:first.nextOffset})).result.structuredContent.data;
    assert.equal(second.nextOffset,null);
    assert.notEqual(first.items[0].id,second.items[0].id);
    const invalid=await call(reader,'workspace_list_tasks',{limit:2});
    assert.equal(invalid.result.isError,true);
    const revoke=await fetch(base+'/api/mcp/tokens/'+reader.id,{method:'DELETE',headers:admin});
    assert.equal(revoke.status,200);
    assert.equal((await post('/mcp',init,headers(reader))).status,401);
    const logs=await (await fetch(base+'/api/mcp',{headers:admin})).json();
    assert.ok(logs.log.some(item=>item.tool==='workspace_create_task'&&item.status===200));
    assert.ok(!JSON.stringify(logs).includes(writer.token));
  }finally{
    await new Promise(resolve=>server.close(resolve));
    await db.close();
  }
});
