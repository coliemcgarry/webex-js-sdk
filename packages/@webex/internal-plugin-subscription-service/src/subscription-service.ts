import {WebexPlugin} from '@webex/webex-core';

import {
  ContactSubscription,
  SubscriptionEvent,
  SubscriptionHttpInterface,
  SubscriptionServiceConfig,
  SubscriptionSocketInterface,
  SubscriptionWatcherHandle,
} from './types';
import config from './config';
import {SubscriptionModel} from './subscription-model';
import {SubscriptionManager} from './subscription-manager';
import {SubscriptionNotifications, SubscriptionWatcher} from './subscription-notifications';

const DEFAULT_SUBSCRIPTION_TTL_SECONDS =
  config.subscriptionService.subscriptionTtlSeconds ?? 600;

class WebexSubscriptionHttp implements SubscriptionHttpInterface {
  constructor(private webex: any) {}

  async subscribe(
    contactIdsWithRefresh: ContactSubscription[],
    options?: {isSelfSubscription?: boolean; mercuryConnectionPreviouslyLost?: boolean}
  ) {
    if (!this.webex?.request) {
      throw new Error('No HTTP client available for SubscriptionService');
    }

    const users = contactIdsWithRefresh
      .filter(({id}) => Boolean(id))
      .map(({id, refresh}) => ({
        user: id,
        ...(refresh ? {refresh: true} : {}),
      }));

    const response = await this.webex.request({
      method: 'POST',
      service: 'usersub',
      resource: 'subscribe',
      headers: {'Cisco-Usersub-Device-Caps': 'subs:2'},
      body: {
        users,
        ttl: DEFAULT_SUBSCRIPTION_TTL_SECONDS,
      },
      ...(options?.mercuryConnectionPreviouslyLost ? {requestReason: 'sync_of_recovery'} : {}),
    });

    const retryAfterHeader =
      response?.headers?.['retry-after'] ?? response?.headers?.RetryAfter ?? null;
    const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : undefined;

    return {
      retryAfterMs,
      statuses: response?.body?.subStatuses ?? response?.body?.statuses,
      evictedContactIds: response?.body?.evictedContactIds ?? response?.body?.evicted ?? [],
    };
  }

  async setCustomStatus(contactId: string, status: string, ttlSeconds: number): Promise<void> {
    if (!this.webex?.request) {
      throw new Error('No HTTP client available for SubscriptionService');
    }

    await this.webex.request({
      method: 'POST',
      service: 'usersub',
      resource: 'publish',
      body: {
        users: [contactId],
        compositions: [
          {
            composition: {customStatusMessage: status},
            type: 'customStatus',
            ttl: ttlSeconds,
          },
        ],
      },
    });
  }
}

class MercurySubscriptionSocket implements SubscriptionSocketInterface {
  private listeners = new Map<
    (event: SubscriptionEvent) => void,
    {statusListener: (envelope: any) => void; userStateListener: (envelope: any) => void}
  >();

  constructor(private mercury: any) {}

  onSubscriptionEvent(handler: (event: SubscriptionEvent) => void): void {
    if (!this.mercury?.on || this.listeners.has(handler)) {
      return;
    }

    const forward = (envelope: any) => handler(envelope?.data ?? envelope);

    this.mercury.on('event:usersub.subscription_status', forward);
    this.mercury.on('event:usersub.userstate', forward);

    this.listeners.set(handler, {
      statusListener: forward,
      userStateListener: forward,
    });
  }

  offSubscriptionEvent(handler: (event: SubscriptionEvent) => void): void {
    const bound = this.listeners.get(handler);

    if (!bound || !this.mercury?.off) {
      return;
    }

    this.mercury.off('event:usersub.subscription_status', bound.statusListener);
    this.mercury.off('event:usersub.userstate', bound.userStateListener);
    this.listeners.delete(handler);
  }
}

export default class SubscriptionService extends WebexPlugin {
  namespace = 'SubscriptionService';

  private http: SubscriptionHttpInterface;

  private socket?: SubscriptionSocketInterface;

  private model: SubscriptionModel;

  private notifications: SubscriptionNotifications;

  private manager: SubscriptionManager;

  private serviceConfig: SubscriptionServiceConfig;

  private socketListener?: (event: SubscriptionEvent) => void;

  constructor(...args: any[]) {
    super(...args);

    this.serviceConfig = this.buildConfig();
    this.http = this.initHttp();
    this.socket = this.initSocket();
    this.model = new SubscriptionModel(this.serviceConfig, () => Date.now());
    this.notifications = new SubscriptionNotifications();
    this.manager = new SubscriptionManager(
      this.model,
      this.http,
      this.serviceConfig,
      () => this.notifications.getWatchingContactList(),
      () => Date.now(),
      this.logger,
      () => this.webex?.internal?.device?.userId
    );
  }

  initialize(): void {
    if (this.socket) {
      this.socketListener = (event) => this.handleSubscriptionEvent(event);
      this.socket.onSubscriptionEvent(this.socketListener);
    }
  }

