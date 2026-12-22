// Settings is a window of its own on the same origin, so localStorage carries the wish for the extension pages over.
export const EXTENSIONS_KEY = "ayaz.extensions";

export const requestExtensions = () => {
  try {
    localStorage.setItem(EXTENSIONS_KEY, "1");
  } catch {
    /* no storage: Settings still opens, on its first page */
  }
};
export const extensionsRequested = () => localStorage.getItem(EXTENSIONS_KEY) === "1";
export const clearExtensionsRequest = () => localStorage.removeItem(EXTENSIONS_KEY);
