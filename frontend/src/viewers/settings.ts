// Settings as a tab. There is one page per window and it stays mounted: closing or switching the tab only takes its
// element out, so unsaved edits are still there when it comes back.
import { settings } from "../core/settings";
import { registerViewer, type ViewHandle } from "../core/viewers";
import { applyIconPack } from "../theme/iconPacks";
import { SETTINGS } from "../shell/pages";

let page: HTMLDivElement | null = null;

function load(): HTMLDivElement {
  const el = document.createElement("div");
  el.style.height = "100%";
  void Promise.all([
    import("react"),
    import("react-dom/client"),
    import("../shell/SettingsPage"),
    import("../core/backend").then(({ backend }) => backend.configWorkspace()),
  ]).then(
    ([react, dom, m, ws]) => dom.createRoot(el).render(react.createElement(m.SettingsPage, { ws })),
    (e) => {
      el.textContent = `Settings could not be loaded: ${e instanceof Error ? e.message : e}`;
      // the next open tries again
      page = null;
    },
  );
  return el;
}

function mountSettings(el: HTMLElement): ViewHandle {
  const mine = (page ??= load());
  el.append(mine);
  let wait: MutationObserver | null = null;
  const tab = () => mine.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  const stopWaiting = () => {
    wait?.disconnect();
    wait = null;
  };
  return {
    // asked for before the page is there: take it once it is
    focus() {
      stopWaiting();
      const target = tab();
      if (target) {
        return target.focus();
      }
      wait = new MutationObserver(() => {
        const ready = tab();
        if (ready) {
          stopWaiting();
          ready.focus();
        }
      });
      wait.observe(mine, { childList: true, subtree: true });
    },
    status: () => "",
    // a split may have taken the page over meanwhile: only remove it from the own pane
    dispose() {
      stopWaiting();
      if (mine.parentElement === el) {
        mine.remove();
        // the Themes page may have been previewing an icon pack
        applyIconPack(settings().iconPack);
      }
    },
  };
}

registerViewer({ id: "settings", exts: [], scheme: SETTINGS, mount: mountSettings });
