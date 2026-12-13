package proc

import (
	"log"
	"os/exec"
	"time"
)

// End asks the command's process group to end and returns once it is reaped. A program that ignores SIGTERM gets
// SIGKILL after grace, also when its parent has already exited. The second wait is bounded too, so a stuck child
// cannot hang the app on quit.
func End(cmd *exec.Cmd, grace time.Duration) {
	Terminate(cmd)
	done := make(chan struct{})
	go func() {
		_ = Reap(cmd, grace)
		close(done)
	}()
	await(cmd, done, grace)
}

// Reap waits for cmd and ends what is left of its group right away. Later the group ID may belong to another program.
func Reap(cmd *exec.Cmd, grace time.Duration) error {
	err := cmd.Wait()
	// shortcut: between Wait and this signal an empty group's ID is free and could be reused. Closing that needs a
	// wait that does not reap (waitid WNOWAIT, kqueue NOTE_EXIT) and a reaped flag that every signal checks.
	endSurvivors(cmd, grace)
	return err
}

// EndWaited is End for a command whose Reap another goroutine owns; done closes once that Reap returned.
func EndWaited(cmd *exec.Cmd, done <-chan struct{}, grace time.Duration) {
	select {
	case <-done:
		// nothing is signalled: the PID and the group ID may belong to another program by now
		return
	default:
	}
	Terminate(cmd)
	await(cmd, done, grace)
}

// await gives the terminated command grace to exit, then kills it.
func await(cmd *exec.Cmd, done <-chan struct{}, grace time.Duration) {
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
