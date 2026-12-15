package app

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"
)

func TestMatchAssetDarwin(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "SHA256SUMS"},
		{Name: "ayaz-linux-amd64.tar.gz"},
		{Name: "ayaz-windows-amd64.zip"},
		{Name: "ayaz-macos-arm64.zip"},
	}

	req := updater.CheckRequest{
		Platform: "darwin",
		Arch:     "arm64",
	}

	idx := MatchAsset(req, assets)
	if idx != 3 {
		t.Fatalf("MatchAsset for darwin arm64 = %d; want 3 (%s)", idx, assets[3].Name)
	}
}

func TestMatchAssetWindows(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "SHA256SUMS"},
		{Name: "ayaz-linux-amd64.tar.gz"},
		{Name: "ayaz-windows-amd64.zip"},
		{Name: "ayaz-macos-arm64.zip"},
	}

	req := updater.CheckRequest{
		Platform: "windows",
		Arch:     "amd64",
	}

	idx := MatchAsset(req, assets)
	if idx != 2 {
		t.Fatalf("MatchAsset for windows amd64 = %d; want 2 (%s)", idx, assets[2].Name)
	}
}

func TestMatchAssetLinux(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "SHA256SUMS"},
		{Name: "ayaz-linux-amd64.tar.gz"},
		{Name: "ayaz-windows-amd64.zip"},
		{Name: "ayaz-macos-arm64.zip"},
	}

	req := updater.CheckRequest{
		Platform: "linux",
		Arch:     "amd64",
	}

	idx := MatchAsset(req, assets)
	if idx != 1 {
		t.Fatalf("MatchAsset for linux amd64 = %d; want 1 (%s)", idx, assets[1].Name)
	}
}

func TestMatchAssetSkipsSidecars(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "ayaz-macos-arm64.zip.sig"},
		{Name: "ayaz-macos-arm64.sha256"},
		{Name: "notes.txt"},
	}

	req := updater.CheckRequest{
		Platform: "darwin",
		Arch:     "arm64",
	}

	idx := MatchAsset(req, assets)
	if idx != -1 {
		t.Fatalf("MatchAsset should return -1 for sidecars, got %d", idx)
	}
}

// Installers carry the platform and architecture in their name too, so they would be picked before the archive
// that the updater can actually unpack.
func TestMatchAssetTakesTheArchiveNotAnInstaller(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "SHA256SUMS"},
		{Name: "ayaz-macos-arm64.dmg"},
		{Name: "ayaz-windows-amd64-setup.exe"},
		{Name: "ayaz-linux-amd64.deb"},
		{Name: "ayaz-linux-amd64.rpm"},
		{Name: "ayaz-macos-arm64.zip"},
		{Name: "ayaz-windows-amd64.zip"},
		{Name: "ayaz-linux-amd64.tar.gz"},
	}

	cases := []struct {
		platform, arch string
		want           string
	}{
		{"darwin", "arm64", "ayaz-macos-arm64.zip"},
		{"windows", "amd64", "ayaz-windows-amd64.zip"},
		{"linux", "amd64", "ayaz-linux-amd64.tar.gz"},
	}
	for _, c := range cases {
		idx := MatchAsset(updater.CheckRequest{Platform: c.platform, Arch: c.arch}, assets)
		if idx < 0 || assets[idx].Name != c.want {
			t.Fatalf("MatchAsset for %s %s = %d; want %s", c.platform, c.arch, idx, c.want)
		}
	}

	// Only installers: nothing the updater can swap in place.
	installers := []github.ReleaseAsset{
		{Name: "ayaz-macos-arm64.dmg"},
		{Name: "ayaz-windows-amd64-setup.exe"},
		{Name: "ayaz-linux-amd64.deb"},
	}
	if idx := MatchAsset(updater.CheckRequest{Platform: "darwin", Arch: "arm64"}, installers); idx != -1 {
		t.Fatalf("MatchAsset should not pick an installer, got %d (%s)", idx, installers[idx].Name)
	}
}

func TestResolveGitHubToken(t *testing.T) {
	t.Setenv("AYAZ_GITHUB_TOKEN", "test-token-123")
	if tok := ResolveGitHubToken(); tok != "test-token-123" {
		t.Fatalf("ResolveGitHubToken = %q; want 'test-token-123'", tok)
	}
}

// Without a started app the service reports "no update" and refuses to install, instead of panicking.
func TestUpdateServiceWithoutApp(t *testing.T) {
	s := NewUpdateService()
	if s.CurrentVersion() != AppVersion {
		t.Errorf("CurrentVersion = %q, want %q", s.CurrentVersion(), AppVersion)
	}
	info, err := s.Check()
	if err != nil || info.Available || info.CurrentVersion != AppVersion || info.LatestVersion != AppVersion {
		t.Errorf("Check = %+v, %v; want no update", info, err)
	}
	if err := s.DownloadAndInstall(); err == nil {
		t.Error("DownloadAndInstall without an app should fail")
	}
	if err := s.Restart(); err == nil {
		t.Error("Restart without an app should fail")
	}
}
