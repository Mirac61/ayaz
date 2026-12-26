package app

import "testing"

func TestUseFramelessWindow(t *testing.T) {
	if useFramelessWindow("darwin", false) || useFramelessWindow("darwin", true) {
		t.Error("macOS must keep MacTitleBarHidden instead of Frameless")
	}
	for _, goos := range []string{"windows", "linux"} {
		if !useFramelessWindow(goos, false) {
			t.Errorf("%s local window should use frameless window with custom controls", goos)
		}
		if useFramelessWindow(goos, true) {
			t.Errorf("%s remote window must keep native frame", goos)
		}
	}
}
