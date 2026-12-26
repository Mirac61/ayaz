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
	defer s.Close(c.ID)
}
