import {
  ContactSubscription,
  LoggerLike,
  SubscriptionHttpInterface,
  SubscriptionServiceConfig,
  NowFn,
} from './types';
import {SubscriptionModel} from './subscription-model';

type WatchingContactListFunction = () => string[];

const UINT64_MAX = Number.MAX_SAFE_INTEGER;

export class SubscriptionManager {
  private subscriptionTimer?: NodeJS.Timeout;

  private watchingTimer?: NodeJS.Timeout;

  private lastStartWatching = 0;

  private retryAfterMs = 0;

  private contactIdsPendingSubscription = new Set<string>();

  private subscriptionTtlAfterSubscribeMs: number;

  constructor(
    private model: SubscriptionModel,
    private http: SubscriptionHttpInterface,
    private config: SubscriptionServiceConfig,
    private getWatchingContacts: WatchingContactListFunction,
    private now: NowFn,
    private logger?: LoggerLike,
    private selfIdProvider?: () => string | undefined
  ) {
    this.subscriptionTtlAfterSubscribeMs =
      config.subscriptionTtlSeconds * 1000 - 60000 > 0
        ? config.subscriptionTtlSeconds * 1000 - 60000
        : config.subscriptionTtlSeconds * 1000;
  }

  reset(): void {
    if (this.subscriptionTimer) {
      clearTimeout(this.subscriptionTimer);
    }
    if (this.watchingTimer) {
      clearTimeout(this.watchingTimer);
    }
    this.contactIdsPendingSubscription.clear();
    this.retryAfterMs = 0;
  }

  startWatchingTimer(mercuryConnectionPreviouslyLost = false): void {
    if (this.watchingTimer) {
      clearTimeout(this.watchingTimer);
    }

    let timeout = this.config.startWatchingTimeoutMs;

    if (this.now() - this.lastStartWatching > this.config.startWatchingTimeoutMs) {
      timeout = 0;
    }

    this.watchingTimer = setTimeout(() => {
      this.startWatchingNoTimer(mercuryConnectionPreviouslyLost);
    }, timeout);

    this.lastStartWatching = this.now();
  }

  startWatchingNoTimer(mercuryConnectionPreviouslyLost = false): void {
    this.model.createSubscriptionTimeouts(this.getWatchingContacts());
    this.startSubscription(mercuryConnectionPreviouslyLost);
  }

  startSubscription(mercuryConnectionPreviouslyLost = false): void {
    if (this.retryAfterMs !== 0) {
      this.logger?.debug('subscription-service: rate limiting in effect, deferring subscribe');

      return;
    }

    if (this.subscriptionTimer) {
      clearTimeout(this.subscriptionTimer);
    }

    const timerLength = this.getNextSubscriptionTime();

    if (timerLength !== UINT64_MAX) {
      this.subscriptionTimer = setTimeout(() => {
        this.retryAfterMs = 0;
        this.subscribe(mercuryConnectionPreviouslyLost).catch((error) => {
          this.logger?.warn('subscription-service: subscribe failed', error);
        });
      }, timerLength);
    }
  }

  private getNextSubscriptionTime(): number {
    let timerLength = UINT64_MAX;
    const contactIds = this.getWatchingContacts();
    const timeNow = this.now();

    contactIds.forEach((contactId) => {
      const expiryTime = this.model.getSubscriptionExpiryTime(contactId);

      if (expiryTime > timeNow) {
        const newTimerLength = expiryTime - timeNow;

        timerLength = Math.min(timerLength, newTimerLength);
      } else {
        timerLength = 0;
      }
    });

    return timerLength;
  }

