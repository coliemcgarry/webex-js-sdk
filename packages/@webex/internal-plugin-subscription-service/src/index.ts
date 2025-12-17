import {registerInternalPlugin} from '@webex/webex-core';

import SubscriptionService from './subscription-service';
import config from './config';

registerInternalPlugin('subscriptionService', SubscriptionService, {
  config,
});

export default SubscriptionService;
