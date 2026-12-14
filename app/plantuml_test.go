package app

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

func TestRenderPlantUML(t *testing.T) {
	if !proc.Available("", proc.Shell(), "plantuml") {
		t.Skip("plantuml is not installed")
	}
	closing.Store(false)
	t.Cleanup(closePlantUML)
	svg, err := renderPlantUML("@startuml\nAlice -> Bob: hi\n@enduml\n", 60*time.Second)
	if err != nil || !strings.Contains(svg, "<svg") || !strings.Contains(svg, "Alice") {
		t.Fatalf("got %v, %.80q", err, svg)
	}
	// A diagram can't pull a local file into the picture.
	secret := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(secret, []byte("DUMMYSECRET"), 0o600); err != nil {
		t.Fatal(err)
	}
	svg, _ = renderPlantUML("@startuml\nAlice -> Bob\nnote right\n!include "+filepath.ToSlash(secret)+"\nend note\n@enduml\n", 60*time.Second)
	if strings.Contains(svg, "DUMMYSECRET") {
		t.Fatal("!include read a local file")
	}
	// A syntax error still yields a drawing (with the error in it), not a Go error.
	if svg, err = renderPlantUML("@startuml\nnot valid ->\n@enduml\n", 60*time.Second); err != nil || !strings.Contains(svg, "<svg") {
		t.Fatalf("syntax error: %v", err)
	}
}

func needPlantUML(t *testing.T) {
	t.Helper()
	if !proc.Available("", proc.Shell(), "plantuml") {
		t.Skip("plantuml is not installed")
	}
	closing.Store(false)
	t.Cleanup(closePlantUML)
}

// One JVM serves the diagrams in turn, and also several at once.
func TestPlantUMLWarmProcessIsReused(t *testing.T) {
	needPlantUML(t)
	if _, err := renderPlantUML("@startuml\nAlice -> Bob\n@enduml\n", 60*time.Second); err != nil {
		t.Fatal(err)
	}
	warmMu.Lock()
	first := warm
	warmMu.Unlock()
	if first == nil {
		t.Fatal("no warm process after the first diagram")
	}
	var wg sync.WaitGroup
	for i := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			name := string(rune('A' + i))
			svg, err := renderPlantUML("@startuml\n"+name+"ayaz -> Zed\n@enduml", 60*time.Second)
			if err != nil || !strings.Contains(svg, name+"ayaz") || strings.Count(svg, "<svg") != 1 {
				t.Errorf("%s: %v, %.80q", name, err, svg)
			}
		}()
	}
	wg.Wait()
	warmMu.Lock()
	same := warm == first
	warmMu.Unlock()
	if !same {
		t.Error("the process was replaced between diagrams")
	}
}

// A source with several diagrams, or none, takes its own run, so its answer cannot spill into the next request.
func TestPlantUMLSeveralDiagramsDoNotLeakIntoTheNextAnswer(t *testing.T) {
	needPlantUML(t)
	svg, err := renderPlantUML("@startuml\nOne -> Two\n@enduml\n@startuml\nThree -> Four\n@enduml\n", 60*time.Second)
	if err != nil || strings.Count(svg, "<svg") != 2 {
		t.Fatalf("two diagrams: %v, %d svgs", err, strings.Count(svg, "<svg"))
	}
	svg, err = renderPlantUML("@startuml\nFive -> Six\n@enduml\n", 60*time.Second)
	if err != nil || strings.Count(svg, "<svg") != 1 || strings.Contains(svg, "Three") || !strings.Contains(svg, "Five") {
		t.Fatalf("next diagram: %v, %.100q", err, svg)
	}
}

// The end of an answer is a random word per process: a diagram printing words that look like one cannot cut itself short.
func TestPlantUMLDiagramTextCannotEndItsAnswer(t *testing.T) {
	needPlantUML(t)
	svg, err := renderPlantUML("@startuml\nnote as N\nAYAZ_00000000000000000000000000000000_END\nend note\n@enduml\n", 60*time.Second)
	if err != nil || !strings.Contains(svg, "</svg>") {
		t.Fatalf("%v, %.80q", err, svg)
	}
	svg, err = renderPlantUML("@startuml\nNext -> One\n@enduml\n", 60*time.Second)
	if err != nil || !strings.Contains(svg, "Next") {
		t.Fatalf("after: %v, %.80q", err, svg)
	}
}

func TestPlantUMLTimeoutStartsAFreshProcess(t *testing.T) {
	needPlantUML(t)
	if _, err := renderPlantUML("@startuml\nA -> B\n@enduml\n", time.Nanosecond); err == nil || !strings.Contains(err.Error(), "too long") {
		t.Fatalf("err = %v, want a timeout", err)
	}
	warmMu.Lock()
	left := warm
	warmMu.Unlock()
	if left != nil {
		t.Error("a timed-out process must be dropped")
	}
	if svg, err := renderPlantUML("@startuml\nAfter -> Timeout\n@enduml\n", 60*time.Second); err != nil || !strings.Contains(svg, "After") {
		t.Fatalf("after the timeout: %v", err)
	}
}

func TestPlantUMLIdleProcessEnds(t *testing.T) {
	needPlantUML(t)
	old := plantumlIdle
	plantumlIdle = 300 * time.Millisecond
	t.Cleanup(func() { plantumlIdle = old })
	if _, err := renderPlantUML("@startuml\nA -> B\n@enduml\n", 60*time.Second); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		warmMu.Lock()
		gone := warm == nil
		warmMu.Unlock()
		if gone {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("the idle process was not ended")
}
