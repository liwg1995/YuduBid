import type { UpdateSource } from './types';

const UPDATE_SOURCE_KEY = 'yibiao-update-source';
export const DISMISS_STARTUP_UPDATE_EVENT = 'yibiao-dismiss-startup-update';

export function getStoredUpdateSource(): UpdateSource {
  const value = window.localStorage.getItem(UPDATE_SOURCE_KEY);
  return value === 'github' || value === 'gitcode' ? value : 'auto';
}

export function dismissStartupUpdate() {
  window.dispatchEvent(new Event(DISMISS_STARTUP_UPDATE_EVENT));
}

export function setStoredUpdateSource(source: UpdateSource) {
  window.localStorage.setItem(UPDATE_SOURCE_KEY, source);
  dismissStartupUpdate();
}
