// Counts the words; writing to stderr only shows a message and leaves the text alone.
package main

import (
	"fmt"
	"io"
	"os"
	"strings"
)

func main() {
	text, err := io.ReadAll(os.Stdin)
	if err != nil {
		panic(err)
	}
	fmt.Fprintf(os.Stderr, "%d words", len(strings.Fields(string(text))))
}
