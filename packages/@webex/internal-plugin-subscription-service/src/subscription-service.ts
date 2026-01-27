/* eslint-disable class-methods-use-this */

// @ts-ignore
import {WebexPlugin} from '@webex/webex-core';

import SubscriptionAdapter from './subscription-adapter';
import SubscriptionManager, {WatchingContactListFunction} from './subscription-manager';
import SubscriptionModel from './subscription-model';
import SubscriptionNotifications, {WatchHandle} from './subscription-notifications';
import serviceConfig from './config';

/**
 * Public interface for subscription watchers.
 * Only exposes the contactId and stop() method to calling code.
 *
 * Implements Disposable interface for RAII-style resource management.
 * Can be used with TypeScript 5.2+ `using` keyword for automatic cleanup:
 *
 * @example
 * ```typescript
 * {
 *   using watcher = subscriptionService.subscribe(['contact1'])[0];
 *   // ... use watcher
 * } // watcher.stop() automatically called when leaving scope
 * ```
 *
 * For older TypeScript versions, use the withSubscription helper:
 * @example
 * ```typescript
 * await withSubscription(watchers, async (w) => {
 *   // ... use watchers
 * }); // all watchers automatically stopped
 * ```
 */
export interface ISubscriptionWatcher extends Disposable {
  readonly contactId: string;
  stop(): void;
}

/**
 * Helper function for RAII-style subscription management.
 * Ensures watchers are stopped when the callback completes or throws.
 *
 * @param watchers - Array of subscription watchers to manage
 * @param callback - Function to execute with the watchers
 * @returns The result of the callback
 *
 * @example
 * ```typescript
 * const result = await withSubscription(
 *   subscriptionService.subscribe(['contact1', 'contact2']),
 *   async (watchers) => {
 *     // Use watchers here
 *     return someResult;
 *   }
 * ); // All watchers automatically stopped
 * ```
 */
export async function withSubscription<T>(
  watchers: ISubscriptionWatcher[],
  callback: (watchers: ISubscriptionWatcher[]) => T | Promise<T>
): Promise<T> {
  try {
    return await callback(watchers);
  } finally {
    watchers.forEach((w) => w.stop());
  }
}

/**
 * Public interface for the subscription service.
 * Only exposes the public API methods to calling code.
 */
export interface ISubscriptionService {
  subscribe(contactIds: string[]): ISubscriptionWatcher[];
  stopWatching(watchHandle: unknown): void;
  getSubscribedContacts(): string[];
  setCustomStatus(status: string, ttl: number): Promise<{errorHappened: boolean}>;
}

class SubscriptionWatcher implements ISubscriptionWatcher {
  private stopWatchingFn: (handle: WatchHandle) => void;

  private handle: WatchHandle;

  public readonly contactId: string;

  constructor(
    stopWatchingFn: (handle: WatchHandle) => void,
    handle: WatchHandle,
    contactId: string
  ) {
    this.stopWatchingFn = stopWatchingFn;
    this.handle = handle;
    this.contactId = contactId;
  }

  stop() {
    this.stopWatchingFn(this.handle);
  }

  /**
   * Implements Symbol.dispose for RAII-style cleanup with `using` keyword (TS 5.2+).
   * Automatically calls stop() when the watcher goes out of scope.
   */
  [Symbol.dispose]() {
    this.stop();
  }
}

export default class SubscriptionService extends WebexPlugin implements ISubscriptionService {
  static version = '1.0.0';

  namespace = 'subscriptionService';

  private model?: SubscriptionModel;

  private notifications?: SubscriptionNotifications;

  private adapter?: SubscriptionAdapter;

  private manager?: SubscriptionManager;

  private refreshTimer?: NodeJS.Timeout;

  private initialized = false;

  constructor(...args: any[]) {
    super(...args);

    // @ts-ignore
    this.webex.once('ready', () => this.onReady());
  }

