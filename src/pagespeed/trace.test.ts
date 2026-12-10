import { afterEach, beforeEach, expect, it, vi } from "vitest";
import dns from "node:dns";
import fetch, { Response } from "node-fetch";
import { setTimeout as delay } from "node:timers/promises";
import { PageSpeedConnector } from "../connectors/pagespeed.js";
import { PageSpeedService } from "./service.js";
import { config, fixture } from "./fixture.test-helper.js";
import { createTrace, currentTrace, runWithTrace } from "../trace.js";
import { ReportStore } from "./store.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
beforeEach(()=> {vi.spyOn(dns.promises,"lookup").mockResolvedValue([{address:"93.184.215.14",family:4}] as never);});
afterEach(()=>vi.restoreAllMocks());
it("isolates parallel mobile/desktop cache misses, persistence and later cache reads", async()=> {
  const log=vi.spyOn(console,"log").mockImplementation(()=>{}), seen:Record<string,string>={};
  const http=vi.fn().mockImplementation(async (url:URL, options:Record<string,unknown>)=> {
    const strategy=url.searchParams.get("strategy")!;seen[strategy]=currentTrace()!.traceId;
    expect(Object.keys(options.headers as object)).toEqual(["X-Goog-Api-Key"]);
    await delay(strategy==="mobile"?12:2); expect(currentTrace()?.traceId).toBe(seen[strategy]);
    return new Response(JSON.stringify(fixture()));
  });
  const dir=mkdtempSync(join(tmpdir(),"eyedia-trace-store-")), cfg={...config(),rate:10,storePath:join(dir,"reports.sqlite")};
  const service=new PageSpeedService(cfg,undefined,new PageSpeedConnector(cfg,http as typeof fetch));
  const mobile=createTrace("test.mobile","internal"), desktop=createTrace("test.desktop","internal");
  try {
    const [m,d]=await Promise.all([runWithTrace(mobile,()=>service.analyze({owner:"synthetic-owner",requestId:mobile.requestId},"https://example.com/public","mobile")),runWithTrace(desktop,()=>service.analyze({owner:"synthetic-owner",requestId:desktop.requestId},"https://example.com/public","desktop"))]);
    expect(seen).toEqual({mobile:mobile.traceId,desktop:desktop.traceId}); expect(http).toHaveBeenCalledTimes(2);
    expect(service.store.get("other-owner",m.report_id)).toBeUndefined();
    const read=createTrace("later","internal");
    const cached=await runWithTrace(read,()=>service.analyze({owner:"synthetic-owner",requestId:read.requestId},"https://example.com/public","mobile"));
    expect(cached.cached).toBe(true);expect(cached.report_id).toBe(m.report_id);expect(http).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(cached)).not.toContain("trace_id");
    const events=log.mock.calls.map(c=>JSON.parse(String(c[0])));
    expect(events.find(e=>e.event_type==="connector_cache_hit").trace_id).toBe(read.traceId);
    for (const [strategy,root] of [["mobile",mobile],["desktop",desktop]] as const) {
      expect(events.find(e=>e.event_type==="connector_api_success"&&e.strategy===strategy).trace_id).toBe(root.traceId);
      expect(events.find(e=>e.event_type==="pagespeed_report_created"&&e.strategy===strategy).trace_id).toBe(root.traceId);
    }
    await service.close();const reopened=new ReportStore(cfg);expect(reopened.get("synthetic-owner",m.report_id)?.report_id).toBe(m.report_id);expect(reopened.get("synthetic-owner",d.report_id)?.strategy).toBe("desktop");reopened.close();
    expect(currentTrace()).toBeUndefined();
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
it("keeps a deduplicated waiter on its own request trace",async()=> {
 const log=vi.spyOn(console,"log").mockImplementation(()=>{});
 const http=vi.fn().mockImplementation(async()=> {await delay(10);return new Response(JSON.stringify(fixture()));});
 const cfg={...config(),rate:10},service=new PageSpeedService(cfg,undefined,new PageSpeedConnector(cfg,http as typeof fetch));
 const first=createTrace("first","internal"),second=createTrace("second","internal");
 try {
 const [a,b]=await Promise.all([runWithTrace(first,()=>service.analyze({owner:"owner"},"https://example.com","mobile")),runWithTrace(second,()=>service.analyze({owner:"owner"},"https://example.com","mobile"))]);
 expect(a.report_id).toBe(b.report_id);expect(b.delivery.kind).toBe("deduplicated");expect(http).toHaveBeenCalledTimes(1);
 const events=log.mock.calls.map(c=>JSON.parse(String(c[0])));expect(events.find(e=>e.event_type==="connector_request_deduplicated").trace_id).toBe(second.traceId);expect(events.find(e=>e.event_type==="connector_api_success").trace_id).toBe(first.traceId);
 } finally {await service.close();}
});
it("correlates retries, backoff, quota rejection and DNS deadlines without leaking provider data",async()=> {
 const log=vi.spyOn(console,"log").mockImplementation(()=>{});
 const http=vi.fn().mockResolvedValueOnce(new Response("synthetic-secret",{status:500})).mockResolvedValue(new Response(JSON.stringify(fixture())));
 const c=new PageSpeedConnector({...config(),retries:1},http as typeof fetch,async()=>{}),root=createTrace("retry","internal");
 await runWithTrace(root,()=>c.analyze("https://example.com"));c.close();
 const events=log.mock.calls.map(c=>JSON.parse(String(c[0])));expect(events.filter(e=>e.operation==="pagespeed.api").map(e=>e.status)).toEqual(["failure","success"]);expect(events.find(e=>e.operation==="pagespeed.backoff").trace_id).toBe(root.traceId);
 vi.mocked(dns.promises.lookup).mockImplementation(()=>new Promise(()=>{}));
 const unused=vi.fn(),deadline=new PageSpeedConnector({...config(),totalTimeout:5},unused as typeof fetch);
 await expect(runWithTrace(createTrace("timeout","internal"),()=>deadline.analyze("https://example.com"))).rejects.toThrow("analysis_deadline_exceeded");deadline.close();expect(unused).not.toHaveBeenCalled();expect(currentTrace()).toBeUndefined();
 expect(JSON.stringify(log.mock.calls)).not.toContain("synthetic-secret");
});
it("keeps quota failures in the rejecting request and never calls the provider",async()=> {
 const log=vi.spyOn(console,"log").mockImplementation(()=>{}),http=vi.fn();
 const cfg={...config(),rate:1},store=new ReportStore(cfg);store.reserve("owner");
 const service=new PageSpeedService(cfg,store,new PageSpeedConnector(cfg,http as typeof fetch)),root=createTrace("limited","internal");
 try {
  await expect(runWithTrace(root,()=>service.analyze({owner:"owner"},"https://example.com","mobile"))).rejects.toThrow("connector_rate_limited");
  expect(http).not.toHaveBeenCalled();expect(currentTrace()).toBeUndefined();
  const events=log.mock.calls.map(c=>JSON.parse(String(c[0])));expect(events.find(e=>e.event_type==="connector_rate_limited").trace_id).toBe(root.traceId);expect(events.find(e=>e.operation==="report.reserve").status).toBe("failure");
 } finally {await service.close();}
});
