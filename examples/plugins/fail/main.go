// Writes half an answer and fails: the test that the host then leaves the text alone.
package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Print("half an answer")
	fmt.Fprint(os.Stderr, "no luck")
	os.Exit(1)
}
