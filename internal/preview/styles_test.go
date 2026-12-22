// Package preview holds the script that serves one component through the project's own Vite.
package preview

import (
	"os/exec"
	"testing"
)

// The style walk of the preview script runs on node; this keeps its unit tests part of go test.
func TestStylesScript(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not found")
	}
	out, err := exec.Command("node", "--test", "styles.test.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("node --test: %v\n%s", err, out)
	}
}
