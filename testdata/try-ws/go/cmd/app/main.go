package main

import (
	"fmt"

	"tryws/internal/greet"
	"tryws/internal/store"
)

func main() {
	s := store.New()
	for _, n := range []string{"Ada", "Linus", "Grace"} {
		s.Add(n)
	}
	for _, n := range s.Names() {
		fmt.Println(greet.Hello(n))
	}
}
