export interface GreyforgeDebugHook {
  ready: boolean;
  getState: () => Record<string, unknown>;
}

declare global {
  interface Window {
    __greyforge?: GreyforgeDebugHook;
  }
}

export function installDebugHook(getState: () => Record<string, unknown>): void {
  window.__greyforge = { ready: true, getState };
}
