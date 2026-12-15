// Package greet builds greetings.
package greet

import "fmt"

// Hello returns a greeting for name, or for "world" if name is empty.
func Hello(name string) string {
	if name == "" {
		name = "world"
	}
	return fmt.Sprintf("Hello, %s!", name)
}
