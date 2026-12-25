import assert from "node:assert/strict";
import test from "node:test";
import { parseHeartbeatUrl, sendHeartbeat } from "./heartbeat.mjs";

test("未設定・空・不正・http以外のURLは無効として扱う", () => {
  for (const value of [undefined, null, "", "   ", "not a url", "http://hc-ping.com/abc", "ftp://example.com/x"]) {
    assert.equal(parseHeartbeatUrl(value), null);
  }
});

test("https URLだけを有効として返す", () => {
  assert.equal(parseHeartbeatUrl(" https://hc-ping.com/abc "), "https://hc-ping.com/abc");
});

test("URLが無効なら何も送らない", async () => {
  let called = false;
  const result = await sendHeartbeat(null, { fetchImpl: async () => { called = true; } });
  assert.deepEqual(result, { sent: false, reason: "disabled" });
  assert.equal(called, false);
});

test("成功時はGETで1回送る", async () => {
  const calls = [];
  const result = await sendHeartbeat("https://hc-ping.com/abc", {
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method });
      return { ok: true, status: 200 };
    },
  });
  assert.deepEqual(result, { sent: true });
  assert.deepEqual(calls, [{ url: "https://hc-ping.com/abc", method: "GET" }]);
});

test("応答が失敗でも例外を投げず理由だけ返す", async () => {
  const result = await sendHeartbeat("https://hc-ping.com/abc", {
    fetchImpl: async () => ({ ok: false, status: 500 }),
  });
  assert.deepEqual(result, { sent: false, reason: "status_500" });
});

test("通信エラー・タイムアウトでも例外を投げない", async () => {
  const error = new Error("boom");
  error.name = "TimeoutError";
  const result = await sendHeartbeat("https://hc-ping.com/abc", {
    fetchImpl: async () => { throw error; },
  });
  assert.deepEqual(result, { sent: false, reason: "TimeoutError" });
});
