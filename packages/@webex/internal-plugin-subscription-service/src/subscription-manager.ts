import SubscriptionAdapter, {AdapterResult, ContactIdWithRefresh} from './subscription-adapter';
import SubscriptionModel from './subscription-model';

const STARTWATCHING_TIMEOUT = 500;
const USERSUB_SUBSCRIPTIONS_LIMIT = 75;
const REQUEST_LIMIT = 75;
const SUBSCRIPTION_ABOUT_TO_EXPIRE_TIME_LIMIT = 54 * 1000;
const SUBSCRIPTION_EXPIRED = 60 * 1000;
const DEFAULT_SUBSCRIPTION_TTL = 9 * 60 * 1000;

export type WatchingContactListFunction = () => string[];

type ManagerOptions = {
  model: SubscriptionModel;
  adapter: SubscriptionAdapter;
  logger: any;
  getSelfId: () => string | undefined;
  isMercuryConnected: () => boolean;
};

export default class SubscriptionManager {
  private subscriptionTimer?: NodeJS.Timeout;

  private watchingTimer?: NodeJS.Timeout;

  private lastStartWatching = 0;

  private retryAfterMs = 0;

  private pendingSubscriptions = new Set<string>();

  private model: SubscriptionModel;

  private adapter: SubscriptionAdapter;

  private logger: any;

  private getSelfId: () => string | undefined;

  private isMercuryConnected: () => boolean;

  constructor(options: ManagerOptions) {
    this.model = options.model;
    this.adapter = options.adapter;
    this.logger = options.logger;
    this.getSelfId = options.getSelfId;
    this.isMercuryConnected = options.isMercuryConnected;
  }

  startWatchingTimer(func: WatchingContactListFunction, mercuryConnectionPreviouslyLost = false) {
    if (this.watchingTimer) {
      clearTimeout(this.watchingTimer);
    }

    let timeout = STARTWATCHING_TIMEOUT;

    if (Date.now() - this.lastStartWatching > STARTWATCHING_TIMEOUT) {
      timeout = 0;
    }

    this.watchingTimer = setTimeout(
      () => this.startWatchingNoTimer(func, mercuryConnectionPreviouslyLost),
      timeout
    );

    this.lastStartWatching = Date.now();
  }

  startWatchingNoTimer(func: WatchingContactListFunction, mercuryConnectionPreviouslyLost = false) {
    this.model.createSubscriptionTimeouts(func());
    this.startSubscription(func, mercuryConnectionPreviouslyLost);
  }

  startSubscription(func: WatchingContactListFunction, mercuryConnectionPreviouslyLost = false) {
    if (this.retryAfterMs) {
      this.logger?.debug?.('SubscriptionManager: rate limit timer already running');

      return;
    }

    if (this.subscriptionTimer) {
      clearTimeout(this.subscriptionTimer);
    }

    const timerLength = this.getNextSubscriptionTime(func);

    if (timerLength !== Number.MAX_SAFE_INTEGER) {
      this.startSubscriptionTimer(func, timerLength, mercuryConnectionPreviouslyLost);
    }
  }

  private getNextSubscriptionTime(func: WatchingContactListFunction) {
    let timerLength = Number.MAX_SAFE_INTEGER;
    const contactIds = func();
    const now = Date.now();

    contactIds.forEach((contactId) => {
      const expiryTime = this.model.getSubscriptionExpiryTime(contactId);

      if (expiryTime > now) {
        const newTimerLength = expiryTime - now;

        timerLength = Math.min(timerLength, newTimerLength);
      } else {
        timerLength = 0;
      }
    });

    return timerLength;
  }

  private startSubscriptionTimer(
    func: WatchingContactListFunction,
    timerLength: number,
    mercuryConnectionPreviouslyLost: boolean
  ) {
    this.subscriptionTimer = setTimeout(() => {
      this.retryAfterMs = 0;
      this.subscribe(func, mercuryConnectionPreviouslyLost);
    }, timerLength);
  }

