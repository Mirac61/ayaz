package app

import "testing"

// Switching folders rebinds the window to another workspace; the close button must then ask about that one,
// or the frontend (which only answers for the workspace it shows) drops the request and the window never closes.
func TestCloseRequestNamesTheCurrentWorkspace(t *testing.T) {
	s := NewWorkspaceService(nil)
	s.windows[7] = "first"
	if ws, ask := s.closeRequest(7); ws != "first" || !ask {
		t.Fatalf("closeRequest = %q, %v; want first, true", ws, ask)
	}

	s.windows[7] = "second" // what bindWindow does on a folder switch in an already hooked window
	if ws, ask := s.closeRequest(7); ws != "second" || !ask {
		t.Fatalf("after the switch closeRequest = %q, %v; want second, true", ws, ask)
	}
}

func TestCloseRequestLetsAConfirmedCloseThrough(t *testing.T) {
	s := NewWorkspaceService(nil)
	s.windows[7] = "ws"
	s.closing[7] = true
	if _, ask := s.closeRequest(7); ask {
		t.Fatal("a window CloseWindow already confirmed must not be asked again")
	}
}

// On Linux ShouldQuit runs while the closing window is still listed; the window must already count as closed then,
// or the app never quits after its last window.
func TestWindowClosedKeepsTheWindowMarkedClosing(t *testing.T) {
	s := NewWorkspaceService(nil)
	s.windows[7] = "ws"
	s.closing[7] = true
	s.windowClosed(7)
	if !s.closing[7] {
		t.Fatal("closing flag was cleared; ShouldQuit would count the dying window as open")
	}
	if _, ok := s.windows[7]; ok {
		t.Fatal("the window's workspace binding survived the close")
	}
}
