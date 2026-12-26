package app

import "github.com/wailsapp/wails/v3/pkg/application"

// ShowMarketplace brings an editor window to the front with the marketplace open, for the menu item.
// Without one, a new window starts on it.
func (ConfigService) ShowMarketplace() {
	showPage(`window.dispatchEvent(new Event("ayaz:marketplace"))`, "/?new&market")
}

// ShowSettings brings an editor window to the front with the settings tab open, for the menu item.
// Without one, a new window starts on it.
func (ConfigService) ShowSettings() {
	showPage(`window.dispatchEvent(new Event("ayaz:settings"))`, "/?new&settings")
}

func showPage(js, fallbackURL string) {
	a := application.Get()
	w := a.Window.Current()
	if w == nil {
		for _, other := range a.Window.GetAll() {
			if w == nil || other.ID() > w.ID() {
				w = other
			}
		}
	}
	if w != nil {
		w.UnMinimise()
		w.Show()
		w.Focus()
		// this window only: an event would reach every one
		w.ExecJS(js)
		return
	}
	NewWindow(a, "", fallbackURL)
}