  destroy(): void {
    if (this.socket && this.socketListener) {
      this.socket.offSubscriptionEvent?.(this.socketListener);
    }
    this.manager.reset();
    this.model.clear();
  }

  subscribe(contactIds: string[]): SubscriptionWatcherHandle[] {
    if (!Array.isArray(contactIds) || contactIds.length === 0) {
      return [];
    }

    const uniqueContacts = contactIds.filter(Boolean);
    const watchers: SubscriptionWatcherHandle[] = [];

    uniqueContacts.forEach((contactId) => {
      const watchHandle = this.notifications.getWatchHandle(contactId);
      watchers.push(new SubscriptionWatcher((handle) => this.stopWatching(handle), watchHandle, contactId));
    });

    this.manager.startWatchingTimer();

    return watchers;
  }

  getSubscribedContacts(): string[] {
    return this.notifications.getWatchingContactList();
  }

  setCustomStatus(status: string, ttlSeconds: number): Promise<void> {
    return this.http.setCustomStatus(this.webex?.internal?.device?.userId, status, ttlSeconds);
  }

  refreshSubscriptions(mercuryConnectionPreviouslyLost = false): void {
    this.manager.startWatchingNoTimer(mercuryConnectionPreviouslyLost);
  }

  stopWatching(watchHandle: number): void {
    this.notifications.stopWatching(watchHandle);
  }

  clearCachedData(): void {
    this.model.clear();
  }

  onMercuryConnectionLost(): void {
    this.clearCachedData();
  }

  onMercuryConnectionRestored(): void {
    if (this.serviceConfig.delayRefreshOnMercuryReconnect) {
      setTimeout(() => {
        this.clearCachedData();
        this.refreshSubscriptions(true);
      }, 5000);
    } else {
      this.clearCachedData();
      this.refreshSubscriptions(true);
    }
  }

  private handleSubscriptionEvent(event: SubscriptionEvent): void {
    const statuses =
      event?.subStatuses ??
      event?.statuses ??
      event?.data?.subStatuses ??
      event?.data?.statuses ??
      [];

    const ttlUpdates = statuses
      .filter((status) => status && !status.evicted && status.user)
      .filter((status) =>
        status.message ? status.message.toLowerCase() === 'success' : true
      )
      .map((status) => ({
        contactId: status.user,
        subscriptionTtl:
          typeof status.ttl === 'number'
            ? Math.max(0, (status.ttl - 60) * 1000)
            : this.serviceConfig.subscriptionTtlSeconds * 1000,
      }));

    const evictedContactIds =
      statuses.filter((status) => status.evicted && status.user).map((status) => status.user) ??
      [];

    if (ttlUpdates.length) {
      this.model.updateSubscriptionTtlsForContactIds(ttlUpdates);
      this.manager.startSubscription();
    }

    if (evictedContactIds.length) {
      this.model.updateTtlForEvictedContacts(evictedContactIds);
      this.trigger('contacts:evicted', {contactIds: evictedContactIds});
    }
  }

  private buildConfig(): SubscriptionServiceConfig {
    const cfg = (this.config as any)?.subscriptionService || {};

    return {
      subscriptionTtlSeconds:
        cfg.subscriptionTtlSeconds ?? config.subscriptionService.subscriptionTtlSeconds,
      resubscribeHeadroomMs:
        cfg.resubscribeHeadroomMs ?? config.subscriptionService.resubscribeHeadroomMs,
      subscriptionExpiredGraceMs:
        cfg.subscriptionExpiredGraceMs ?? config.subscriptionService.subscriptionExpiredGraceMs,
      cacheExpiryMs: cfg.cacheExpiryMs ?? config.subscriptionService.cacheExpiryMs,
      evictedCacheTtlMs:
        cfg.evictedCacheTtlMs ?? config.subscriptionService.evictedCacheTtlMs,
      requestLimit: cfg.requestLimit ?? config.subscriptionService.requestLimit,
      startWatchingTimeoutMs:
        cfg.startWatchingTimeoutMs ?? config.subscriptionService.startWatchingTimeoutMs,
      delayRefreshOnMercuryReconnect:
        cfg.delayRefreshOnMercuryReconnect ??
        config.subscriptionService.delayRefreshOnMercuryReconnect,
    };
  }

  private initHttp(): SubscriptionHttpInterface {
    const injected = (this.config as any)?.subscriptionService?.http as
      | SubscriptionHttpInterface
      | undefined;

    if (injected) {
      return injected;
    }

    return new WebexSubscriptionHttp(this.webex);
  }

  private initSocket(): SubscriptionSocketInterface | undefined {
    const injected = (this.config as any)?.subscriptionService?.socket as
      | SubscriptionSocketInterface
      | undefined;

    if (injected) {
      return injected;
    }

    if (this.webex?.internal?.mercury) {
      return new MercurySubscriptionSocket(this.webex.internal.mercury);
    }

    return undefined;
  }
}
