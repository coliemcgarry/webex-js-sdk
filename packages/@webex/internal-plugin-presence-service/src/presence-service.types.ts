export type PresenceStatusObject = {
  subject: string;
  status?: string;
  [key: string]: any;
};

export type PresenceResponses = {
  responses?: any[];
  [key: string]: any;
};

export type PresenceUpdateHandler = (presence: PresenceStatusObject) => void;

export interface IPresenceService {
  /**
   * Subscribe to presence updates for a set of contactIds.
   * Returns a function to stop watching and unsubscribe handlers.
   */
  subscribe(contactIds: string[], handler?: PresenceUpdateHandler): {stop: () => void};
  /**
   * Returns the last presence payload we saw for a contactId.
   */
  getCachedPresence(contactId: string): PresenceStatusObject | undefined;
  /**
   * Add a global listener for any presence update event.
   */
  onPresence(handler: PresenceUpdateHandler): () => void;
  /**
   * True once mercury wiring is established.
   */
  isInitialized(): boolean;
}
