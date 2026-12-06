package proc

import (
	"log"
	"os/exec"
	"time"
)

// End asks the command's process group to end and returns once it is reaped. A program that ignores SIGTERM gets
// SIGKILL after grace; the second wait is bounded too, so a stuck child cannot hang the app on quit.
func End(cmd *exec.Cmd, grace time.Duration) {
	Terminate(cmd)
	done := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(done)
	}()
	select {
	case <-done:
		return
	case <-time.After(grace):
	}
	if err := Kill(cmd); err != nil {
		log.Println("proc: kill:", err)
	}
	select {
	case <-done:
	case <-time.After(grace):
		log.Println("proc: still running after kill, not waiting any longer")
	}
}
