import type { Announcement } from '../../shared/announcement';
import { LaterFeedApi } from '../../shared/laterfeedApi';
import { logger } from '../../shared/logger';
import { loadLastDismissedAnnouncementId } from '../../shared/storage';
import { withStorageVersion } from '../../shared/storageAccess';

export interface AnnouncementControls {
  load(): Promise<Announcement | null>;
  dismiss(id: string): Promise<void>;
}

export function createAnnouncementControls(origin: string): AnnouncementControls {
  const api = new LaterFeedApi(origin);
  return {
    async load() {
      const result = await api.getAnnouncement();
      if (!result.ok) {
        logger.debug('Could not load the extension announcement:', result.error);
        return null;
      }
      const { announcement } = result.value;
      if (!announcement) return null;
      const dismissedId = await loadLastDismissedAnnouncementId().catch(error => {
        logger.warn('Could not read the announcement dismissal:', error);
        return null;
      });
      return announcement.id === dismissedId ? null : announcement;
    },
    async dismiss(id) {
      await chrome.runtime.sendMessage(withStorageVersion({ type: 'DISMISS_ANNOUNCEMENT', id }));
    },
  };
}
