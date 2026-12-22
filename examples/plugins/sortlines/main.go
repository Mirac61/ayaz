// Sorts the lines; what goes to stdout replaces the text.
package main

import (
	"io"
	"os"
	"slices"
	"strings"
)

func main() {
	in, err := io.ReadAll(os.Stdin)
	if err != nil {
		panic(err)
	}
	text, newline := strings.CutSuffix(string(in), "\n")
	lines := strings.Split(text, "\n")
	slices.Sort(lines)
	out := strings.Join(lines, "\n")
	if newline {
		out += "\n"
	}
	_, _ = os.Stdout.WriteString(out)
}
