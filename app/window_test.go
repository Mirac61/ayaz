package app

import "testing"

func TestUseFramelessWindow(t *testing.T) {
	if useFramelessWindow("darwin") {
		t.Error("macOS must keep MacTitleBarHidden instead of Frameless")
	}
	for _, goos := range []string{"windows", "linux"} {
		if !useFramelessWindow(goos) {
			t.Errorf("%s should use frameless window with custom controls", goos)
		}
	}
}
