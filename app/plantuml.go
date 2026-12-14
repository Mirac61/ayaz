package app

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

const plantumlCommand = "plantuml -tsvg -pipe -charset UTF-8 -headless"

// Every render is a JVM, and a page with many blocks (or typing in one) asks for many at once.
var plantumlSlots = make(chan struct{}, 2)

// RenderPlantUML renders PlantUML source to SVG with the installed `plantuml` (nothing leaves the machine).
// A diagram with a syntax error still comes back as an SVG: PlantUML draws the error into it.
func (s *WorkspaceService) RenderPlantUML(source string) (string, error) {
	return renderPlantUML(source, 30*time.Second)
}

func renderPlantUML(source string, timeout time.Duration) (string, error) {
	shell := proc.Shell()
	if !proc.Available("", shell, plantumlCommand) {
		return "", errors.New("plantuml is not installed (macOS: brew install plantuml)")
	}
	if warmSource(source) {
		return renderWarm(shell, source, timeout)
	}
	return renderOnce(shell, source, timeout)
}

// warmSource reports whether source is exactly one diagram: its first line is @start..., its last is @end..., and no
// other line starts with either. Only then does the warm `-pipe` process answer once, at the @end line. Anything else
// (a half-typed diagram without @end, two @end lines) would wait for input that never comes or answer twice, so it
// gets a run of its own, which ends at EOF.
func warmSource(source string) bool {
	lines := strings.Split(strings.TrimSpace(source), "\n")
	for i, l := range lines {
		l = strings.TrimSpace(l)
		start, end := strings.HasPrefix(l, "@start"), strings.HasPrefix(l, "@end")
		if start != (i == 0) || end != (i == len(lines)-1) {
			return false
		}
	}
	return len(lines) > 1
}

func renderOnce(shell, source string, timeout time.Duration) (string, error) {
	plantumlSlots <- struct{}{}
	defer func() { <-plantumlSlots }()
	cmd := proc.Command(shell, plantumlCommand)
	// The reading view draws any opened file, so the source is untrusted. PlantUML's default lets !include and
	// %load_json read every local file; SANDBOX blocks files and the network, the bundled <stdlib> still works.
	cmd.Env = append(cmd.Environ(), "PLANTUML_SECURITY_PROFILE=SANDBOX")
	cmd.Stdin = strings.NewReader(source)
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	if err := cmd.Start(); err != nil {
		return "", err
	}
	timer := time.AfterFunc(timeout, func() { _ = proc.Kill(cmd) })
	err := cmd.Wait()
	if !timer.Stop() {
		return "", errors.New("plantuml took too long")
	}
	// plantuml exits non-zero for a drawing with errors but still writes the SVG.
	if !strings.Contains(out.String(), "<svg") {
		msg := strings.TrimSpace(errOut.String())
		if msg == "" && err != nil {
			msg = err.Error()
		}
		return "", errors.New("plantuml failed: " + msg)
	}
	return out.String(), nil
}

// plantumlIdle is how long the warm process waits for the next diagram before it ends: a JVM holds memory.
var plantumlIdle = 60 * time.Second

// plantumlWorker is a running `plantuml -pipe`. With -pipedelimitor it prints the delimiter after each diagram, so one
// JVM serves many. The delimiter is random per process: a diagram's text cannot fake the end of its own answer.
type plantumlWorker struct {
	cmd   *exec.Cmd
	in    io.WriteCloser
	out   *bufio.Reader
	delim string
	last  time.Time
	idle  *time.Timer
	once  sync.Once
	dead  atomic.Bool

	errMu sync.Mutex
	// the end of stderr, for the error message
	errTail []byte
}

var (
	// warmMu lets one diagram at a time through the warm process, and guards warm.
	warmMu sync.Mutex
	warm   *plantumlWorker
	// warmCur is warm for readers without warmMu, so quitting does not wait for a diagram that is being drawn.
	warmCur    atomic.Pointer[plantumlWorker]
	closing    atomic.Bool
	maxWarmSVG = 64 << 20 // an answer bigger than this ends the process: it is not a diagram
)

