import { afterEach, expect, it, vi } from "vitest";
import dns from "node:dns";
import { Readable } from "node:stream";
import fetch from "node-fetch";
import { createTrace, runWithTrace } from "./trace.js";
import { tryFetch } from "./ssrf.js";
vi.mock("node-fetch",()=>({default:vi.fn()}));
afterEach(()=>vi.restoreAllMocks());
it("keeps correlation local to external websites and rejects private redirects with DNS pinning intact",async()=> {
 vi.spyOn(console,"log").mockImplementation(()=>{});vi.spyOn(dns.promises,"lookup").mockResolvedValue([{address:"93.184.215.14",family:4}] as never);
 vi.mocked(fetch).mockResolvedValueOnce({ok:true,status:200,body:Readable.from([Buffer.from("fixture")])} as never);
 const trace=createTrace("website-test","internal");expect(await runWithTrace(trace,()=>tryFetch("https://example.com"))).toMatchObject({ok:true,text:"fixture"});
 const options=vi.mocked(fetch).mock.calls[0][1]!;expect(options.headers).toBeUndefined();expect(options.redirect).toBe("manual");expect(options.agent).toBeDefined();
 vi.mocked(fetch).mockClear();vi.mocked(fetch).mockResolvedValueOnce({ok:false,status:302,headers:{get:()=>"http://127.0.0.1/secret"}} as never);
 expect(await runWithTrace(trace,()=>tryFetch("https://example.com"))).toMatchObject({ok:false,status:0});expect(fetch).toHaveBeenCalledTimes(1);
});
