package app

import "github.com/wailsapp/wails/v3/pkg/application"

// ShowMarketplace brings an editor window to the front with the marketplace open: the menu item and the Settings
// window's "Get more".
// Without one, a new window starts on it.
func (ConfigService) ShowMarketplace() {
	a := application.Get()
	w := a.Window.Current()
	if w == nil || w.Name() == "settings" {
		w = editorWindow(a.Window.GetAll())
	}
	if w != nil {
		w.UnMinimise()
		w.Show()
		w.Focus()
		// this window only: an event would reach every one
		w.ExecJS(`window.dispatchEvent(new Event("ayaz:marketplace"))`)
		return
	}
	NewWindow(a, "", "/?new&market")
}

// editorWindow is the newest window that is not the Settings window; nil if there is none.
func editorWindow(all []application.Window) (found application.Window) {
	for _, w := range all {
		if w.Name() != "settings" && (found == nil || w.ID() > found.ID()) {
			found = w
		}
	}
	return found
}
