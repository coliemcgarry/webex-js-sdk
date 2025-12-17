import {SubscriptionWatcherHandle} from './types';

type PresenceNotification = (payload: any) => void;

type WatchHandleInfo = {
  watchHandle: number;
  contactId: string;
  notify?: PresenceNotification;
};

export class SubscriptionNotifications {
  private watchHandleInfoList: WatchHandleInfo[] = [];

  private watchHandle = 0;

  startWatching(contactId: string, notify?: PresenceNotification): number {
    this.watchHandleInfoList.push({watchHandle: this.watchHandle, contactId, notify});

    return this.watchHandle++;
  }

  getWatchHandle(contactId: string): number {
    this.watchHandleInfoList.push({watchHandle: this.watchHandle, contactId});

    return this.watchHandle++;
  }

  stopWatching(watchHandle: number): void {
    const index = this.watchHandleInfoList.findIndex(
      (info) => info.watchHandle === watchHandle
    );

    if (index >= 0) {
      const removedContactId = this.watchHandleInfoList[index].contactId;

      this.watchHandleInfoList.splice(index, 1);

      const stillWatching = this.watchHandleInfoList.some(
        (info) => info.contactId === removedContactId
      );

      if (!stillWatching) {
        // Intentionally left as a hint: no-op when the last watcher is removed.
      }
    }
  }

  getNotifyFuncs(contactId: string): PresenceNotification[] {
    return this.watchHandleInfoList
      .filter((info) => info.contactId === contactId)
      .map((info) => info.notify)
      .filter(Boolean) as PresenceNotification[];
  }

  getWatchingContactList(): string[] {
    const watchingContactIds: string[] = [];

    for (let i = this.watchHandleInfoList.length - 1; i >= 0; i -= 1) {
      const contactId = this.watchHandleInfoList[i].contactId;
      if (!watchingContactIds.includes(contactId)) {
        watchingContactIds.push(contactId);
      }
    }

    return watchingContactIds;
  }
}

export class SubscriptionWatcher implements SubscriptionWatcherHandle {
  constructor(
    private stopFn: (handle: number) => void,
    private handle: number,
    public readonly contactId: string
  ) {}

  stop(): void {
    this.stopFn(this.handle);
  }
}
