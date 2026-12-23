package app

import (
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type namedWindow struct {
	application.Window
	id   uint
	name string
}

func (w namedWindow) ID() uint     { return w.id }
func (w namedWindow) Name() string { return w.name }

func TestEditorWindowSkipsSettingsAndTakesTheNewest(t *testing.T) {
	settings := namedWindow{id: 9, name: "settings"}
	if w := editorWindow([]application.Window{settings}); w != nil {
		t.Fatalf("Settings alone: %v", w.Name())
	}
	got := editorWindow([]application.Window{namedWindow{id: 2, name: "b"}, settings, namedWindow{id: 1, name: "a"}})
	if got == nil || got.ID() != 2 {
		t.Fatalf("got %v", got)
	}
}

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
