//go:build !server

package app

import (
	"runtime"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Wails' accelerator.String() formats the Cmd modifier using the host OS (Cmd on darwin, Ctrl elsewhere).
func hostAccel(a string) string {
	if runtime.GOOS != "darwin" {
		return strings.ReplaceAll(a, "Cmd+", "Ctrl+")
	}
	return a
}

// Mirrors Wails' pkg/application/roles.go: CloseWindow lives in File on macOS and in Window on Windows/Linux.
func makeTestMenu(goos string) *application.Menu {
	menu := application.NewMenu()
	if goos == "darwin" {
		appSub := application.NewMenu()
		appSub.Add("About Ayaz")
		appSub.AddSeparator()
		appSub.Add("Quit Ayaz")
		menu.Append(application.NewMenuFromItems(application.NewSubmenu("Ayaz", appSub)))
	}
	fileSub := application.NewMenu()
	if goos == "darwin" {
		fileSub.Add("Close").SetAccelerator("CmdOrCtrl+w")
	} else {
		fileSub.Add("Quit")
	}
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("File", fileSub)))
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("Edit", application.NewMenu())))
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("View", application.NewMenu())))
	winSub := application.NewMenu()
	winSub.Add("Minimize")
	winSub.Add("Zoom")
	if goos != "darwin" {
		winSub.Add("Close").SetAccelerator("CmdOrCtrl+w")
	}
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("Window", winSub)))
	helpSub := application.NewMenu()
	helpSub.Add("Learn More")
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("Help", helpSub)))
	return menu
}

