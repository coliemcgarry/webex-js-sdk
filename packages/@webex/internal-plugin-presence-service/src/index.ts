/*!
 * Copyright (c) 2024 Cisco Systems, Inc.
 */

import {registerInternalPlugin} from '@webex/webex-core';

import PresenceService, {config} from './presence-service';

registerInternalPlugin('presenceService', PresenceService, {
  config,
});

export {default} from './presence-service';
export {config};
