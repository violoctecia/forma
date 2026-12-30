import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { approvalChannel, codexPolicy, decide } from "../../src/server/access-server.ts";
import { claudeOptions } from "../../src/server/claude/claude-options.ts";
import { claudeTrouble } from "../../src/server/claude/claude-account.ts";
import { runClaude } from "../../src/server/claude/claude-server.ts";
import { runCodex } from "../../src/server/codex/codex-turn.ts";
import type { AnswerStream } from "../../src/server/sessions/turn-stream.ts";
import type { Frame, Wire } from "../../src/shared/types.ts";
import { russian } from "./russian.ts";

test("Permissions expire on disconnect and never cross streams", async () => {
  const a = new EventEmitter(),
    b = new EventEmitter(),
    ids: string[] = [];
  const event = (x: Frame) => {
    if (x.approval) ids.push(x.approval.id);
  };
  const first = approvalChannel(a, event, "ask").ask("one", "a");
  const second = approvalChannel(b, event, "ask").ask("two", "b");
  assert.equal(decide(ids[1], "true"), false);
  assert.equal(decide(ids[1], true), true);
  a.emit("close");
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
  assert.equal(decide(ids[0], true), false);
  assert.equal(decide(ids[1], true), false);
  assert.throws(() => codexPolicy("other"));
  assert.equal(await approvalChannel(b, event, "locked").ask("x", "y"), false);
});

// Exercise the actual SDK and the stdio adapter, with only the child binaries stubbed.
const child = `#!/usr/bin/env node
const line=require("node:readline").createInterface({input:process.stdin});
const send=obj=>console.log(JSON.stringify(obj));
const args=process.argv;
let threadId,turnId="turn",uid;
if(args.includes("auth")) {send({loggedIn:true,authMethod:"claude.ai"});process.exit(0)}
line.on("line",raw=>{
 const m=JSON.parse(raw),reply=result=>send({id:m.id,result});
 if(m.method==="initialize") reply({});
 if(m.method==="account/read")reply({account:{type:"chatgpt"}});
 if(m.method==="thread/resume"){
   threadId=m.params.threadId;
   const type={"danger-full-access":"dangerFullAccess","workspace-write":"workspaceWrite","read-only":"readOnly"}[m.params.sandbox];
   reply({thread:{id:threadId},modelProvider:"openai",model:"test",sandbox:{type},approvalPolicy:m.params.approvalPolicy,approvalsReviewer:m.params.approvalsReviewer});
 }
 if(m.method==="thread/compact/start"||m.method==="review/start"){
   const review=m.method==="review/start";
   if(review && m.params.target.type!=="uncommittedChanges")process.exit(2);
   reply(review?{turn:{id:turnId}}:{});
   send({method:"turn/started",params:{threadId,turn:{id:turnId}}});
   if(review)send({method:"item/completed",params:{threadId,turnId,item:{id:"r",type:"exitedReviewMode",review:"Review result"}}});
   send({method:"turn/completed",params:{threadId,turn:{id:turnId,status:"completed",items:[]}}});
 }
 if(m.method==="turn/start"){
   reply({turn:{id:turnId}});
   send({method:"item/commandExecution/requestApproval",id:"c1",params:{command:"test command",threadId,turnId}});
 }
 if(m.id==="c1")send({method:"turn/completed",params:{threadId,turn:{id:turnId,status:"completed",items:[{id:"answer",type:"agentMessage",text:m.result.decision}]}}});
 if(m.type==="control_request")send({type:"control_response",response:{subtype:"success",request_id:m.request_id,response:{commands:[],models:[]}}});
 if(m.type==="user"){
   uid=args.find(x=>x.startsWith("--resume=")).split("=")[1];
   send({type:"system",subtype:"init",session_id:uid,model:"test"});
   send({type:"control_request",request_id:"q1",request:{subtype:"can_use_tool",tool_name:"Bash",input:{command:"test command"},tool_use_id:"tool"}});
 }
 if(m.type==="control_response"&&m.response.request_id==="q1"){
   send({type:"result",subtype:"success",session_id:uid,is_error:false,result:m.response.response.behavior});
   line.close();
 }
});
`;
test(
  "Resume and round trip one decision per tool with both adapters",
  { timeout: 15000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "forma-access-"));
    const old = process.env.PATH;
    t.after(async () => {
      process.env.PATH = old;
      await rm(root, { recursive: true, force: true });
    });
    for (const name of ["codex", "claude"])
      await writeFile(join(root, name), child, { mode: 0o700 });
    process.env.PATH = root + ":" + old;
    for (const [mode, permission, sandbox, reviewer] of [
      ["ask", "default", "read-only", "user"],
      ["edit", "acceptEdits", "workspace-write", "user"],
      ["auto", "auto", "workspace-write", "auto_review"],
      ["full", "bypassPermissions", "danger-full-access", "user"],
    ] as const) {
      const options = await claudeOptions(root, mode, async () => false);
      assert.equal(options.permissionMode, permission);
      assert.deepEqual(options.settingSources, ["user", "project", "local"]);
      assert.deepEqual(options.tools, { type: "preset", preset: "claude_code" });
      assert.deepEqual(options.systemPrompt, { type: "preset", preset: "claude_code" });
      assert.equal(!!options.allowDangerouslySkipPermissions, mode === "full");
      const policy = codexPolicy(mode);
      assert.equal(policy.sandbox, sandbox);
      assert.equal(policy.approvalsReviewer, reviewer);
      if (mode === "full")
        assert.equal(
          (policy.approvalPolicy as { granular: Record<string, boolean> }).granular
            .mcp_elicitations,
          true,
        );
      const res = new EventEmitter() as EventEmitter & AnswerStream,
        events: Wire[] = [];
      res.write = (raw: string) => events.push(JSON.parse(raw));
      await runCodex(root, randomUUID(), "/compact", res, {
        native: { uid: randomUUID(), cwd: root },
        mode,
      });
      assert.equal(events.at(-1).done, true);
    }
    for (const [text, expected] of [
      ["/compact", "Контекст сжат."],
      ["/review", "Review result"],
    ]) {
      const res = new EventEmitter() as EventEmitter & AnswerStream,
        events: Wire[] = [];
      res.write = (raw: string) => events.push(JSON.parse(raw));
      await runCodex(root, randomUUID(), text, res, { native: { uid: randomUUID(), cwd: root } });
      assert.equal(russian(events.at(-1).text), expected);
    }
    for (const agent of ["Codex", "Claude"])
      for (const allow of [false, true]) {
        const res = new EventEmitter() as EventEmitter & AnswerStream,
          events: Wire[] = [],
          native = { uid: randomUUID(), cwd: root };
        res.write = (raw: string) => {
          const event = JSON.parse(raw);
          events.push(event);
          if (event.approval) queueMicrotask(() => decide(event.approval.id, allow));
        };
        if (agent === "Codex")
          await runCodex(root, randomUUID(), "test", res, {
            native,
            mode: "ask",
            clientId: randomUUID(),
          });
        else await runClaude(root, randomUUID(), "test", res, native, [], "ask");
        const approval = events.find((x) => x.approval)?.approval;
        assert.match(approval.detail, /test command/);
        assert.equal(events.find((x) => x.approvalClosed).approvalClosed, approval.id);
        assert.equal(
          events.at(-1).text,
          agent === "Claude" ? (allow ? "allow" : "deny") : allow ? "accept" : "decline",
        );
        assert.equal(events.at(-1).done, true);
      }
  },
);