  private async subscribe(mercuryConnectionPreviouslyLost = false): Promise<void> {
    const watchingContactIds = this.getWatchingContacts();
    const contactIdsWithRefresh: ContactSubscription[] = [];
    const timeNow = this.now();

    watchingContactIds.forEach((contactId) => {
      const expiryTime = this.model.getSubscriptionExpiryTime(contactId);
      const pendingSubscription = this.isPendingSubscription(contactId);
      const expiryTimeLessThanLimit = expiryTime <= this.config.resubscribeHeadroomMs;
      const nowIsGreaterThanExpiryTime =
        timeNow >= expiryTime - this.config.resubscribeHeadroomMs;

      if (!pendingSubscription && (expiryTimeLessThanLimit || nowIsGreaterThanExpiryTime)) {
        const hasSubscriptionExpired =
          expiryTime > 0 && timeNow > expiryTime + this.config.subscriptionExpiredGraceMs;
        this.addContactIdToPendingSubscription(contactId);

        const entry: ContactSubscription = {
          id: contactId,
          refresh: this.model.isNewSubscription(contactId) || hasSubscriptionExpired,
        };

        if (this.isSelfContact(contactId)) {
          this.logger?.debug(
            `subscription-service: refreshing self subscription (${contactId})`
          );
          this.requestSubscribe([entry], true, mercuryConnectionPreviouslyLost).catch(
            (error) => this.logger?.warn('subscription-service: self subscribe failed', error)
          );
        } else {
          contactIdsWithRefresh.push(entry);
        }
      }
    });

    if (contactIdsWithRefresh.length > this.config.requestLimit) {
      const removed = contactIdsWithRefresh.splice(this.config.requestLimit);
      const removedIds = removed.map((item) => item.id);

      this.logger?.debug(
        `subscription-service: limiting subscription batch to ${
          this.config.requestLimit
        }, deferred ${removedIds.length}`
      );
      this.model.updateTtlForEvictedContacts(removedIds);
      removedIds.forEach((id) => this.contactIdsPendingSubscription.delete(id));
    }

    const pending = [...contactIdsWithRefresh];

    while (pending.length) {
      const chunk = pending.splice(0, this.config.requestLimit);

      // eslint-disable-next-line no-await-in-loop
      await this.requestSubscribe(chunk, false, mercuryConnectionPreviouslyLost);
    }
  }

  private async requestSubscribe(
    contactIdsWithRefresh: ContactSubscription[],
    isSelfSubscription: boolean,
    mercuryConnectionPreviouslyLost = false
  ): Promise<void> {
    const contactIds = contactIdsWithRefresh.map((item) => item.id);

    if (!contactIds.length) {
      return;
    }

    try {
      const response = await this.http.subscribe(contactIdsWithRefresh, {
        isSelfSubscription,
        mercuryConnectionPreviouslyLost,
      });

      if (response.retryAfterMs) {
        this.retryAfterMs = response.retryAfterMs;
        this.restartSubscription();
      } else {
        this.model.updateSubscriptionTtlForContactIds(
          contactIds,
          this.subscriptionTtlAfterSubscribeMs
        );
        this.startSubscription(mercuryConnectionPreviouslyLost);
      }

      if (response.evictedContactIds?.length) {
        this.model.updateTtlForEvictedContacts(response.evictedContactIds);
      }
    } catch (error) {
      this.logger?.warn(
        `subscription-service: subscribe request failed for [${contactIds.join(',')}]`,
        error
      );
    } finally {
      this.removeContactIdsFromPendingSubscription(contactIds);
    }
  }

  private restartSubscription(): void {
    if (this.subscriptionTimer) {
      clearTimeout(this.subscriptionTimer);
    }

    this.subscriptionTimer = setTimeout(() => {
      this.retryAfterMs = 0;
      this.subscribe().catch((error) =>
        this.logger?.warn('subscription-service: retry after limit failed', error)
      );
    }, this.retryAfterMs);
  }

  private addContactIdToPendingSubscription(contactId: string): void {
    this.contactIdsPendingSubscription.add(contactId);
  }

  private isPendingSubscription(contactId: string): boolean {
    return this.contactIdsPendingSubscription.has(contactId);
  }

  private removeContactIdsFromPendingSubscription(contactIds: string[]): void {
    contactIds.forEach((contactId) => this.contactIdsPendingSubscription.delete(contactId));
  }

  private isSelfContact(contactId: string): boolean {
    const selfId = this.selfIdProvider?.();

    return Boolean(selfId && contactId === selfId);
  }
}
