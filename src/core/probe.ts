/**
 * Is this endpoint and this key actually usable?
 *
 * One `GET /models`, never a generation: a settings page you are afraid to open is a settings page you
 * stop opening, and a test that bills per click teaches nobody anything. The answer is a sentence, not
 * a status code, because the person reading it wants to know what to do next.
 */

export interface ProbeAnswer {
  ok: boolean;
  provider: string;
  status: number;
  detail: string;
}

/** `GET <base>/models` with the key: reachability and auth in one call, no billing. */
export async function probeModels(
  url: string,
  apiKey: string | undefined,
  provider: string,
  model: string | undefined,
  allowNoKey = false,
): Promise<ProbeAnswer> {
  if (!apiKey && !allowNoKey) {
    return { ok: false, provider, status: 0, detail: "没有 Key。填一个，或设置对应的环境变量。" };
  }
  try {
    const answer = await fetch(url, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {} });
    const where = model ? `模型 ${model}` : "该端点自选模型";
    if (!apiKey) {
      return {
        ok: answer.ok,
        provider,
        status: answer.status,
        detail: answer.ok
          ? `端点可用，未用 Key（${where}）。`
          : `端点可达，但被拒：HTTP ${answer.status}。`,
      };
    }
    return {
      ok: answer.ok,
      provider,
      status: answer.status,
      detail: answer.ok
        ? `端点与 Key 都能用（${where}）。`
        : `端点可达，但 Key 或权限被拒：HTTP ${answer.status}。`,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      status: 0,
      detail: `连不上 ${url}：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
