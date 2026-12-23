//go:build !server

package app

import (
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// addMarketplace puts "Marketplace…" under About in the macOS app menu. No accelerator: the menu would swallow the
// key before the page, and keymap.json could not change it.
func addMarketplace(menu *application.Menu) {
	if runtime.GOOS != "darwin" {
		return
	}
	sub := menu.ItemAt(0).GetSubmenu()
	about := sub.ItemAt(0)
	sub.RemoveMenuItem(about)
	item := application.NewMenuItem("Marketplace…").OnClick(func(*application.Context) { ConfigService{}.ShowMarketplace() })
	sub.Prepend(application.NewMenuFromItems(about, application.NewMenuItemSeparator(), item))
}

// CloseTabNotWindow moves the menu's "Close" from Cmd+W to Cmd+Shift+W: Cmd+W reaches the page and closes the tab.
func CloseTabNotWindow(a *application.App) {
	menu := application.DefaultApplicationMenu()
	if item := menu.FindByLabel("Close"); item != nil {
		item.SetAccelerator("CmdOrCtrl+Shift+w")
	}
	addMarketplace(menu)
	a.Menu.Set(menu)
}
