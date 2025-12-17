export const DEFAULT_SUBSCRIPTION_TTL_SECONDS = 600;
export const RESUBSCRIBE_HEADROOM_MS = 54000;
export const SUBSCRIPTION_EXPIRED_GRACE_MS = 60000;
export const SUBSCRIPTION_CACHE_EXPIRY_MS = 660000;
export const EVICTED_SUBSCRIPTION_TIMEOUT_MS = 180000;
export const START_WATCHING_TIMEOUT_MS = 500;
export const SUBSCRIPTION_REQUEST_LIMIT = 75;

const config = {
  subscriptionService: {
    subscriptionTtlSeconds: DEFAULT_SUBSCRIPTION_TTL_SECONDS,
    resubscribeHeadroomMs: RESUBSCRIBE_HEADROOM_MS,
    subscriptionExpiredGraceMs: SUBSCRIPTION_EXPIRED_GRACE_MS,
    cacheExpiryMs: SUBSCRIPTION_CACHE_EXPIRY_MS,
    evictedCacheTtlMs: EVICTED_SUBSCRIPTION_TIMEOUT_MS,
    requestLimit: SUBSCRIPTION_REQUEST_LIMIT,
    startWatchingTimeoutMs: START_WATCHING_TIMEOUT_MS,
    delayRefreshOnMercuryReconnect: true,
  },
};

export default config;
