package app

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strings"

	"github.com/Mirac61/ayaz/internal/devcontainer"
)

// ContainerCLI is `ayaz container <folder>`: it asks on the terminal and returns the running session.
func ContainerCLI(folder string, rebuild bool) (*devcontainer.Session, error) {
	dir, err := filepath.Abs(folder)
	if err == nil {
		dir, err = filepath.EvalSymlinks(dir)
	}
	if err != nil {
		return nil, err
	}
	configs := devcontainer.Configs(dir)
	if len(configs) == 0 {
		return nil, errors.New("no devcontainer.json in " + dir)
	}
	// shortcut: the first configuration; the palette offers a choice
	config := configs[0]
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	plan, err := devcontainer.Inspect(ctx, dir, config)
	if err != nil {
		return nil, err
	}
	trust, err := containerTrust()
	if err != nil {
		return nil, err
	}
	if trust[dir+"|"+config] != plan.Hash {
		if st, err := os.Stdin.Stat(); err != nil || st.Mode()&os.ModeCharDevice == 0 {
			return nil, errors.New("not allowed yet: run this in a terminal to answer")
		}
		fmt.Printf("%s\n\n%s\nStart it? [y/N] ", config, strings.Join(plan.Lines, "\n  "))
		answer, _ := bufio.NewReader(os.Stdin).ReadString('\n')
		if strings.ToLower(strings.TrimSpace(answer)) != "y" {
			return nil, errors.New("not started")
		}
	}
	return openContainer(ctx, dir, config, plan.Hash, rebuild, os.Stderr)
}
