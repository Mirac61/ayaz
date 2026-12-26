package app

import (
	"testing"
)

// Every Settings tab gets the one workspace on the config folder.
func TestConfigWorkspace(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	s := NewWorkspaceService(nil)
	a, err := s.Config()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close(a.ID)
	b, err := s.Config()
	if err != nil || b.ID != a.ID {
		t.Fatalf("Config() = %v, %v, want the workspace %s again", b, err, a.ID)
	}
	s.Close(a.ID)
	c, err := s.Config()
	if err != nil || c.ID == a.ID {
		t.Fatalf("Config() after Close = %v, %v, want a new workspace", c, err)
	}
	// Switching config dir replaces and closes the previous config workspace.
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	d, err := s.Config()
	if err != nil || d.ID == c.ID || d.Root == c.Root {
		t.Fatalf("Config() after dir switch = %v, %v, want a new workspace on the new dir", d, err)
	}
	defer s.Close(d.ID)
	if _, err := s.List(c.ID, ""); err == nil {
		t.Fatal("expected previous config workspace to be closed after dir switch")
	}
}
