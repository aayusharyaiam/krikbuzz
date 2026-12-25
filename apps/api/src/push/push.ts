import type { Ball } from "@krikbuzz/shared";
import { generateVAPIDKeys, sendNotification } from "web-push";
import type { PushSubscriptionRow, Store } from "../db/store.js";

/**
 * Browsers hand us the push URL and we then POST to it, so only accept the
 * services browsers really use. Anything else could aim us at private hosts.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([\w-]+\.)*push\.services\.mozilla\.com$/,
  /^([\w-]+\.)*notify\.windows\.com$/,
  /^([\w-]+\.)*push\.apple\.com$/,
];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.port === "" && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

export type PushSender = (subscription: PushSubscriptionRow, payload: string) => Promise<void>;

const CONCURRENCY = 20;

/** Web Push for wickets. Reaches fans whose tab, or whole browser window, is closed. */
export class PushService {
  private constructor(
    readonly publicKey: string,
    private readonly store: Store,
    private readonly sender: PushSender,
  ) {}

  /** The key pair is created once and kept in the database, so subscriptions survive restarts. */
  static async create(store: Store, contact: string, sender?: PushSender): Promise<PushService> {
    const keys = JSON.parse(
      await store.getOrCreateMeta("vapid_keys", () => JSON.stringify(generateVAPIDKeys())),
    ) as { publicKey: string; privateKey: string };
    const send: PushSender = async (subscription, payload) => {
      await sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload,
        { vapidDetails: { subject: contact, ...keys }, TTL: 120, urgency: "high", timeout: 10_000 },
      );
    };
    return new PushService(keys.publicKey, store, sender ?? send);
  }

  /** Fire and forget: push delivery must never hold up the feed. */
  notifyWicket(ball: Ball): void {
    void this.send(ball).catch((error) => console.error("[push] failed", (error as Error).message));
  }

  private async send(ball: Ball): Promise<void> {
    const queue = await this.store.listPushSubscriptions(ball.matchId);
    if (queue.length === 0) return;
    const player = ball.dismissed ?? ball.batter;
    const how = ball.wicketType === "run out" ? "run out" : `${ball.wicketType ?? "out"} b ${ball.bowler}`;
    const payload = JSON.stringify({
      title: `Wicket! ${player}`,
      body: `${how} · ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs} ov)`,
      url: `/match/${ball.matchId}`,
      tag: `wicket-${ball.matchId}`,
    });
    const worker = async () => {
      for (let sub = queue.pop(); sub; sub = queue.pop()) {
        try {
          await this.sender(sub, payload);
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // The browser unsubscribed or the subscription expired.
          if (status === 404 || status === 410) await this.store.deletePushSubscription(sub.endpoint);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }
}
