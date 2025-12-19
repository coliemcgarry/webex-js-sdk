export type PresenceNotificationFunc = (payload: any) => void;
export type PresenceNotificationFuncs = Array<PresenceNotificationFunc | undefined>;
export type WatchHandle = number;

type WatchHandleInfo = {
  watchHandle: WatchHandle;
  contactId: string;
  notifyFunc?: PresenceNotificationFunc;
};

export default class SubscriptionNotifications {
  private watchHandleInfoList: WatchHandleInfo[] = [];

  private watchHandle: WatchHandle = 0;

  startWatching(contactId: string, notifyFunc?: PresenceNotificationFunc) {
    const handle = this.watchHandle++;

    this.watchHandleInfoList.push({watchHandle: handle, contactId, notifyFunc});

    return handle;
  }

  getWatchHandle(contactId: string) {
    return this.startWatching(contactId);
  }

  stopWatching(watchHandle: WatchHandle) {
    const index = this.watchHandleInfoList.findIndex(
      (info) => info.watchHandle === watchHandle
    );

    if (index === -1) {
      return;
    }

    const [removed] = this.watchHandleInfoList.splice(index, 1);

    // Clean up any orphaned entries for the same contactId
    const stillWatching = this.watchHandleInfoList.some(
      (info) => info.contactId === removed.contactId
    );

    if (!stillWatching) {
      // No-op; we keep behaviour parity for potential logging hooks later.
    }
  }

  getNotifyFuncs(contactId: string): PresenceNotificationFuncs {
    return this.watchHandleInfoList
      .filter((info) => info.contactId === contactId)
      .map((info) => info.notifyFunc);
  }

  getWatchingContactList(): string[] {
    const contacts: string[] = [];

    // Reverse to get most-recent first and remove duplicates
    [...this.watchHandleInfoList].reverse().forEach((info) => {
      if (info.contactId && !contacts.includes(info.contactId)) {
        contacts.push(info.contactId);
      }
    });

    return contacts;
  }
}
