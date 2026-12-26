//go:build !server

package app

import (
	"encoding/json"
	"fmt"
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// menuActions holds the callbacks triggered by application menu items.
type menuActions struct {
	run             func(cmdID string)
	openSettings    func()
	showMarketplace func()
	newWindow       func()
	onBind          func(item *application.MenuItem, fn func()) // optional test hook to invoke bound callbacks
}

func defaultMenuActions() menuActions {
	return menuActions{
		run:             dispatchCommand,
		openSettings:    func() { ConfigService{}.ShowSettings() },
		showMarketplace: func() { ConfigService{}.ShowMarketplace() },
		newWindow:       func() { NewWindow(application.Get(), "", "/?new") },
	}
}

// dispatchCommand sends a command ID to the active window (or the newest open window).
func dispatchCommand(cmdID string) {
	a := application.Get()
	if a == nil {
		return
	}
	w := a.Window.Current()
	if w == nil {
		for _, other := range a.Window.GetAll() {
			if w == nil || other.ID() > w.ID() {
				w = other
			}
		}
	}
	if w == nil {
		return
	}
	w.UnMinimise()
	w.Show()
	w.Focus()
	id, err := json.Marshal(cmdID)
	if err != nil {
		return
	}
	// This window only: an app-wide event would run in every open window.
	w.ExecJS(fmt.Sprintf(`window.dispatchEvent(new CustomEvent("ayaz:command",{detail:%s}))`, id))
}

func bindClick(act menuActions, item *application.MenuItem, fn func()) {
	item.OnClick(func(*application.Context) {
		if fn != nil {
			fn()
		}
	})
	if act.onBind != nil {
		act.onBind(item, fn)
	}
}

// addCmd adds a menu item without an OS accelerator so keymap.json and webview shortcuts stay in control.
func addCmd(m *application.Menu, label, cmdID string, act menuActions) *application.MenuItem {
	item := m.Add(label)
	bindClick(act, item, func() {
		if act.run != nil {
			act.run(cmdID)
		}
	})
	return item
}

func addAction(m *application.Menu, label string, act menuActions, fn func()) *application.MenuItem {
	item := m.Add(label)
	bindClick(act, item, fn)
	return item
}

func submenuByLabel(menu *application.Menu, label string) *application.Menu {
	if item := menu.FindByLabel(label); item != nil {
		return item.GetSubmenu()
	}
	return nil
}

func buildAppMenu(menu *application.Menu, goos string, act menuActions) {
	if item := menu.FindByLabel("Close"); item != nil {
		item.SetAccelerator("CmdOrCtrl+Shift+w")
	}

	if goos == "darwin" {
		if appItem := menu.ItemAt(0); appItem != nil {
			if sub := appItem.GetSubmenu(); sub != nil {
				about := sub.ItemAt(0)
				if about != nil {
					sub.RemoveMenuItem(about)
				}
				head := application.NewMenu()
				if about != nil {
					head.Append(application.NewMenuFromItems(about))
				}
				head.AddSeparator()
				addCmd(head, "Check for Updates…", "ayaz.checkForUpdates", act)
				addAction(head, "Settings…", act, act.openSettings)
				addAction(head, "Marketplace…", act, act.showMarketplace)
				sub.Prepend(head)
			}
		}
	}

	// Custom items intentionally omit OS accelerators so keymap.json overrides and webview handlers (e.g. Settings/Welcome) always win.
	if sub := submenuByLabel(menu, "File"); sub != nil {
		head := application.NewMenu()
		addCmd(head, "New File…", "file.new", act)
		addAction(head, "New Window", act, act.newWindow)
		head.AddSeparator()
		addCmd(head, "Open File…", "file.open", act)
		addCmd(head, "Open Folder…", "folder.open", act)
		addCmd(head, "Switch Folder…", "folder.switch", act)
		addCmd(head, "Recent Files…", "find.recent", act)
		head.AddSeparator()
		addCmd(head, "Save", "file.save", act)
		addCmd(head, "Save All", "file.saveAll", act)
		head.AddSeparator()
		if goos != "darwin" {
			addAction(head, "Settings…", act, act.openSettings)
			addAction(head, "Marketplace…", act, act.showMarketplace)
			head.AddSeparator()
		}
		addCmd(head, "Close Tab", "tab.close", act)
		sub.Prepend(head)
	}

	if sub := submenuByLabel(menu, "Edit"); sub != nil {
		sub.AddSeparator()
		addCmd(sub, "Search in Files…", "find.grep", act)
		addCmd(sub, "Find Files…", "find.files", act)
		addCmd(sub, "Go to Symbol…", "lsp.symbols", act)
		sub.AddSeparator()
		addCmd(sub, "Format Document", "lsp.format", act)
	}

	if sub := submenuByLabel(menu, "View"); sub != nil {
		head := application.NewMenu()
		addCmd(head, "Command Palette…", "find.commands", act)
		addCmd(head, "Open Command Line", "view.cmdline", act)
		head.AddSeparator()
		addCmd(head, "Toggle Sidebar", "view.sidebar", act)
		addCmd(head, "Explorer", "tree.focus", act)
		addCmd(head, "Source Control", "git.status", act)
		head.AddSeparator()
		addCmd(head, "Toggle Terminal Panel", "term.panel", act)
		addCmd(head, "Toggle Floating Terminal", "term.float", act)
		addCmd(head, "New Terminal Tab", "term.tab", act)
		addCmd(head, "New Terminal in Split", "term.split", act)
		head.AddSeparator()

		editorSub := application.NewMenu()
		addCmd(editorSub, "Toggle Word Wrap", "view.wrap", act)
		addCmd(editorSub, "Toggle Line Numbers", "view.number", act)
		addCmd(editorSub, "Toggle Relative Line Numbers", "view.relativeNumber", act)
		addCmd(editorSub, "Toggle Spell Check", "view.spellcheck", act)
		addCmd(editorSub, "Toggle Diagnostic Text", "view.diagnosticText", act)
		addCmd(editorSub, "Toggle Vim Mode", "editor.toggleVim", act)
		addCmd(editorSub, "Toggle Glass Effect", "view.glass", act)
		head.Append(application.NewMenuFromItems(application.NewSubmenu("Editor", editorSub)))

		head.AddSeparator()
		addCmd(head, "Switch Theme…", "theme.switch", act)
		addCmd(head, "Toggle Zen Mode", "view.zen", act)
		addCmd(head, "Toggle Live Preview", "view.livePreview", act)
		head.AddSeparator()
		sub.Prepend(head)
	}

	if sub := submenuByLabel(menu, "Window"); sub != nil {
		head := application.NewMenu()
		addCmd(head, "Split Pane Right", "pane.splitRight", act)
		addCmd(head, "Split Pane Down", "pane.splitDown", act)
		addCmd(head, "Equalize Pane Sizes", "pane.equal", act)
		addCmd(head, "Close Pane", "pane.close", act)
		head.AddSeparator()
		addCmd(head, "Next Tab", "tab.next", act)
		addCmd(head, "Previous Tab", "tab.prev", act)
		addCmd(head, "Reopen Closed Tab", "tab.reopen", act)
		head.AddSeparator()
		sub.Prepend(head)
	}

	if sub := submenuByLabel(menu, "Help"); sub != nil {
		// Replace Wails' default "Learn More" (wails.io) with Ayaz's own help items.
		sub.Clear()
		addCmd(sub, "Documentation", "app.docs", act)
		addCmd(sub, "Find Docs Topic…", "app.docsTopics", act)
		addCmd(sub, "Keyboard Shortcuts…", "keymap.show", act)
		sub.AddSeparator()
		addCmd(sub, "What's New…", "ayaz.whatsNew", act)
		addCmd(sub, "Message History…", "app.messages", act)
		// On macOS Check for Updates… lives in the application menu.
		if goos != "darwin" {
			sub.AddSeparator()
			addCmd(sub, "Check for Updates…", "ayaz.checkForUpdates", act)
		}
	}
}

// CloseTabNotWindow moves the menu's "Close" from Cmd+W to Cmd+Shift+W so Cmd+W reaches the page and populates
// the cross-platform application menu bar.
func CloseTabNotWindow(a *application.App) {
	menu := application.DefaultApplicationMenu()
	buildAppMenu(menu, runtime.GOOS, defaultMenuActions())
	a.Menu.Set(menu)
}
