package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Mirac61/ayaz/internal/workspace"
)

func uploadHandler(t *testing.T) (http.Handler, *workspace.Workspace, string) {
	t.Helper()
	config := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", config)
	reg := workspace.NewRegistry()
	w, err := reg.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	next := http.HandlerFunc(func(rw http.ResponseWriter, _ *http.Request) { rw.WriteHeader(http.StatusTeapot) })
	// through Guard, like main.go: the checks of /upload/ live there
	return Guard(UploadMiddleware(reg)(next)), w, config
}

func post(h http.Handler, path string, body []byte, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
	r.Header.Set("X-Ayaz-Upload", "1")
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestUploadWritesANewWorkspaceFile(t *testing.T) {
	h, w, _ := uploadHandler(t)
	png := []byte{0x89, 'P', 'N', 'G', 0, 1, 2}
	if got := post(h, "/upload/fs/"+w.ID+"/notes/assets/p.png", png, nil).Code; got != http.StatusCreated {
		t.Fatalf("upload = %d, want 201", got)
	}
	if b, err := os.ReadFile(filepath.Join(w.Root, "notes/assets/p.png")); err != nil || !bytes.Equal(b, png) {
		t.Errorf("file = %v, %v", b, err)
	}
	if got := post(h, "/upload/fs/"+w.ID+"/notes/assets/p.png", []byte("x"), nil).Code; got != http.StatusConflict {
		t.Errorf("existing path = %d, want 409", got)
	}
}

func TestUploadRefusesBadTargets(t *testing.T) {
	h, w, _ := uploadHandler(t)
	for _, c := range []struct {
		path string
		want int
	}{
		{"/upload/fs/nope/a.png", 404},
		{"/upload/fs/" + w.ID + "/", 404},
		{"/upload/fs/" + w.ID + "/../out.png", 400},
		{"/upload/fs/" + w.ID + "/a/../../out.png", 400},
	} {
		if got := post(h, c.path, []byte("x"), nil).Code; got != c.want {
			t.Errorf("%s = %d, want %d", c.path, got, c.want)
		}
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(w.Root), "out.png")); err == nil {
		t.Error("a path with .. wrote outside the workspace")
	}
}

func TestUploadChecksTheSender(t *testing.T) {
	h, w, _ := uploadHandler(t)
	for name, hdr := range map[string]map[string]string{
		"sandboxed preview": {"Origin": "null"},
		"browser tab":       {"Origin": "http://127.0.0.1:5173"},
		"wrong header":      {"X-Ayaz-Upload": "0"},
	} {
		if got := post(h, "/upload/fs/"+w.ID+"/a.png", []byte("x"), hdr).Code; got != http.StatusForbidden {
			t.Errorf("%s = %d, want 403", name, got)
		}
	}
	r := httptest.NewRequest(http.MethodPost, "/upload/fs/"+w.ID+"/a.png", strings.NewReader("x"))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Errorf("without the header = %d, want 403", rec.Code)
	}
	if _, err := os.Stat(filepath.Join(w.Root, "a.png")); err == nil {
		t.Error("a refused upload wrote a file")
	}
}

func TestUploadRefusesGetAndOversizedBodies(t *testing.T) {
	h, w, _ := uploadHandler(t)
	r := httptest.NewRequest(http.MethodGet, "/upload/fs/"+w.ID+"/a.png", nil)
	r.Header.Set("X-Ayaz-Upload", "1")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET = %d, want 405", rec.Code)
	}
	if got := post(h, "/upload/fs/"+w.ID+"/big.bin", make([]byte, maxUploadFile+1), nil).Code; got != http.StatusRequestEntityTooLarge {
		t.Errorf("65 MB = %d, want 413", got)
	}
	if _, err := os.Stat(filepath.Join(w.Root, "big.bin")); err == nil {
		t.Error("an oversized upload left a file")
	}
}

func TestUploadAttachmentKeepsTheNameCleanAndTheLimit(t *testing.T) {
	h, _, config := uploadHandler(t)
	rec := post(h, "/upload/attachment?name="+"..%2F..%2FPDF%3A+%C3%9Cbung+1.pdf", []byte("%PDF-1.4"), nil)
	if rec.Code != 200 {
		t.Fatalf("attachment = %d %s", rec.Code, rec.Body)
	}
	var out struct{ Path string }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(out.Path) != filepath.Join(config, "attachments") || !strings.HasSuffix(out.Path, "PDF Übung 1.pdf") {
		t.Errorf("path = %q", out.Path)
	}
	if b, _ := os.ReadFile(out.Path); string(b) != "%PDF-1.4" {
		t.Errorf("content = %q", b)
	}
	if got := post(h, "/upload/attachment?name=x.bin", make([]byte, maxAttachment+1), nil).Code; got != http.StatusRequestEntityTooLarge {
		t.Errorf("21 MB = %d, want 413", got)
	}
	left, _ := os.ReadDir(filepath.Join(config, "attachments"))
	if len(left) != 1 {
		t.Errorf("%d files left, want only the first", len(left))
	}
}

func TestAttachmentBindingKeepsTheLimit(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	big := strings.Repeat("A", (maxAttachment/3+2)*4)
	if _, err := (ConfigService{}).Attachment("x.bin", big); err == nil {
		t.Fatal("Attachment accepted more than 20 MB")
	}
}

func TestCleanAttachmentsRemovesOnlyOldFiles(t *testing.T) {
	config := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", config)
	dir := filepath.Join(config, "attachments")
	os.MkdirAll(dir, 0o700)
	now := time.Now()
	for name, age := range map[string]time.Duration{"old.pdf": 8 * 24 * time.Hour, "fresh.pdf": 24 * time.Hour} {
		p := filepath.Join(dir, name)
		os.WriteFile(p, []byte("x"), 0o600)
		os.Chtimes(p, now.Add(-age), now.Add(-age))
	}
	cleanAttachmentsBefore(now)
	if _, err := os.Stat(filepath.Join(dir, "old.pdf")); err == nil {
		t.Error("the 8-day-old attachment stayed")
	}
	if _, err := os.Stat(filepath.Join(dir, "fresh.pdf")); err != nil {
		t.Error("the 1-day-old attachment was removed")
	}
}
