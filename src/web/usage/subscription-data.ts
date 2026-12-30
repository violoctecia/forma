import { t, tn } from "../language.ts";
import { live, query } from "../sessions/query.ts";
import type { Agent, Limit, Subscription } from "../../shared/types.ts";

// Model-specific allowances (e.g. Fable) belong in the details, not in the
// account indicator. Compare window lengths, not reset dates or percentages.
export function shortestLimit(limits: Limit[], now = Date.now()) {
  let result: Limit | undefined;
  for (const row of limits) {
    if (row.name || !Number.isFinite(row.minutes) || row.minutes <= 0 || !Number.isFinite(row.used))
      continue;
    if (row.reset! > 0 && row.reset! * 1000 <= now) continue;
    if (!result || row.minutes < result.minutes) result = row;
  }
  return result;
}

export function limitPeriod(minutes: number) {
  if (!minutes) return t("Limit");
  if (minutes % 1440 === 0) return tn("days", minutes / 1440);
  return minutes % 60 === 0 ? tn("hours", minutes / 60) : tn("minutes", minutes);
}

// "calm" for the indicator, true for the details.
type Watch = boolean | "calm";

// The compact meter and its details share a single request and refresh timer.
export function subscriptionData(agent: Agent, render: (data?: Subscription) => void) {
  let watching: Watch = false,
    pending: Promise<Subscription> | null | undefined,
    data: Subscription | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    stale = 0,
    expires = 0;

  function refresh() {
    clearTimeout(timer);
    if (!live || !watching || document.hidden || pending) return;
    // Each check starts the provider's program. An indicator that is always on
    // screen can wait longer than the open details.
    const wait = Math.max(expires, watching === "calm" ? stale : 0) - Date.now();
    if (wait > 0) {
      timer = setTimeout(refresh, wait);
      return;
    }
    // A reset can invalidate the shortest window while its replacement loads.
    render(data);
    const request = query({ action: "usage", agent });
    pending = request;
    request
      .catch(() => null)
      .then((result) => {
        if (pending !== request) return;
        pending = null;
        const limits = Array.isArray(result?.limits)
          ? result.limits.filter((row) => Number.isFinite(row?.used))
          : [];
        data = {
          plan: result?.plan,
          limits,
          reason: result?.reason || (!result ? "temporary" : undefined),
        };
        const now = Date.now();
        expires = now + (limits.length ? 60000 : 10000);
        stale = now + (limits.length ? 300000 : 60000);
        for (const { reset } of limits) {
          // Some limits come without a reset time.
          if (!(reset! * 1000 > now)) continue;
          expires = Math.min(expires, reset! * 1000);
          stale = Math.min(stale, reset! * 1000);
        }
        render(data);
        refresh();
      });
  }

  return {
    get data() {
      return data;
    },
    watch(mode: Watch) {
      watching = mode;
      refresh();
    },
    invalidate() {
      pending = null;
      expires = stale = Date.now() + 250;
      refresh();
    },
  };
}
