/* eslint-disable class-methods-use-this */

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

    this.webex.once('ready', () => this.initialize());
  }

  private initialize() {
    // Ensure mercury is listening for presence subscription updates so we can bubble them.
    this.webex.internal.mercury.on('event:apheleia.subscription_update', (event: any) => {
      this.trigger('presence:subscription_update', event);
    });

    this.initialized = true;
  }

  /**
   * Get presence for a single user.
   */
  getPresence(personId: string): Promise<PresenceStatusObject> {
    return this.webex.internal.presence.get(personId);
  }

  /**
   * Get presences for a list of users.
   */
  listPresences(personIds: string[]): Promise<{statusList: PresenceStatusObject[]}> {
    return this.webex.internal.presence.list(personIds);
  }

  /**
   * Subscribe to presence updates for the provided users.
   */
  subscribe(personIds: string[], subscriptionTtl?: number): Promise<PresenceResponses> {
    const ttl = subscriptionTtl ?? serviceConfig.presenceService.subscriptionTtl;

    return this.webex.internal.presence.subscribe(personIds, ttl);
  }

  /**
   * Unsubscribe from presence updates for the provided users.
   */
  unsubscribe(personIds: string[]): Promise<any> {
    return this.webex.internal.presence.unsubscribe(personIds);
  }

  /**
   * Set the current user's presence status.
   */
  setStatus(status: string, ttl: number) {
    return this.webex.internal.presence.setStatus(status, ttl);
  }

  /**
   * Helper to enqueue presence fetch/subscribe workflow (delegates to existing worker).
   */
  enqueue(personId: string) {
    return this.webex.internal.presence.enqueue(personId);
  }

  /**
   * Remove a queued watcher (delegates to existing worker).
   */
  dequeue(personId: string) {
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
