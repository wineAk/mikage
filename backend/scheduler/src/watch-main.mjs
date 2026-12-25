import http from "node:http";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { getWatchSlotStart, millisecondsUntilNextMinute, parseWatchConfig, runWatchTick } from "./watch-scheduler.mjs";
import { isWatchSchedulerHealthy, writeSchedulerHealthResponse } from "./scheduler-health.mjs";
import { loadSchedulerState, saveSchedulerState } from "./scheduler-state.mjs";
import { parseHeartbeatUrl, sendHeartbeat } from "./heartbeat.mjs";

// 遠方(ドイツなど)のサーバーは往復遅延が約250msあり、Nodeの既定(250ms)ではIPv4/IPv6の切り替え前に
// 接続が打ち切られてETIMEDOUTになる。IPv6が届かない環境でも通信できるよう、待ち時間を延ばす。
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);

const watchConfig = parseWatchConfig(process.env);
// 未設定なら心拍は送らない。URLは秘密として扱い、ログに出さない。
const heartbeatUrl = parseHeartbeatUrl(process.env.WATCH_HEARTBEAT_URL);
if (process.env.WATCH_HEARTBEAT_URL && !heartbeatUrl) {
  console.error(JSON.stringify({ event: "watch_heartbeat_url_invalid" }));
}
const schedulerEnabled = watchConfig !== null;
const port = Number(process.env.HEALTH_PORT ?? "3200");
const stateFilePath = process.env.HEALTH_STATE_FILE ?? "/var/lib/mikage-watch/state.json";
const health = await loadSchedulerState(stateFilePath, {
  startedAt: new Date().toISOString(),
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastStatus: null,
  pendingSlotStart: null,
});
health.pendingSlotStart = null;
await saveSchedulerState(stateFilePath, health);
const healthServer = http.createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/health") {
    response.writeHead(404).end();
    return;
  }
  writeSchedulerHealthResponse(response, health, !schedulerEnabled || isWatchSchedulerHealthy(health));
});

await new Promise((resolve, reject) => {
  healthServer.once("error", reject);
  healthServer.listen(port, "127.0.0.1", resolve);
});

let stopping = false;
let resolveDisabled;
const stop = () => {
  stopping = true;
  healthServer.close();
  resolveDisabled?.();
};
async function persistHealth() {
  try {
    await saveSchedulerState(stateFilePath, health);
  } catch {
    health.lastStatus = "failed";
    health.lastErrorName = "SchedulerStatePersistenceError";
    console.error(JSON.stringify({ event: "watch_health_state_failed" }));
  }
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

if (!watchConfig) {
  console.info(JSON.stringify({ event: "watch_scheduler_disabled" }));
  await new Promise((resolve) => {
    resolveDisabled = resolve;
    if (stopping) resolve();
  });
}

while (!stopping) {
  await sleep(millisecondsUntilNextMinute());
  if (stopping) break;

  const slotStart = getWatchSlotStart(health.pendingSlotStart);
  health.pendingSlotStart = slotStart;
  health.lastAttemptAt = new Date().toISOString();
  try {
    const result = await runWatchTick({ ...watchConfig, slotStart });
    health.lastStatus = result.ok ? "succeeded" : "failed";
    health.lastHttpStatus = result.status;
    delete health.lastErrorName;
    if (result.ok) {
      health.pendingSlotStart = null;
      health.lastSuccessAt = health.lastAttemptAt;
      console.info(JSON.stringify({ event: "watch_tick_succeeded", at: health.lastAttemptAt, status: result.status }));
      const heartbeat = await sendHeartbeat(heartbeatUrl);
      if (!heartbeat.sent && heartbeat.reason !== "disabled") {
        console.error(JSON.stringify({ event: "watch_heartbeat_failed", reason: heartbeat.reason }));
      }
    } else {
      console.error(JSON.stringify({ event: "watch_tick_failed", at: health.lastAttemptAt, status: result.status }));
    }
  } catch (error) {
    health.lastStatus = "failed";
    health.lastErrorName = error instanceof Error ? error.name : "UnknownError";
    console.error(JSON.stringify({ event: "watch_tick_failed", at: health.lastAttemptAt, error: health.lastErrorName }));
  }
  await persistHealth();
}
