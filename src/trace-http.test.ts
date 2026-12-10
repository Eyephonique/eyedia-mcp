import { afterAll, beforeAll, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer as netServer } from "node:net";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PageSpeedService } from "./pagespeed/service.js";
import { normalizeResponse, PageSpeedConnector } from "./connectors/pagespeed.js";
import { config, fixture } from "./pagespeed/fixture.test-helper.js";
const remote="00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
const gateway="synthetic-trace-gateway",clientKey="synthetic-trace-client",other="synthetic-other-owner";
let child:ChildProcess, base:string,dir:string,logs="",errors="",reportId:string;
function events():Record<string,any>[] { return logs.split("\n").flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}); }
async function waitFor(test:()=>boolean) {for(let n=0;n<500;n++){if(test())return;await delay(20);}throw new Error(`trace event/startup timeout ${errors}`);}
beforeAll(async()=> {
 dir=mkdtempSync(join(tmpdir(),"eyedia-trace-http-"));const storePath=join(dir,"reports.sqlite");
 const service=new PageSpeedService({...config(),storePath},undefined,{analyze:async()=>normalizeResponse(fixture()),close:()=>{}} as unknown as PageSpeedConnector);
 reportId=(await service.analyze({owner:createHash("sha256").update(clientKey).digest("hex")},"https://example.com/public","mobile")).report_id;await service.close();
 const listener=netServer();await new Promise<void>(resolve=>listener.listen(0,"127.0.0.1",resolve));const port=(listener.address() as {port:number}).port;await new Promise<void>(resolve=>listener.close(()=>resolve()));base=`http://127.0.0.1:${port}`;
 child=spawn(process.execPath,["--import","tsx/esm","src/index.ts"],{env:{...process.env,MODE:"http",PORT:String(port),API_KEYS:`${gateway},${clientKey},${other}`,TRACE_GATEWAY_KEY_SHA256:createHash("sha256").update(gateway).digest("hex"),PAGESPEED_ENABLED:"true",PAGESPEED_API_KEY:"synthetic-unused-provider-key",PAGESPEED_STORE_PATH:storePath},stdio:["ignore","pipe","pipe"]});
 child.stdout!.on("data",chunk=>{logs+=chunk;});child.stderr!.on("data",chunk=>{errors+=chunk;});await waitFor(()=>logs.includes("HTTP server running"));
},15000);
afterAll(async()=> {if(child?.exitCode===null){child.kill("SIGTERM");await new Promise<void>(resolve=>child.once("exit",()=>resolve()));expect(child.exitCode).toBe(0);}if(dir)rmSync(dir,{recursive:true,force:true});});
async function post(method:string, key?:string, trace=remote, endpoint="/mcp",params?:object) {
 const res=await fetch(base+endpoint,{method:"POST",headers:{"content-type":"application/json",traceparent:trace,tracestate:"vendor=synthetic-secret",baggage:"secret=synthetic-secret",...(key?{authorization:`Bearer ${key}`}:{})},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
 const text=await res.text();return {status:res.status,parent:res.headers.get("traceparent")!,text};
}
it("only the explicitly authorized gateway credential continues incoming context",async()=> {
 const trusted=await post("tools/list",gateway),normal=await post("tools/list",clientKey),publicRequest=await post("tools/list");
 const noHeader=await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:99,method:"tools/list"})});
 expect(noHeader.status).toBe(200);expect(noHeader.headers.get("traceparent")).toMatch(/^00-[a-f0-9]{32}-[a-f0-9]{16}-00$/);await noHeader.text();
 expect(trusted.status).toBe(200);expect(trusted.parent.slice(3,35)).toBe(remote.slice(3,35));expect(trusted.parent.slice(36,52)).not.toBe(remote.slice(36,52));expect(trusted.parent.endsWith("-00")).toBe(true);
 expect(normal.parent.slice(3,35)).not.toBe(remote.slice(3,35));expect(publicRequest.parent.slice(3,35)).not.toBe(remote.slice(3,35));
 await waitFor(()=>events().some(e=>e.event_type==="trace_request"&&e.span_id===trusted.parent.slice(36,52)));
 expect(events().find(e=>e.event_type==="trace_request"&&e.span_id===trusted.parent.slice(36,52))?.parent_span_id).toBe(remote.slice(36,52));
});
it("starts fresh traces for duplicate, malformed and unsupported headers without changing RPC behavior",async()=> {
 for(const value of ["bad",remote+"x",remote.replace(/^00/,"01"),remote.replace(remote.slice(3,35),"0".repeat(32)),remote+", "+remote]) {
  const res=await post("tools/list",gateway,value);expect(res.status).toBe(200);expect(res.parent.slice(3,35)).not.toBe(remote.slice(3,35));
 }
 const parent=await new Promise<string>((resolve,reject)=> {
  const r=request(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${gateway}`,traceparent:[remote,remote]}},res=>{res.resume();res.once("end",()=>resolve(String(res.headers.traceparent)));});r.on("error",reject);r.end(JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/list"}));
 });expect(parent.slice(3,35)).not.toBe(remote.slice(3,35));
});
it("does not grant authorization or trust from trace IDs or client identity claims",async()=> {
 const res=await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer invalid-synthetic",traceparent:remote,"user-agent":"eyedia-mcp-gateway","x-eyedia-gateway":"true"},body:JSON.stringify({jsonrpc:"2.0",id:4,method:"resources/read",params:{uri:`pagespeed://reports/${reportId}`}})});
 expect(res.status).toBe(401);expect(res.headers.get("traceparent")?.slice(3,35)).not.toBe(remote.slice(3,35));
});
it("correlates all registered MCP methods, parallel sessions, owner-isolated reports and later reads",async()=> {
 const headersA:string[]=[],headersB:string[]=[];
 const connect=async(key:string,parents:string[])=> {
  const client=new Client({name:"trace-client",version:"1"});
  const transport=new StreamableHTTPClientTransport(new URL(base+"/mcp"),{fetch:async(url,init)=> {
    const headers=new Headers(init?.headers);headers.set("authorization",`Bearer ${key}`);headers.set("traceparent",remote);
    const res=await fetch(url,{...init,headers});if(init?.method==="POST")parents.push(res.headers.get("traceparent")!);return res;
  }});await client.connect(transport);return client;
 };
 const a=await connect(clientKey,headersA),b=await connect(other,headersB);
 try {
  await Promise.all([a.listTools(),b.listTools(),a.listResources(),a.listResourceTemplates(),a.listPrompts()]);
  await a.getPrompt({name:"website_performance_audit",arguments:{url:"https://example.com/public"}});
  await a.readResource({uri:"pagespeed://metrics"});
  const result=await a.callTool({name:"check_website_performance",arguments:{url:"https://example.com/public"}});
  expect(result.isError).not.toBe(true);expect(result.structuredContent).toMatchObject({cached:true,report_id:reportId});
  await a.readResource({uri:`pagespeed://reports/${reportId}`});await expect(b.readResource({uri:`pagespeed://reports/${reportId}`})).rejects.toThrow("Report unavailable");
  expect(new Set([...headersA,...headersB].map(x=>x.slice(3,35))).size).toBe(headersA.length+headersB.length);
  await waitFor(()=>events().some(e=>e.operation==="mcp.prompts/get"));
  const operations=new Set(events().filter(e=>e.event_type==="trace_span").map(e=>e.operation));
  for(const name of ["initialize","tools/list","tools/call","resources/list","resources/read","resources/templates/list","prompts/list","prompts/get"])expect(operations.has(`mcp.${name}`)).toBe(true);
  await waitFor(() => { const snapshot=events(); return snapshot.filter(e=>e.event_type==="trace_span"&&String(e.operation).startsWith("mcp.")).every(e=>snapshot.some(r=>r.event_type==="trace_request"&&r.span_id===e.parent_span_id)); });
  const requests=events().filter(e=>e.event_type==="trace_request");
  for(const e of events().filter(e=>e.event_type==="trace_span"&&String(e.operation).startsWith("mcp."))) {
   const root=requests.find(r=>r.trace_id===e.trace_id);expect(root).toBeDefined();expect(e.parent_span_id).toBe(root?.span_id);expect(e.request_id).toBe(root?.request_id);
  }
  expect(logs).not.toContain("synthetic-unused-provider-key");expect(logs).not.toContain("synthetic-secret");expect(logs).not.toContain(gateway);
 } finally {await a.close();await b.close();}
},15000);
it("joins A2A to a trusted gateway parent and keeps malformed-body status unchanged",async()=> {
 const res=await post("SendMessage",gateway,remote,"/a2a",{message:{parts:[{structuredData:{skill:"check_llms_txt",url:"http://127.0.0.1"}}]}});
 expect(JSON.parse(res.text).result.status.state).toBe("TASK_STATE_COMPLETED");expect(res.parent.slice(3,35)).toBe(remote.slice(3,35));
 await waitFor(()=>events().some(e=>e.operation==="a2a.SendMessage"));
 const e=events().filter(e=>e.operation==="a2a.SendMessage").at(-1)!;expect(e.parent_span_id).toBe(res.parent.slice(36,52));expect(e.trace_id).toBe(remote.slice(3,35));
 const bad=await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json"},body:"{"});expect(bad.status).toBe(400);expect(bad.headers.get("traceparent")).toMatch(/^00-/);
});
it("stdio requests keep independent traces and all trace logs off protocol stdout",async()=> {
 let stderr="";const client=new Client({name:"trace-stdio",version:"1"});
 const transport=new StdioClientTransport({command:process.execPath,args:["--import","tsx/esm","src/index.ts","--stdio"],stderr:"pipe",env:{PAGESPEED_STORE_PATH:join(dir,"stdio.sqlite"),PAGESPEED_API_KEY:"",TRACE_GATEWAY_KEY_SHA256:""}});
 transport.stderr?.on("data",chunk=>{stderr+=chunk;});
 try {
  await client.connect(transport);await Promise.all([client.listTools(),client.listResources(),client.listResourceTemplates(),client.listPrompts()]);await client.readResource({uri:"pagespeed://metrics"});
  await client.callTool({name:"check_llms_txt",arguments:{url:"http://127.0.0.1"}});
  await waitFor(()=>stderr.includes('"operation":"mcp.tools/call"'));
  const traces=stderr.split("\n").flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}).filter(e=>e.event_type==="trace_request");
  expect(traces.length).toBeGreaterThanOrEqual(7);expect(new Set(traces.map(e=>e.trace_id)).size).toBe(traces.length);expect(traces.every(e=>e.transport==="stdio")).toBe(true);
 } finally {await client.close();await transport.close();}
},15000);
