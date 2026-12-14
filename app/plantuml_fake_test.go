package app

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

// A stand-in for `plantuml -pipe -pipedelimitor X`: collects lines until one starts with @end, answers one line of
// "svg", then the delimiter. A diagram with HANG in it never answers; without a delimiter (a run of its own) it
// answers at the end of its input, like the real program.
const fakePlantUML = `#!/bin/sh
delim=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-pipedelimitor" ]; then delim="$2"; fi
  shift
done
nl='\n'
if [ -n "$FAKE_CRLF" ]; then nl='\r\n'; fi
buf=""
while IFS= read -r line; do
  buf="$buf$line;"
  case "$line" in
    *HANG*) sleep 30 ;;
    @end*)
      if [ -n "$delim" ]; then printf "<svg>%s</svg>%s$nl" "$buf" "$delim"; buf=""; fi ;;
  esac
done
if [ -z "$delim" ] && [ -n "$buf" ]; then printf "<svg>%s</svg>\n" "$buf"; fi
`

func needFakePlantUML(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the stand-in is a shell script")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "plantuml"), []byte(fakePlantUML), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("SHELL", "/bin/sh")
	closing.Store(false)
	t.Cleanup(closePlantUML)
}

func TestWarmSourceIsExactlyOneDiagram(t *testing.T) {
	for src, want := range map[string]bool{
		"@startuml\nA -> B\n@enduml\n":                   true,
		"  @startuml\nA -> B\n  @enduml  \n\n":           true,
		"@startuml\nA -> B":                              false,
		"@startuml\nA -> B\n@enduml\n@enduml\n":          false,
		"@startuml\n@startuml\nA\n@enduml\n":             false,
		"@startuml\nA\n@enduml\n@startuml\nB\n@enduml\n": false,
		"A -> B\n@enduml\n":                              false,
		"@startuml\n":                                    false,
		"":                                               false,
	} {
		if got := warmSource(src); got != want {
			t.Errorf("warmSource(%q) = %v, want %v", src, got, want)
		}
	}
}

func TestPlantUMLHalfTypedDiagramDoesNotHoldTheWarmProcess(t *testing.T) {
	needFakePlantUML(t)
	start := time.Now()
	if _, err := renderPlantUML("@startuml\nA -> B", 20*time.Second); err != nil && !strings.Contains(err.Error(), "failed") && !strings.Contains(err.Error(), "no drawing") {
		t.Logf("half-typed: %v", err)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("a diagram without @enduml took %v: it waited for input", d)
	}
	warmMu.Lock()
	w := warm
	warmMu.Unlock()
	if w != nil {
		t.Error("a half-typed diagram must not start the warm process")
	}
}

func TestPlantUMLDoubleEndDoesNotShiftTheNextAnswer(t *testing.T) {
	needFakePlantUML(t)
	_, _ = renderPlantUML("@startuml\nFIRST\n@enduml\n@enduml\n", 20*time.Second)
	svg, err := renderPlantUML("@startuml\nSECOND\n@enduml\n", 20*time.Second)
	if err != nil || !strings.Contains(svg, "SECOND") || strings.Contains(svg, "FIRST") {
		t.Fatalf("got %v, %q", err, svg)
	}
}

func TestPlantUMLWarmProcessReusedAndCRLFDelimiter(t *testing.T) {
	for _, crlf := range []string{"", "1"} {
		t.Run("crlf="+crlf, func(t *testing.T) {
			t.Setenv("FAKE_CRLF", crlf)
			needFakePlantUML(t)
			var first *plantumlWorker
			for _, name := range []string{"ONE", "TWO", "THREE"} {
				svg, err := renderPlantUML("@startuml\n"+name+"\n@enduml\n", 20*time.Second)
				if err != nil || !strings.Contains(svg, name) {
					t.Fatalf("%s: %v, %q", name, err, svg)
				}
				warmMu.Lock()
				w := warm
				warmMu.Unlock()
				if first == nil {
					first = w
				} else if w != first {
					t.Fatal("the warm process was replaced between diagrams")
				}
			}
		})
	}
}

func TestPlantUMLQuittingDoesNotWaitForADiagramBeingDrawn(t *testing.T) {
	needFakePlantUML(t)
	var wg sync.WaitGroup
	wg.Add(1)
	var rerr error
	go func() {
		defer wg.Done()
		_, rerr = renderPlantUML("@startuml\nHANG\n@enduml\n", 25*time.Second)
	}()
	deadline := time.Now().Add(10 * time.Second)
	for warmCur.Load() == nil && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(300 * time.Millisecond)
	start := time.Now()
	closePlantUML()
	if d := time.Since(start); d > 3*time.Second {
		t.Fatalf("quitting took %v", d)
	}
	wg.Wait()
	if rerr == nil {
		t.Error("the killed diagram must end with an error")
	}
	if _, err := renderPlantUML("@startuml\nA\n@enduml\n", time.Second); err == nil || !strings.Contains(err.Error(), "closing") {
		t.Errorf("after quitting no new process may start, got %v", err)
	}
}
