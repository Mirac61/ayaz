// Tabs that are a page of the app, not a file: nothing to reload, copy, reveal or list as recent.
import { MARKET } from "./marketWish";

export const SETTINGS = "settings://";
export const PAGES: Record<string, string> = { [MARKET]: "Marketplace", [SETTINGS]: "Settings" };
export const isPage = (path: string) => Object.prototype.hasOwnProperty.call(PAGES, path);

// Asks the window to show its settings: the workbench opens the tab, the start page opens an empty editor with it.
export const SETTINGS_EVENT = "ayaz:settings";
export const showSettings = () => void window.dispatchEvent(new Event(SETTINGS_EVENT));

// The Settings tab's unsaved edits: they outlive the tab (viewers/settings.ts), closing the window asks about them.
// save is the page's own, for :w and Cmd+S from its editor.
export const settingsDraft = { dirty: false, save: async (): Promise<boolean> => true };
