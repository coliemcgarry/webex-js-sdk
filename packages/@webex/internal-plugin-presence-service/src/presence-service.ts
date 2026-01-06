/* eslint-disable class-methods-use-this */

// @ts-ignore
import {WebexPlugin} from '@webex/webex-core';

import serviceConfig from './config';

type PresenceStatusObject = any;
type PresenceResponses = any;

/**
 * Lightweight PresenceService plugin that wraps existing presence functionality and mercury events.
 * This mirrors the C++ PresenceService entry points without re-implementing the full feature set.
 */
export default class PresenceService extends WebexPlugin {
  namespace = 'presenceService';

  private initialized = false;

  constructor(...args: any[]) {
    super(...args);

    // @ts-ignore
    this.webex.once('ready', () => this.onReady());
  }

  private onReady() {
    // Ensure mercury is listening for presence subscription updates so we can bubble them.
    // @ts-ignore
    this.webex.internal.mercury.on('event:apheleia.subscription_update', (event: any) => {
      // @ts-ignore
      this.trigger('presence:subscription_update', event);
    });

    this.initialized = true;
  }

  /**
   * Get presence for a single user.
   */
  getPresence(personId: string): Promise<PresenceStatusObject> {
    // @ts-ignore
    return this.webex.internal.presence.get(personId);
  }

  /**
   * Get presences for a list of users.
   */
  listPresences(personIds: string[]): Promise<{statusList: PresenceStatusObject[]}> {
    // @ts-ignore
    return this.webex.internal.presence.list(personIds);
  }

  /**
   * Subscribe to presence updates for the provided users.
   */
  subscribe(personIds: string[], subscriptionTtl?: number): Promise<PresenceResponses> {
    const ttl = subscriptionTtl ?? serviceConfig.presenceService.subscriptionTtl;

    // @ts-ignore
    return this.webex.internal.presence.subscribe(personIds, ttl);
  }

  /**
   * Unsubscribe from presence updates for the provided users.
   */
  unsubscribe(personIds: string[]): Promise<any> {
    // @ts-ignore
    return this.webex.internal.presence.unsubscribe(personIds);
  }

  /**
   * Set the current user's presence status.
   */
  setStatus(status: string, ttl: number) {
    // @ts-ignore
    return this.webex.internal.presence.setStatus(status, ttl);
  }

  /**
   * Helper to enqueue presence fetch/subscribe workflow (delegates to existing worker).
   */
  enqueue(personId: string) {
    // @ts-ignore
    return this.webex.internal.presence.enqueue(personId);
  }

  /**
   * Remove a queued watcher (delegates to existing worker).
   */
  dequeue(personId: string) {
    // @ts-ignore
    return this.webex.internal.presence.dequeue(personId);
  }

  /**
   * Returns true if the plugin is initialized and mercury has been wired for presence updates.
   */
  isInitialized() {
    return this.initialized;
  }
}

export {serviceConfig as config};
