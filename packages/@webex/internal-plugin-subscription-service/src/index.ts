/*!
 * Copyright (c) 2024 Cisco Systems, Inc.
 */

import {registerInternalPlugin} from '@webex/webex-core';

import SubscriptionService, {config} from './subscription-service';

registerInternalPlugin('subscriptionService', SubscriptionService, {
  config,
});

export {default} from './subscription-service';
export {config};
export {withSubscription} from './subscription-service';
export type {ISubscriptionWatcher, ISubscriptionService} from './subscription-service';
