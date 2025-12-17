export interface ContactSubscription {
  id: string;
  refresh?: boolean;
}

export interface SubscribeOptions {
  isSelfSubscription?: boolean;
  mercuryConnectionPreviouslyLost?: boolean;
}

export interface SubscriptionStatus {
  user: string;
  ttl?: number;
  evicted?: boolean;
  message?: string;
}

export interface SubscribeResponse {
  retryAfterMs?: number;
  statuses?: SubscriptionStatus[];
  evictedContactIds?: string[];
}

export interface SubscriptionHttpInterface {
  subscribe(
    contactIdsWithRefresh: ContactSubscription[],
    options?: SubscribeOptions
  ): Promise<SubscribeResponse>;
  setCustomStatus(contactId: string, status: string, ttlSeconds: number): Promise<void>;
}

export interface SubscriptionEvent {
  eventType?: string;
  statuses?: SubscriptionStatus[];
  subStatuses?: SubscriptionStatus[];
  data?: any;
}

export interface SubscriptionSocketInterface {
  onSubscriptionEvent(handler: (event: SubscriptionEvent) => void): void;
  offSubscriptionEvent?(handler: (event: SubscriptionEvent) => void): void;
}

export interface SubscriptionServiceConfig {
  subscriptionTtlSeconds: number;
  resubscribeHeadroomMs: number;
  subscriptionExpiredGraceMs: number;
  cacheExpiryMs: number;
  evictedCacheTtlMs: number;
  requestLimit: number;
  startWatchingTimeoutMs: number;
  delayRefreshOnMercuryReconnect?: boolean;
}

export interface SubscriptionWatcherHandle {
  contactId: string;
  stop: () => void;
}

export type NowFn = () => number;

export interface LoggerLike {
  debug: (...args: any[]) => void;
  warn: (...args: any[]) => void;
  error: (...args: any[]) => void;
  info?: (...args: any[]) => void;
}
