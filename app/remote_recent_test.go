package app

import (
	"testing"
)

func TestRemoteFoldersPersistence(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	s := NewWorkspaceService(nil)

	if err := RememberRemoteFolder("vm1", "/home/user/proj-a"); err != nil {
		t.Fatal(err)
	}
	if err := RememberRemoteFolder("vm2", "/srv/proj-b"); err != nil {
		t.Fatal(err)
	}
	// Re-remember vm1 moves it to front without duplicating.
	if err := RememberRemoteFolder("vm1", "/home/user/proj-a"); err != nil {
		t.Fatal(err)
	}
	list := s.RecentRemoteFolders()
	if len(list) != 2 {
		t.Fatalf("len = %d, want 2", len(list))
	}
	if list[0].Host != "vm1" || list[0].Name != "proj-a" || list[1].Host != "vm2" {
		t.Fatalf("unexpected list order: %+v", list)
	}
	if err := s.ForgetRemoteFolder("vm1", "/home/user/proj-a"); err != nil {
		t.Fatal(err)
	}
	list = s.RecentRemoteFolders()
	if len(list) != 1 || list[0].Host != "vm2" {
		t.Fatalf("unexpected list after forget: %+v", list)
	}
	if err := RememberRemoteFolder("-bad", "/srv/x"); err == nil {
		t.Fatal("expected error for invalid host starting with '-'")
	}
	if err := s.OpenRemoteFolder("user@a:bad", "/srv/x"); err == nil {
		t.Fatal("expected error for invalid host containing ':'")
	}
}
