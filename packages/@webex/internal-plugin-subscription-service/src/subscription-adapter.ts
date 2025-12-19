import {EventEmitter} from 'events';
import {WebexPlugin} from '@webex/webex-core';

export type ContactIdWithRefresh = {contactId: string; refresh: boolean};
export type SubscriptionTtlUpdate = {contactId: string; subscriptionTtl: number};
export type AdapterResult = {
  errorHappened: boolean;
  rateLimitError?: boolean;
  retryAfter?: number;
};

const USERSUB_SUBSCRIPTION_TTL_SECONDS = 600;
const SUBSCRIPTION_HEADER = {'Cisco-Usersub-Device-Caps': 'subs:2'};

export default class SubscriptionAdapter extends WebexPlugin {
  private emitter = new EventEmitter();

  initialize() {
    // Listen for subscription updates from Mercury
    // @ts-ignore
    this.webex.internal.mercury.on('event:usersub.subscription_status', this.onMercuryEvent);
    // @ts-ignore
    this.webex.internal.mercury.on('event:usersub.userstate', this.onMercuryEvent);
  }

  onTtlUpdate(handler: (updates: SubscriptionTtlUpdate[]) => void) {
    this.emitter.on('ttlUpdate', handler);

    return () => this.emitter.off('ttlUpdate', handler);
  }

  onContactsEvicted(handler: (contactIds: string[]) => void) {
    this.emitter.on('evicted', handler);

    return () => this.emitter.off('evicted', handler);
  }

  userSubSubscribe(
    contactIdsWithRefresh: ContactIdWithRefresh[],
    isSelfSubscription: boolean,
    mercuryConnectionPreviouslyLost = false
  ): Promise<AdapterResult> {
    const body: any = {
      ttl: USERSUB_SUBSCRIPTION_TTL_SECONDS,
    };

    if (!isSelfSubscription) {
      body.users = contactIdsWithRefresh.map((entry) => ({
        user: entry.contactId,
        ...(entry.refresh ? {refresh: true} : {}),
      }));
    }

    // @ts-ignore
    return this.webex
      .request({
        method: 'POST',
        service: 'usersub',
        resource: 'subscribe',
        headers: SUBSCRIPTION_HEADER,
        body,
        ...(mercuryConnectionPreviouslyLost ? {qs: {reason: 'reconnect'}} : {}),
      })
      .then((res: any) => ({
        errorHappened: res.statusCode >= 400,
        rateLimitError: res.statusCode === 429,
        retryAfter: res.headers?.['retry-after'] ? Number(res.headers['retry-after']) * 1000 : undefined,
      }))
      .catch((error: any) => {
        // @ts-ignore
        this.logger.warn('SubscriptionAdapter#userSubSubscribe failed', error);

        const retryAfter = error?.headers?.['retry-after']
          ? Number(error.headers['retry-after']) * 1000
          : undefined;

        return {
          errorHappened: true,
          rateLimitError: error?.statusCode === 429,
          retryAfter,
        };
      });
  }

  setCustomStatus(contactId: string, statusMessage: string, ttl: number): Promise<AdapterResult> {
    const body = {
      users: [contactId],
      compositions: [
        {
          composition: {
            customStatusMessage: statusMessage,
          },
          type: 'customStatus',
          ttl,
        },
      ],
    };

    // @ts-ignore
    return this.webex
      .request({
        method: 'POST',
        service: 'usersub',
        resource: 'publish',
        body,
      })
      .then((res: any) => ({
        errorHappened: res.statusCode >= 400,
        rateLimitError: res.statusCode === 429,
        retryAfter: res.headers?.['retry-after'] ? Number(res.headers['retry-after']) * 1000 : undefined,
      }))
      .catch((error: any) => {
        // @ts-ignore
        this.logger.warn('SubscriptionAdapter#setCustomStatus failed', error);

        const retryAfter = error?.headers?.['retry-after']
          ? Number(error.headers['retry-after']) * 1000
          : undefined;

        return {
          errorHappened: true,
          rateLimitError: error?.statusCode === 429,
          retryAfter,
        };
      });
  }

  private onMercuryEvent = (envelope: any) => {
    try {
      const data = envelope?.data?.data || envelope?.data || envelope;

      if (!data) {
        return;
      }

      const eventType = data.eventType as string;

      if (eventType === 'usersub.userstate') {
        this.parseSubscriptionStatusUpdates(data, 'subStatuses');
      } else if (eventType === 'usersub.subscription_status') {
        this.parseSubscriptionStatusUpdates(data, 'statuses');
      }
    } catch (error) {
      // @ts-ignore
      this.logger.warn('SubscriptionAdapter failed to process mercury event', error);
    }
  };

  private parseSubscriptionStatusUpdates(data: any, statusFieldName: string) {
    const statuses = data?.[statusFieldName];

    if (!Array.isArray(statuses)) {
      return;
    }

    const ttlUpdates: SubscriptionTtlUpdate[] = [];
    const evicted: string[] = [];

    statuses.forEach((status: any) => {
      const message = typeof status?.message === 'string' ? status.message.toLowerCase() : '';

      if (message === 'success') {
        const contactId = status.user || status.personId || status.userId;
        const ttlSeconds = Number(status.ttl) || 0;

        if (contactId) {
          ttlUpdates.push({
            contactId,
            // Reduce ttl by a minute to renew ahead of expiry
            subscriptionTtl: Math.max((ttlSeconds - 60) * 1000, 0),
          });
        }
      } else if (status?.evicted) {
        const contactId = status.user || status.personId || status.userId;

        if (contactId) {
          evicted.push(contactId);
        }
      }
    });

    if (ttlUpdates.length) {
      this.emitter.emit('ttlUpdate', ttlUpdates);
    }

    if (evicted.length) {
      this.emitter.emit('evicted', evicted);
    }
  }
}