  private onReady() {
    this.notifications = new SubscriptionNotifications();
    this.model = new SubscriptionModel();
    // @ts-ignore
    this.adapter = new SubscriptionAdapter({}, {parent: this.webex});
    this.adapter.initialize();
    this.adapter.onContactsEvicted((contactIds) => this.onContactsEvicted(contactIds));
    this.adapter.onTtlUpdate((updates) => this.onSubscriptionTtlUpdateArrived(updates));

    this.manager = new SubscriptionManager({
      model: this.model,
      adapter: this.adapter,
      // @ts-ignore
      logger: this.logger,
      // @ts-ignore
      getSelfId: () => this.webex?.internal?.device?.userId,
      // @ts-ignore
      isMercuryConnected: () => this.webex?.internal?.mercury?.connected ?? false,
    });

    this.listenToMercury();
    this.initialized = true;
  }

  subscribe(contactIds: string[]): ISubscriptionWatcher[] {
    if (!this.initialized || !Array.isArray(contactIds) || contactIds.length === 0) {
      return [];
    }

    const watchers: ISubscriptionWatcher[] = [];

    contactIds.forEach((contactId) => {
      if (!contactId) {
        return;
      }

      const handle = this.notifications.getWatchHandle(contactId);

      const stopWatchingFn = (h: WatchHandle) => {
        this.stopWatching(h);
      };

      watchers.push(new SubscriptionWatcher(stopWatchingFn, handle, contactId));
    });

    this.manager?.startWatchingTimer(this.getWatchingContactsFunc());

    return watchers;
  }

  stopWatching(watchHandle: unknown): void {
    this.notifications?.stopWatching(watchHandle as WatchHandle);
  }

  getSubscribedContacts(): string[] {
    return this.notifications?.getWatchingContactList() ?? [];
  }

  setCustomStatus(status: string, ttl: number): Promise<{errorHappened: boolean}> {
    // @ts-ignore
    const contactId = this.webex?.internal?.device?.userId;

    if (!contactId || !this.adapter) {
      return Promise.resolve({errorHappened: true});
    }

    return this.adapter.setCustomStatus(contactId, status, ttl);
  }

  private refreshSubscriptions(mercuryConnectionPreviouslyLost: boolean) {
    this.manager?.startWatchingNoTimer(
      this.getWatchingContactsFunc(),
      mercuryConnectionPreviouslyLost
    );
  }

  private clearCachedData(reason: string) {
    // @ts-ignore
    this.logger.info(`SubscriptionService clearing cached data (${reason})`);
    this.model?.clear();
  }

  private onContactsEvicted(contactIds: string[]) {
    this.model?.updateTtlForEvictedContacts(contactIds);
    // @ts-ignore
    this.trigger('subscription:contactsEvicted', {contactIds});
  }

  private onSubscriptionTtlUpdateArrived(
    contactIdsAndSubscriptionTtl: Array<{contactId: string; subscriptionTtl: number}>
  ) {
    this.model?.updateSubscriptionTtlsForContactIds(contactIdsAndSubscriptionTtl);
    this.manager?.startSubscription(this.getWatchingContactsFunc());
  }

  private listenToMercury() {
    // @ts-ignore
    this.webex?.internal?.mercury?.on('online', () => this.onMercuryOnline());
    // @ts-ignore
    this.webex?.internal?.mercury?.on('offline', () => this.onMercuryOffline());
  }

  private onMercuryOnline() {
    if (this.refreshTimer) {
      return;
    }

    // @ts-ignore
    const cfg = (this.config as any)?.subscriptionService ?? serviceConfig.subscriptionService;

    const refreshDelay = cfg?.delayRefreshOnMercuryReconnect
      ? cfg?.refreshDelayOnReconnectMs ?? 5000
      : 0;

    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.clearCachedData('mercury-online');
      this.refreshSubscriptions(true);
    }, refreshDelay);
  }

  private onMercuryOffline() {
    this.clearCachedData('mercury-offline');
  }

  private getWatchingContactsFunc(): WatchingContactListFunction {
    return () => this.notifications?.getWatchingContactList() ?? [];
  }
}

export {serviceConfig as config};
