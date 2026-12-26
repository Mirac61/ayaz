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
}

func defaultMenuActions() menuActions {
	return menuActions{
		run:             dispatchCommand,
		openSettings:    func() { ConfigService{}.OpenSettings() },
		showMarketplace: func() { ConfigService{}.ShowMarketplace() },
		newWindow:       func() { NewWindow(application.Get(), "", "/?new") },
	}
}

// dispatchCommand sends a command ID to the active editor window (never the Settings window).
func dispatchCommand(cmdID string) {
	a := application.Get()
	if a == nil {
		return
	}
	w := a.Window.Current()
	if w == nil || w.Name() == "settings" {
		w = editorWindow(a.Window.GetAll())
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

// addCmd adds a menu item, optionally with an OS accelerator.
func addCmd(m *application.Menu, label, cmdID, accel string, run func(string)) *application.MenuItem {
	item := m.Add(label).OnClick(func(*application.Context) {
		if run != nil {
			run(cmdID)
		}
	})
	if accel != "" {
		item.SetAccelerator(accel)
	}
	return item
}

func addAction(m *application.Menu, label, accel string, fn func()) *application.MenuItem {
	item := m.Add(label).OnClick(func(*application.Context) {
		if fn != nil {
			fn()
		}
	})
	if accel != "" {
		item.SetAccelerator(accel)
	}
	return item
}

// shortcut returns macAccel on macOS and otherAccel on Windows/Linux.
func shortcut(goos, macAccel, otherAccel string) string {
	if goos == "darwin" {
		return macAccel
	}
	return otherAccel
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
				addCmd(head, "Check for Updates…", "ayaz.checkForUpdates", "", act.run)
				addAction(head, "Settings…", "Cmd+,", act.openSettings)
				addAction(head, "Marketplace…", "Cmd+Shift+x", act.showMarketplace)
				sub.Prepend(head)
			}
		}
	}

	// Only assign Ctrl chords on Windows/Linux where they don't collide with Vim or shells (see keysFor in keymap.ts).
	if sub := submenuByLabel(menu, "File"); sub != nil {
		head := application.NewMenu()
		addCmd(head, "New File…", "file.new", "", act.run)
		addAction(head, "New Window", shortcut(goos, "Cmd+Shift+n", "Ctrl+Shift+n"), act.newWindow)
		head.AddSeparator()
		addCmd(head, "Open File…", "file.open", "", act.run)
		addCmd(head, "Open Folder…", "folder.open", shortcut(goos, "Cmd+o", "Ctrl+Shift+o"), act.run)
		addCmd(head, "Switch Folder…", "folder.switch", "", act.run)
		addCmd(head, "Recent Files…", "find.recent", "", act.run)
		head.AddSeparator()
		addCmd(head, "Save", "file.save", shortcut(goos, "Cmd+s", ""), act.run)
		addCmd(head, "Save All", "file.saveAll", shortcut(goos, "Cmd+Alt+s", ""), act.run)
		head.AddSeparator()
		if goos != "darwin" {
			addAction(head, "Settings…", "Ctrl+,", act.openSettings)
			addAction(head, "Marketplace…", "Ctrl+Shift+x", act.showMarketplace)
			head.AddSeparator()
		}
		// No accelerator on Close Tab: Cmd/Ctrl+W reaches the page (and closes Settings or Vim/shell words properly).
		addCmd(head, "Close Tab", "tab.close", "", act.run)
		sub.Prepend(head)
	}

	if sub := submenuByLabel(menu, "Edit"); sub != nil {
		sub.AddSeparator()
		addCmd(sub, "Search in Files…", "find.grep", shortcut(goos, "Cmd+Shift+f", "Ctrl+Shift+f"), act.run)
		addCmd(sub, "Find Files…", "find.files", shortcut(goos, "Cmd+p", ""), act.run)
		addCmd(sub, "Go to Symbol…", "lsp.symbols", "", act.run)
		sub.AddSeparator()
		addCmd(sub, "Format Document", "lsp.format", "", act.run)
	}

	if sub := submenuByLabel(menu, "View"); sub != nil {
		head := application.NewMenu()
		addCmd(head, "Command Palette…", "find.commands", shortcut(goos, "Cmd+Shift+p", "Ctrl+Shift+p"), act.run)
		addCmd(head, "Open Command Line", "view.cmdline", "", act.run)
		head.AddSeparator()
		addCmd(head, "Toggle Sidebar", "view.sidebar", shortcut(goos, "Cmd+b", ""), act.run)
		addCmd(head, "Explorer", "tree.focus", "", act.run)
		addCmd(head, "Source Control", "git.status", "", act.run)
		head.AddSeparator()
		addCmd(head, "Toggle Terminal Panel", "term.panel", shortcut(goos, "Cmd+j", ""), act.run)
		addCmd(head, "Toggle Floating Terminal", "term.float", "", act.run)
		addCmd(head, "New Terminal Tab", "term.tab", "", act.run)
		addCmd(head, "New Terminal in Split", "term.split", "", act.run)
		head.AddSeparator()

		editorSub := application.NewMenu()
		addCmd(editorSub, "Toggle Word Wrap", "view.wrap", "", act.run)
		addCmd(editorSub, "Toggle Line Numbers", "view.number", "", act.run)
		addCmd(editorSub, "Toggle Relative Line Numbers", "view.relativeNumber", "", act.run)
		addCmd(editorSub, "Toggle Spell Check", "view.spellcheck", "", act.run)
		addCmd(editorSub, "Toggle Diagnostic Text", "view.diagnosticText", "", act.run)
		addCmd(editorSub, "Toggle Vim Mode", "editor.toggleVim", "", act.run)
		addCmd(editorSub, "Toggle Glass Effect", "view.glass", "", act.run)
		head.Append(application.NewMenuFromItems(application.NewSubmenu("Editor", editorSub)))

		head.AddSeparator()
		addCmd(head, "Switch Theme…", "theme.switch", "", act.run)
		addCmd(head, "Toggle Zen Mode", "view.zen", "", act.run)
		addCmd(head, "Toggle Live Preview", "view.livePreview", "", act.run)
		head.AddSeparator()
		sub.Prepend(head)
	}

	if sub := submenuByLabel(menu, "Window"); sub != nil {
		head := application.NewMenu()
		addCmd(head, "Split Pane Right", "pane.splitRight", "", act.run)
		addCmd(head, "Split Pane Down", "pane.splitDown", "", act.run)
		addCmd(head, "Equalize Pane Sizes", "pane.equal", "", act.run)
		addCmd(head, "Close Pane", "pane.close", "", act.run)
		head.AddSeparator()
		addCmd(head, "Next Tab", "tab.next", "", act.run)
		addCmd(head, "Previous Tab", "tab.prev", "", act.run)
		addCmd(head, "Reopen Closed Tab", "tab.reopen", shortcut(goos, "Cmd+Shift+t", "Ctrl+Shift+t"), act.run)
		head.AddSeparator()
		sub.Prepend(head)
	}

	if sub := submenuByLabel(menu, "Help"); sub != nil {
		// Replace Wails' default "Learn More" (wails.io) with Ayaz's own help items.
		sub.Clear()
		addCmd(sub, "Documentation", "app.docs", "F1", act.run)
		addCmd(sub, "Find Docs Topic…", "app.docsTopics", "", act.run)
		addCmd(sub, "Keyboard Shortcuts…", "keymap.show", "", act.run)
		sub.AddSeparator()
		addCmd(sub, "What's New…", "ayaz.whatsNew", "", act.run)
		addCmd(sub, "Message History…", "app.messages", "", act.run)
		sub.AddSeparator()
		addCmd(sub, "Check for Updates…", "ayaz.checkForUpdates", "", act.run)
	}
}

// CloseTabNotWindow moves the menu's "Close" from Cmd+W to Cmd+Shift+W so Cmd+W reaches the page and populates
// the cross-platform application menu bar.
func CloseTabNotWindow(a *application.App) {
	menu := application.DefaultApplicationMenu()
	buildAppMenu(menu, runtime.GOOS, defaultMenuActions())
	a.Menu.Set(menu)
}