func TestBuildAppMenuCrossPlatform(t *testing.T) {
	for _, goos := range []string{"darwin", "windows", "linux"} {
		t.Run(goos, func(t *testing.T) {
			var ranCmds []string
			var settingsOpened, marketplaceOpened, windowsOpened int
			bound := make(map[string]func())
			boundItems := make(map[string]*application.MenuItem)

			act := menuActions{
				run:             func(id string) { ranCmds = append(ranCmds, id) },
				openSettings:    func() { settingsOpened++ },
				showMarketplace: func() { marketplaceOpened++ },
				newWindow:       func() { windowsOpened++ },
				onBind: func(item *application.MenuItem, fn func()) {
					bound[item.Label()] = fn
					boundItems[item.Label()] = item
				},
			}
			menu := makeTestMenu(goos)
			buildAppMenu(menu, goos, act)

			// Help menu must replace Wails' default "Learn More".
			help := submenuByLabel(menu, "Help")
			if help == nil {
				t.Fatal("missing Help menu")
			}
			if help.FindByLabel("Learn More") != nil {
				t.Error("expected Wails default Learn More item to be removed")
			}
			if help.FindByLabel("Documentation") == nil {
				t.Error("expected Documentation in Help menu")
			}

			// File menu must have core file actions across all platforms.
			file := submenuByLabel(menu, "File")
			if file == nil {
				t.Fatal("missing File menu")
			}
			for _, label := range []string{"New File…", "New Window", "Open File…", "Open Folder…", "Save", "Save All", "Close Tab"} {
				if file.FindByLabel(label) == nil {
					t.Errorf("missing %q in File menu", label)
				}
			}

			// Close role moves from CmdOrCtrl+W to CmdOrCtrl+Shift+W on all platforms (File on macOS, Window on Windows/Linux).
			closeParent := submenuByLabel(menu, "Window")
			if goos == "darwin" {
				closeParent = file
				appSub := menu.ItemAt(0).GetSubmenu()
				if appSub.FindByLabel("Settings…") == nil || appSub.FindByLabel("Marketplace…") == nil {
					t.Error("expected Settings… and Marketplace… in macOS App menu")
				}
				if appSub.FindByLabel("Check for Updates…") == nil {
					t.Error("expected Check for Updates… in macOS App menu")
				}
				if help.FindByLabel("Check for Updates…") != nil {
					t.Error("expected Check for Updates… not to be duplicated in macOS Help menu")
				}
			} else {
				if file.FindByLabel("Settings…") == nil || file.FindByLabel("Marketplace…") == nil {
					t.Errorf("expected Settings… and Marketplace… in File menu on %s", goos)
				}
				if help.FindByLabel("Check for Updates…") == nil {
					t.Errorf("expected Check for Updates… in Help menu on %s", goos)
				}
			}
			if closeItem := closeParent.FindByLabel("Close"); closeItem == nil || closeItem.GetAccelerator() != hostAccel("Cmd+Shift+W") {
				got := ""
				if closeItem != nil {
					got = closeItem.GetAccelerator()
				}
				t.Errorf("expected Close accelerator to be %q on %s, got %q", hostAccel("Cmd+Shift+W"), goos, got)
			}

			// View menu includes Editor submenu and core toggles.
			view := submenuByLabel(menu, "View")
			if view == nil {
				t.Fatal("missing View menu")
			}
			if view.FindByLabel("Command Palette…") == nil || view.FindByLabel("Toggle Sidebar") == nil || view.FindByLabel("Toggle Terminal Panel") == nil {
				t.Error("missing core View menu items")
			}
			editor := submenuByLabel(view, "Editor")
			if editor == nil || editor.FindByLabel("Toggle Word Wrap") == nil || editor.FindByLabel("Toggle Vim Mode") == nil {
				t.Error("missing Editor submenu items in View menu")
			}

			// Window menu includes pane & tab controls.
			win := submenuByLabel(menu, "Window")
			if win == nil || win.FindByLabel("Split Pane Right") == nil || win.FindByLabel("Next Tab") == nil {
				t.Error("missing core Window menu items")
			}

			// Decision B: custom menu items must not set OS accelerators.
			for label, item := range boundItems {
				if got := item.GetAccelerator(); got != "" {
					t.Errorf("custom menu item %q on %s must not set an OS accelerator, got %q", label, goos, got)
				}
			}

			// Verify OnClick callbacks dispatch expected command IDs and actions.
			wantCmds := map[string]string{
				"New File…":             "file.new",
				"Open File…":            "file.open",
				"Open Folder…":          "folder.open",
				"Save":                  "file.save",
				"Save All":              "file.saveAll",
				"Close Tab":             "tab.close",
				"Search in Files…":      "find.grep",
				"Find Files…":           "find.files",
				"Format Document":       "lsp.format",
				"Command Palette…":      "find.commands",
				"Toggle Sidebar":        "view.sidebar",
				"Toggle Terminal Panel": "term.panel",
				"Toggle Vim Mode":       "editor.toggleVim",
				"Split Pane Right":      "pane.splitRight",
				"Reopen Closed Tab":     "tab.reopen",
				"Documentation":         "app.docs",
				"Check for Updates…":    "ayaz.checkForUpdates",
			}
			for label, wantID := range wantCmds {
				fn, ok := bound[label]
				if !ok {
					t.Errorf("missing OnClick binding for %q on %s", label, goos)
					continue
				}
				ranCmds = nil
				fn()
				if len(ranCmds) != 1 || ranCmds[0] != wantID {
					t.Errorf("clicking %q on %s dispatched %v, want [%q]", label, goos, ranCmds, wantID)
				}
			}

			if fn := bound["Settings…"]; fn == nil {
				t.Errorf("missing OnClick binding for Settings… on %s", goos)
			} else {
				fn()
				if settingsOpened != 1 {
					t.Errorf("expected Settings… to invoke openSettings once, got %d", settingsOpened)
				}
			}
			if fn := bound["Marketplace…"]; fn == nil {
				t.Errorf("missing OnClick binding for Marketplace… on %s", goos)
			} else {
				fn()
				if marketplaceOpened != 1 {
					t.Errorf("expected Marketplace… to invoke showMarketplace once, got %d", marketplaceOpened)
				}
			}
			if fn := bound["New Window"]; fn == nil {
				t.Errorf("missing OnClick binding for New Window on %s", goos)
			} else {
				fn()
				if windowsOpened != 1 {
					t.Errorf("expected New Window to invoke newWindow once, got %d", windowsOpened)
				}
			}
		})
	}
}
