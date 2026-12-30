import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { claudeReader, codexReaders, replyReader } from "../../src/server/sessions/reply-reader.ts";
import { formatReply, question } from "../../src/shared/reply-format.ts";
import type { Message, Wire, Work } from "../../src/shared/types.ts";

const rows: Message[] = [
  { id: "u1", role: "user", text: "Раньше" },
  { id: "a1", role: "assistant", text: "Первый ответ" },
  { id: "u2", role: "user", text: "Какие варианты?" },
  {
    id: "a2",
    role: "assistant",
    text: "Первый — тест. Второй — архив.",
    work: { secret: "скрыто" } as unknown as Work,
  },
  { id: "u3", role: "user", text: "Позже" },
  { id: "a3", role: "assistant", text: "Дальше" },
];
const ref = {
  kind: "quote",
  id: "local",
  source: { messageId: "a2", turnId: "u2", bodyOffsets: { startOffset: 1 } },
  text: "Второй",
  annotation: "Что это?",
};
const prompt = formatReply([ref], "");
const codex =
  "# Response annotations:\n<response-annotations>\n" +
  JSON.stringify([ref]) +
  "\n</response-annotations>\n\n## My request:\n";

test("Shared format: plain messages and multiline quotes round-trip without Codex metadata", () => {
  assert.equal(formatReply([], "Обычный запрос"), "Обычный запрос");
  assert.doesNotMatch(prompt, /codex|offset|local|turnId|архив/i);
  const more = { ...ref, text: "</reply_to>\n\n> x", annotation: "первая\n\nвторая" };
  const decoded = question(formatReply([ref, more], "/test\nзапрос"));
  assert.equal(decoded.text, "/test\nзапрос");
  assert.equal(decoded.refs![1].text, more.text);
  assert.equal(decoded.refs![1].annotation, more.annotation);
  assert.equal(question(prompt).text, "");
  assert.ok(replyReader(rows, codex));
  assert.equal(question(codex).refs![0].id, "local");
  assert.equal(replyReader(rows, "plain"), undefined);
});

interface ToolAnswer {
  isError?: boolean;
  content: { text: string }[];
}
async function exercise(client: Client) {
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((x) => x.name),
    ["read_message"],
  );
  const call = (id: string, neighbors = false) =>
    client.callTool({
      name: "read_message",
      arguments: { message_id: id, neighbors },
    }) as Promise<ToolAnswer>;
  const pair = await call("a2");
  assert.doesNotMatch(pair.content[0].text, /скрыто/);
  assert.deepEqual(
    JSON.parse(pair.content[0].text).messages.map((x: Wire) => x.text),
    rows.slice(2, 4).map((x) => x.text),
  );
  assert.equal(JSON.parse((await call("a2", true)).content[0].text).messages.length, 6);
  assert.equal((await call("a3")).isError, true);
  assert.equal((await call("unknown")).isError, true);
}
test("Claude Agent SDK in-process MCP reads only a quoted exchange", async (t) => {
  const client = new Client({ name: "test", version: "1" });
  const pair = InMemoryTransport.createLinkedPair();
  const sdk = claudeReader(replyReader(rows, prompt)!);
  t.after(() => client.close());
  await sdk.instance.connect(pair[0]);
  await client.connect(pair[1]);
  await exercise(client);
});
test("Codex HTTP MCP uses turn-scoped authorization", async (t) => {
  const registry = codexReaders();
  const server = createServer((req, res) => registry.handle(req, res));
  await new Promise<void>((resolve, reject) =>
    server.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  t.after(() => server.close());
  const lease = registry.open((server.address() as AddressInfo).port, replyReader(rows, prompt));
  const url = new URL(lease.config.url);
  const client = new Client({ name: "test", version: "1" });
  t.after(() => client.close());
  assert.equal((await fetch(url)).status, 403);
  const headers = lease.config.http_headers;
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  await exercise(client);
  lease.close();
  assert.equal((await fetch(url, { headers })).status, 403);
});

test("Queue edits preserve reference and keep it out of the editable text", async () => {
  const { queueView, changeQueue } = await import("../../src/server/codex/native-queue.ts");
  for (const request of ["", "Что поменялось?"]) {
    const item = {
      id: "1",
      clientUserMessageId: "q",
      input: [{ type: "text", text: formatReply([ref], request) }],
    };
    const view = queueView([item]);
    assert.equal(view.items[0].text, request);
    let sent: string | undefined;
    const rpc = async (method: string, args: Wire) => {
      if (method === "thread/queue/list") return { data: [item] };
      if (method === "thread/queue/update") sent = args.input[0].text;
    };
    await changeQueue(rpc, "thread", {
      op: "edit",
      key: item.id,
      version: view.version,
      text: "Новый вопрос",
    });
    assert.equal(sent, formatReply([ref], "Новый вопрос"));
  }
});