  private subscribe(func: WatchingContactListFunction, mercuryConnectionPreviouslyLost: boolean) {
    const contactIdsWithRefresh: Array<ContactIdWithRefresh> = [];
    const watchingContactIds = func();
    const now = Date.now();

    watchingContactIds.forEach((contactId) => {
      const expiryTime = this.model.getSubscriptionExpiryTime(contactId);
      const pendingSubscription = this.isPendingSubscription(contactId);
      const expiryTimeLessThanSubExpireLimit =
        expiryTime <= SUBSCRIPTION_ABOUT_TO_EXPIRE_TIME_LIMIT;
      const nowIsGreaterThanExpiryTime =
        now >= expiryTime - SUBSCRIPTION_ABOUT_TO_EXPIRE_TIME_LIMIT;

      if (
        !pendingSubscription &&
        (expiryTimeLessThanSubExpireLimit || nowIsGreaterThanExpiryTime)
      ) {
        const hasSubscriptionExpired = now > expiryTime + SUBSCRIPTION_EXPIRED;
        this.addContactIdToPendingSubscription(contactId);
        contactIdsWithRefresh.push({
          contactId,
          refresh: this.model.isNewSubscription(contactId) || hasSubscriptionExpired,
        });
      }
    });

    if (!contactIdsWithRefresh.length) {
      return;
    }

    if (contactIdsWithRefresh.length > USERSUB_SUBSCRIPTIONS_LIMIT) {
      const trimmed = contactIdsWithRefresh.splice(USERSUB_SUBSCRIPTIONS_LIMIT);
      const removedContactIds = trimmed.map((entry) => entry.contactId);

      this.logger?.debug?.(
        `SubscriptionManager: limiting to ${USERSUB_SUBSCRIPTIONS_LIMIT} subscriptions`
      );

      this.removeContactIdsFromPendingSubscription(removedContactIds);
      this.model.updateTtlForEvictedContacts(removedContactIds);
    }

    const selfId = this.getSelfId();
    const contactChunks: Array<Array<ContactIdWithRefresh>> = [];

    for (let i = 0; i < contactIdsWithRefresh.length; i += REQUEST_LIMIT) {
      contactChunks.push(contactIdsWithRefresh.slice(i, i + REQUEST_LIMIT));
    }

    contactChunks.forEach((chunk) => {
      const selfEntries = selfId ? chunk.filter((entry) => entry.contactId === selfId) : [];
      const otherEntries = selfId ? chunk.filter((entry) => entry.contactId !== selfId) : chunk;

      if (selfEntries.length) {
        this.requestSubscribe(func, selfEntries, true, mercuryConnectionPreviouslyLost);
      }
      if (otherEntries.length) {
        this.requestSubscribe(func, otherEntries, false, mercuryConnectionPreviouslyLost);
      }
    });
  }

  private requestSubscribe(
    func: WatchingContactListFunction,
    contactIdsWithRefresh: Array<ContactIdWithRefresh>,
    isSelfSubscription: boolean,
    mercuryConnectionPreviouslyLost: boolean
  ) {
    const contactIds = contactIdsWithRefresh.map((entry) => entry.contactId);

    if (!this.isMercuryConnected()) {
      this.logger?.debug?.('SubscriptionManager: no mercury connection, setting ttl to 0');
      this.model.updateSubscriptionTtlForContactIds(contactIds, 0);
      this.removeContactIdsFromPendingSubscription(contactIds);

      return;
    }

    this.adapter
      .userSubSubscribe(contactIdsWithRefresh, isSelfSubscription, mercuryConnectionPreviouslyLost)
      .then((result: AdapterResult) => {
        if (result.errorHappened) {
          this.logger?.debug?.('SubscriptionManager: failed to subscribe', contactIds);

          if (result.rateLimitError && result.retryAfter) {
            this.retryAfterMs = result.retryAfter;
            this.restartSubscription(func);
          }
        } else {
          this.logger?.debug?.('SubscriptionManager: successful subscription', contactIds);

          this.model.updateSubscriptionTtlForContactIds(contactIds, DEFAULT_SUBSCRIPTION_TTL);
          this.startSubscription(func);
        }
      })
      .finally(() => {
        this.removeContactIdsFromPendingSubscription(contactIds);
      });
  }

  private addContactIdToPendingSubscription(contactId: string) {
    this.pendingSubscriptions.add(contactId);
  }

  private isPendingSubscription(contactId: string) {
    return this.pendingSubscriptions.has(contactId);
  }

  private removeContactIdsFromPendingSubscription(contactIds: string[]) {
    contactIds.forEach((contactId) => this.pendingSubscriptions.delete(contactId));
  }

  private restartSubscription(func: WatchingContactListFunction) {
    if (this.subscriptionTimer) {
      clearTimeout(this.subscriptionTimer);
    }

    this.subscriptionTimer = setTimeout(() => this.startSubscription(func), this.retryAfterMs);
  }
}