func renderWarm(shell, source string, timeout time.Duration) (string, error) {
	warmMu.Lock()
	defer warmMu.Unlock()
	if closing.Load() {
		return "", errors.New("plantuml: the app is closing")
	}
	// Quitting (or the idle timer) may have ended it without warmMu.
	if warm != nil && warm.dead.Load() {
		warm.stop()
		warm = nil
	}
	if warm == nil {
		w, err := startPlantumlWorker(shell)
		if err != nil {
			return "", err
		}
		warm = w
		warmCur.Store(w)
	}
	w := warm
	svg, err := w.render(source, timeout)
	// A broken pipe, or output left over that would answer the next diagram.
	if err != nil || w.out.Buffered() > 0 {
		w.stop()
		warm = nil
		warmCur.Store(nil)
		if errors.Is(err, errPlantumlTimeout) {
			return "", errors.New("plantuml took too long")
		}
	} else {
		w.last = time.Now()
		w.idle.Reset(plantumlIdle)
	}
	if err != nil {
		return "", err
	}
	if !strings.Contains(svg, "<svg") {
		msg := w.stderr()
		if msg == "" {
			msg = "no drawing"
		}
		return "", errors.New("plantuml failed: " + msg)
	}
	return svg, nil
}

var errPlantumlTimeout = errors.New("plantuml timed out")

func startPlantumlWorker(shell string) (*plantumlWorker, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return nil, err
	}
	delim := "AYAZ_" + hex.EncodeToString(b[:]) + "_END"
	cmd := proc.Command(shell, plantumlCommand+" -pipedelimitor "+delim)
	// The reading view draws any opened file, so the source is untrusted: SANDBOX blocks files and the network.
	cmd.Env = append(cmd.Environ(), "PLANTUML_SECURITY_PROFILE=SANDBOX")
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	errOut, err := cmd.StderrPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	w := &plantumlWorker{cmd: cmd, in: in, out: bufio.NewReader(out), delim: delim, last: time.Now()}
	go func() {
		buf := make([]byte, 4096)
		for {
			n, err := errOut.Read(buf)
			w.errMu.Lock()
			w.errTail = append(w.errTail, buf[:n]...)
			if len(w.errTail) > 4096 {
				w.errTail = w.errTail[len(w.errTail)-4096:]
			}
			w.errMu.Unlock()
			if err != nil {
				return
			}
		}
	}()
	w.idle = time.AfterFunc(plantumlIdle, func() {
		warmMu.Lock()
		defer warmMu.Unlock()
		if warm == w && time.Since(w.last) >= plantumlIdle {
			warm = nil
			warmCur.Store(nil)
			w.stop()
		}
	})
	return w, nil
}

// render sends source and reads up to the delimiter. Called with warmMu held.
func (w *plantumlWorker) render(source string, timeout time.Duration) (string, error) {
	// Only this diagram's own stderr belongs in its error message.
	w.errMu.Lock()
	w.errTail = nil
	w.errMu.Unlock()
	var timedOut atomic.Bool
	// dead first: a kill that lands just after a good answer must not leave the next diagram writing to a dead process
	timer := time.AfterFunc(timeout, func() { timedOut.Store(true); w.dead.Store(true); _ = proc.Kill(w.cmd) })
	defer timer.Stop()
	fail := func(err error) (string, error) {
		if !timer.Stop() && timedOut.Load() {
			return "", errPlantumlTimeout
		}
		if msg := w.stderr(); msg != "" {
			return "", errors.New("plantuml failed: " + msg)
		}
		return "", err
	}
	if !strings.HasSuffix(source, "\n") {
		source += "\n"
	}
	if _, err := io.WriteString(w.in, source); err != nil {
		return fail(err)
	}
	var buf []byte
	for {
		line, err := w.out.ReadBytes('\n')
		buf = append(buf, line...)
		// The delimiter may follow the drawing on its own line or on the same one; Windows may end it with \r\n.
		if t := bytes.TrimRight(buf, "\r\n"); len(t) < len(buf) && bytes.HasSuffix(t, []byte(w.delim)) {
			return string(t[:len(t)-len(w.delim)]), nil
		}
		if err != nil {
			return fail(err)
		}
		if len(buf) > maxWarmSVG {
			return fail(errors.New("plantuml answer too big"))
		}
	}
}

func (w *plantumlWorker) stderr() string {
	w.errMu.Lock()
	defer w.errMu.Unlock()
	return strings.TrimSpace(string(w.errTail))
}

// stop ends the process and its children. Safe to call more than once and from any goroutine.
func (w *plantumlWorker) stop() {
	w.once.Do(func() {
		w.dead.Store(true)
		w.idle.Stop()
		_ = w.in.Close()
		_ = proc.Kill(w.cmd)
		_ = w.cmd.Wait()
	})
}

// closePlantUML ends the warm process, when the app quits. It does not wait for a diagram being drawn: killing the
// process ends that render with an error.
func closePlantUML() {
	closing.Store(true)
	if w := warmCur.Load(); w != nil {
		w.stop()
	}
}
