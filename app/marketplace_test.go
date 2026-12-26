package app

import (
	"strings"
	"testing"
)

func TestRemovingAPackTellsEveryWindow(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	var told []string
	old := packsChanged
	packsChanged = func(kind string) { told = append(told, kind) }
	t.Cleanup(func() { packsChanged = old })
	if err := (ConfigService{}).RemoveThemePack("nord"); err != nil {
		t.Fatal(err)
	}
	if err := (ConfigService{}).RemoveIconPack("nord"); err != nil {
		t.Fatal(err)
	}
	if strings.Join(told, ",") != "themes,icons" {
		t.Fatalf("told %v", told)
	}
}
