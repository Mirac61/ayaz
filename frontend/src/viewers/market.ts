// The marketplace as a tab. React and the page load when the first one opens.
import { registerViewer, type ViewHandle } from "../core/viewers";
import { MARKET } from "../shell/marketWish";

function mountMarket(el: HTMLElement): ViewHandle {
  let gone = false;
  let unmount = () => {};
  // asked for before the page is there: it takes the focus when it mounts. A tab restored beside the code must not.
  let autoFocus = false;
  const focus = () => {
    autoFocus = true;
    el.querySelector<HTMLInputElement>(".mk-search")?.focus();
  };
  void Promise.all([import("react"), import("react-dom/client"), import("../shell/Marketplace")]).then(
    ([react, dom, page]) => {
      if (gone) {
        return;
      }
      const root = dom.createRoot(el);
      root.render(react.createElement(page.Marketplace, { autoFocus }));
      unmount = () => root.unmount();
    },
    (e) => (el.textContent = `The marketplace could not be loaded: ${e instanceof Error ? e.message : e}`),
  );
  return {
    focus,
    status: () => "",
    dispose() {
      gone = true;
      // a tab can close from inside a React handler, where an unmount has to wait
      queueMicrotask(() => unmount());
    },
  };
}

registerViewer({ id: "marketplace", exts: [], scheme: MARKET, mount: mountMarket });
