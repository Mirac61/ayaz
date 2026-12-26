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
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("Window", application.NewMenu())))
	helpSub := application.NewMenu()
	helpSub.Add("Learn More")
	menu.Append(application.NewMenuFromItems(application.NewSubmenu("Help", helpSub)))
	return menu
}

func TestBuildAppMenuCrossPlatform(t *testing.T) {
	for _, goos := range []string{"darwin", "windows", "linux"} {
		t.Run(goos, func(t *testing.T) {
			act := menuActions{
				run:             func(string) {},
				openSettings:    func() {},
				showMarketplace: func() {},
				newWindow:       func() {},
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

			// Settings & Marketplace live in AppMenu on macOS, File menu on Windows/Linux.
			if goos == "darwin" {
				appSub := menu.ItemAt(0).GetSubmenu()
				if appSub.FindByLabel("Settings…") == nil || appSub.FindByLabel("Marketplace…") == nil {
					t.Error("expected Settings… and Marketplace… in macOS App menu")
				}
				if closeItem := menu.FindByLabel("Close"); closeItem == nil || closeItem.GetAccelerator() != hostAccel("Cmd+Shift+W") {
					t.Errorf("expected Close accelerator to be %q, got %q", hostAccel("Cmd+Shift+W"), closeItem.GetAccelerator())
				}
			} else {
				if file.FindByLabel("Settings…") == nil || file.FindByLabel("Marketplace…") == nil {
					t.Errorf("expected Settings… and Marketplace… in File menu on %s", goos)
				}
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

			// Check OS-appropriate shortcuts (no Vim/shell-conflicting Ctrl chords on Windows/Linux).
			wantAccels := map[string]string{
				"Close Tab":        "",
				"New File…":        "",
				"Command Palette…": "Ctrl+Shift+P",
				"Search in Files…": "Ctrl+Shift+F",
				"Open Folder…":     "Ctrl+Shift+O",
				"Documentation":    "F1",
			}
			if goos == "darwin" {
				wantAccels["Command Palette…"] = "Cmd+Shift+P"
				wantAccels["Search in Files…"] = "Cmd+Shift+F"
				wantAccels["Open Folder…"] = "Cmd+O"
				wantAccels["Save"] = "Cmd+S"
				wantAccels["Toggle Sidebar"] = "Cmd+B"
				wantAccels["Toggle Terminal Panel"] = "Cmd+J"
				wantAccels["Find Files…"] = "Cmd+P"
				wantAccels["Settings…"] = "Cmd+,"
			} else {
				wantAccels["Save"] = ""
				wantAccels["Toggle Sidebar"] = ""
				wantAccels["Toggle Terminal Panel"] = ""
				wantAccels["Find Files…"] = ""
				wantAccels["Settings…"] = "Ctrl+,"
			}
			for label, want := range wantAccels {
				item := menu.FindByLabel(label)
				if item == nil {
					t.Errorf("missing menu item %q", label)
					continue
				}
				if got := item.GetAccelerator(); got != hostAccel(want) {
					t.Errorf("accelerator for %q on %s: got %q, want %q", label, goos, got, hostAccel(want))
				}
			}
		})
	}
}