test("Codex skill paths come only from enabled native skills, outside quoted text", async () => {
  const { skillInput } = await import("../../src/server/suggestions.ts");
  const rpc = async (method: string) => {
    assert.equal(method, "skills/list");
    return {
      data: [
        {
          skills: [
            { enabled: true, name: "pdf:pdf", path: "/project/pdf/SKILL.md" },
            { enabled: false, name: "hidden", path: "/disabled" },
            { enabled: true, name: "quoted", path: "/quoted" },
          ],
        },
      ],
    };
  };
  const { formatReply } = await import("../../src/shared/reply-format.ts");
  const request = formatReply(
    [{ kind: "quote", text: "$quoted", source: { messageId: "a" } }],
    "Попробуй $pdf:pdf $hidden $unknown",
  );
  assert.deepEqual(await skillInput(rpc, "/project", request), [
    { type: "skill", name: "pdf:pdf", path: "/project/pdf/SKILL.md" },
  ]);
});

test("Subscription limits keep zero usage, skip unknown windows and merge concurrent reads", async () => {
  const { claudeLimits, cachedSubscription } =
    await import("../../src/server/subscription-usage.ts");
  assert.deepEqual(claudeLimits({ rate_limits_available: false }), []);
  const limits = claudeLimits({
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 2, resets_at: "2026-12-20T13:30:00Z" },
      seven_day: { utilization: null },
      model_scoped: [{ display_name: "Fable", utilization: 0 }],
    },
  });
  assert.deepEqual(
    limits.map((x) => x.used),
    [2, 0],
  );
  assert.equal(limits[0].reset, Date.parse("2026-12-20T13:30:00Z") / 1000);
  let reads = 0;
  const load = cachedSubscription(async () => {
    reads++;
    return { limits };
  });
  await Promise.all([load(), load()]);
  assert.equal(reads, 1);
});

test("Login and limits are named only when they stopped the answer", () => {
  assert.match(russian(claudeTrouble(401)!), /входа/);
  assert.match(russian(claudeTrouble(undefined, "authentication_failed")!), /входа/);
  assert.match(russian(claudeTrouble(429, "rate_limit")!), /Лимит/);
  assert.match(russian(claudeTrouble(null, "rate_limit")!), /Лимит/);
  // Claude Code also calls a refusal an authentication failure. Login would not help.
  for (const args of [
    [],
    [403, "authentication_failed"],
    [500, "server_error"],
    [529, "overloaded"],
  ] as Parameters<typeof claudeTrouble>[])
    assert.equal(claudeTrouble(...args), undefined);
});
