// Tries what a plugin must not get: the test for the sandbox. Input: a file that exists on the host, or "memory".
// "flood" and "silent" probe the host's handling of the answer.
package main

import (
	"io"
	"net"
	"os"
)

func main() {
	in, _ := io.ReadAll(os.Stdin)
	if string(in) == "memory" {
		b := make([]byte, 256<<20)
		_, _ = os.Stderr.Write(b[:1])
		return
	}
	switch string(in) {
	case "flood":
		_, _ = os.Stdout.Write(make([]byte, 5<<20))
		return
	case "silent":
		return
	}
	if _, err := os.ReadFile(string(in)); err == nil {
		_, _ = os.Stderr.WriteString("read a file")
		return
	}
	// net.Dial is simulated inside the guest under wasip1; a real socket could only be one the host opened for it
	if _, err := net.FileListener(os.NewFile(3, "")); err == nil || len(os.Environ()) > 0 {
		_, _ = os.Stderr.WriteString("got network or environment")
		return
	}
	_, _ = os.Stderr.WriteString("nothing reachable")
}
