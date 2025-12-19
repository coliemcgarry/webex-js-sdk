export const SUBSCRIPTION_CACHE_EXPIRY = 11 * 60 * 1000; // 660000ms
export const EVICTED_SUBSCRIPTION_TIMEOUT = 3 * 60 * 1000; // 180000ms

type SubscriptionCacheData = {
  subscriptionCacheExpiryTime: number;
  subscriptionExpiryTime: number;
  isNewSubscription: boolean;
};

const getExpectedExpiryTime = (timerLength: number) => Date.now() + timerLength;

export default class SubscriptionModel {
  private subsMap = new Map<string, SubscriptionCacheData>();

  createSubscriptionTimeouts(contactIds: string[]) {
    contactIds.forEach((contactId) => {
      if (contactId && !this.subsMap.has(contactId)) {
        this.subsMap.set(contactId, {
          subscriptionCacheExpiryTime: 0,
          subscriptionExpiryTime: getExpectedExpiryTime(0),
          isNewSubscription: true,
        });
      }
    });
  }

  getSubscriptionExpiryTime(contactId: string) {
    return this.subsMap.get(contactId)?.subscriptionExpiryTime ?? 0;
  }

  updateSubscriptionTtlForContactIds(contactIds: string[], ttl: number) {
    contactIds.forEach((contactId) => this.updateSubscriptionTtl(contactId, ttl));
  }

  updateSubscriptionTtlsForContactIds(
    contactIdsAndTtl: Array<{contactId: string; subscriptionTtl: number}>
  ) {
    contactIdsAndTtl.forEach(({contactId, subscriptionTtl}) =>
      this.updateSubscriptionTtl(contactId, subscriptionTtl)
    );
  }

  updateSubscriptionTtl(contactId: string, subscriptionTtl: number) {
    this.subsMap.delete(contactId);
    this.subsMap.set(contactId, {
      subscriptionCacheExpiryTime: getExpectedExpiryTime(SUBSCRIPTION_CACHE_EXPIRY),
      subscriptionExpiryTime: getExpectedExpiryTime(subscriptionTtl),
      isNewSubscription: subscriptionTtl === 0,
    });
  }

  clear() {
    this.subsMap.clear();
  }

  isNewSubscription(contactId: string) {
    return this.subsMap.get(contactId)?.isNewSubscription ?? true;
  }

  updateTtlForEvictedContacts(contactIds: string[]) {
    contactIds.forEach((contactId) => {
      this.subsMap.delete(contactId);
      this.subsMap.set(contactId, {
        subscriptionCacheExpiryTime: getExpectedExpiryTime(SUBSCRIPTION_CACHE_EXPIRY),
        subscriptionExpiryTime: getExpectedExpiryTime(EVICTED_SUBSCRIPTION_TIMEOUT),
        isNewSubscription: true,
      });
    });
  }

  isSubscriptionExpired(contactId: string) {
    const cacheData = this.subsMap.get(contactId);

    if (!cacheData) {
      return false;
    }

    return Date.now() > cacheData.subscriptionCacheExpiryTime;
  }
}
