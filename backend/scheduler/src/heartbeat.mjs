// 監視が成功し続けていることを、外部の死活監視(Healthchecks.ioなど)へ知らせる。
// 一定時間この通知が途絶えると、外部サービス側がメールやGoogle Chatで通知する。
// N094自体が止まった場合も、通知の途絶として検知できる。

const HEARTBEAT_TIMEOUT_MS = 10000;

/** 設定値を検証し、https URLだけを返す。未設定や不正な値はnull。 */
export function parseHeartbeatUrl(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * 心拍を1回送る。失敗しても例外は投げない(監視の実行に影響させない)。
 * URLや応答の内容はログに出さない。
 */
export async function sendHeartbeat(url, { fetchImpl = fetch } = {}) {
  if (!url) return { sent: false, reason: "disabled" };
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      signal: AbortSignal.timeout(HEARTBEAT_TIMEOUT_MS),
    });
    return response.ok ? { sent: true } : { sent: false, reason: `status_${response.status}` };
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.name : "UnknownError" };
  }
}
