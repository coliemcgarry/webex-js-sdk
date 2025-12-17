import {SubscriptionServiceConfig, NowFn} from './types';

type SubscriptionCacheData = {
  subscriptionCacheExpiryTime: number;
  subscriptionExpiryTime: number;
  isNewSubscription: boolean;
};

export class SubscriptionModel {
  private subsMap = new Map<string, SubscriptionCacheData>();

  constructor(private config: SubscriptionServiceConfig, private now: NowFn) {}

  private getExpectedExpiryTime(timerLength: number): number {
    return this.now() + timerLength;
  }

  createSubscriptionTimeouts(contactIds: string[]): void {
    contactIds.forEach((contactId) => {
      if (!this.subsMap.has(contactId)) {
        this.subsMap.set(contactId, {
          subscriptionCacheExpiryTime: 0,
          subscriptionExpiryTime: this.getExpectedExpiryTime(0),
          isNewSubscription: true,
        });
      }
    });
  }

  getSubscriptionExpiryTime(contactId: string): number {
    return this.subsMap.get(contactId)?.subscriptionExpiryTime ?? 0;
  }

  updateSubscriptionTtlForContactIds(contactIds: string[], ttl: number): void {
    contactIds.forEach((contactId) => this.updateSubscriptionTtl(contactId, ttl));
  }

  updateSubscriptionTtlsForContactIds(
    contactIdsAndSubscriptionTtl: Array<{contactId: string; subscriptionTtl: number}>
  ): void {
    contactIdsAndSubscriptionTtl.forEach(({contactId, subscriptionTtl}) =>
      this.updateSubscriptionTtl(contactId, subscriptionTtl)
    );
  }

  updateSubscriptionTtl(contactId: string, subscriptionTtl: number): void {
    this.subsMap.delete(contactId);

    const cacheData: SubscriptionCacheData = {
      subscriptionCacheExpiryTime: this.getExpectedExpiryTime(this.config.cacheExpiryMs),
      subscriptionExpiryTime: this.getExpectedExpiryTime(subscriptionTtl),
      isNewSubscription: subscriptionTtl === 0,
    };

    this.subsMap.set(contactId, cacheData);
  }

  updateTtlForEvictedContacts(contactIds: string[]): void {
    contactIds.forEach((contactId) => {
      this.subsMap.delete(contactId);

      const cacheData: SubscriptionCacheData = {
        subscriptionCacheExpiryTime: this.getExpectedExpiryTime(this.config.cacheExpiryMs),
        subscriptionExpiryTime: this.getExpectedExpiryTime(this.config.evictedCacheTtlMs),
        isNewSubscription: true,
      };

      this.subsMap.set(contactId, cacheData);
    });
  }

  isNewSubscription(contactId: string): boolean {
    const data = this.subsMap.get(contactId);

    if (data) {
      return data.isNewSubscription;
    }

    return true;
  }

  isSubscriptionExpired(contactId: string): boolean {
    const data = this.subsMap.get(contactId);

    if (data) {
      return this.now() > data.subscriptionCacheExpiryTime;
    }

    return false;
  }

  clear(): void {
    this.subsMap.clear();
  }
}
