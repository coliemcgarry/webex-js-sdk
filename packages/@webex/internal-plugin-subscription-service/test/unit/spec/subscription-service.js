import MockWebex from '@webex/test-helper-mock-webex';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';

import SubscriptionService from '../../../src';

describe('internal-plugin-subscription-service', () => {
  let webex;
  let service;
  let socket;

  beforeEach(() => {
    const http = {
      subscribe: sinon.stub().resolves({}),
      setCustomStatus: sinon.stub().resolves(),
    };
    socket = {
      onSubscriptionEvent: sinon.spy(),
      offSubscriptionEvent: sinon.spy(),
    };

    webex = new MockWebex({
      children: {
        subscriptionService: SubscriptionService,
      },
    });

    webex.config.subscriptionService = {
      socket,
      startWatchingTimeoutMs: 0,
    };
    webex.internal.device.userId = 'self-id';

    service = webex.internal.subscriptionService;
    service.serviceConfig = {
      ...service.serviceConfig,
      startWatchingTimeoutMs: 0,
    };
    service.http = http;
    service.socket = socket;
    service.manager.http = http;
    service.manager.config = {
      ...service.manager.config,
      startWatchingTimeoutMs: 0,
    };
    service.initialize();
  });

  afterEach(() => {
    service.destroy();
  });

  const flushTimers = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  describe('#subscribe', () => {
    it('returns watcher handles that stop tracking when stop() is called', () => {
      const watchers = service.subscribe(['contact-1']);

      assert.lengthOf(watchers, 1);
      assert.deepEqual(service.getSubscribedContacts(), ['contact-1']);

      watchers[0].stop();

      assert.deepEqual(service.getSubscribedContacts(), []);
    });

    it('kicks off subscription requests through the injected http client', async () => {
      const httpSubscribeStub = service.http.subscribe;
      httpSubscribeStub.resetHistory();

      const watchers = service.subscribe(['contact-1', 'contact-2']);

      assert.lengthOf(watchers, 2);

      await flushTimers();

      sinon.assert.called(httpSubscribeStub);
      const [contactsArg, optionsArg] = httpSubscribeStub.firstCall.args;
      assert.sameDeepMembers(contactsArg, [
        {id: 'contact-1', refresh: true},
        {id: 'contact-2', refresh: true},
      ]);
      assert.deepEqual(optionsArg, {
        isSelfSubscription: false,
        mercuryConnectionPreviouslyLost: false,
      });
    });
  });

  describe('socket events', () => {
    it('processes evicted contacts from socket updates', () => {
      const evictedSpy = sinon.spy();

      service.on('contacts:evicted', evictedSpy);

      const handler = socket.onSubscriptionEvent.firstCall.args[0];

      handler({
        statuses: [
          {user: 'contact-1', evicted: true},
          {user: 'contact-2', evicted: true},
        ],
      });

      sinon.assert.calledOnce(evictedSpy);
      sinon.assert.calledWithMatch(evictedSpy, {
        contactIds: ['contact-1', 'contact-2'],
      });
    });
  });
});
