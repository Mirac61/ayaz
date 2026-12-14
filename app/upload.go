package app

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"strings"

	"github.com/Mirac61/ayaz/internal/workspace"
)

const (
	uploadHeader     = "X-Ayaz-Upload"
	uploadFS         = "/upload/fs/"
	uploadAttachment = "/upload/attachment"
	maxUploadFile    = 64 << 20
)

// UploadMiddleware takes binary bodies (a pasted image, a dropped file) as plain POSTs, so they do not travel as one
// base64 string through the binding. Guard has already checked the sender of every /upload/ request.
//
//	POST /upload/fs/<workspace>/<path>   a new file in the workspace, at most 64 MB; 409 if the path exists
//	POST /upload/attachment?name=<name>  a file under <config>/attachments, at most 20 MB; answers {"path": "…"}
func UploadMiddleware(reg *workspace.Registry) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case strings.HasPrefix(r.URL.Path, uploadFS):
				if r.Method != http.MethodPost {
					http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
					return
				}
				id, rel, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, uploadFS), "/")
				ws, err := reg.Get(id)
				if err != nil || rel == "" {
					http.NotFound(w, r)
					return
				}
				if r.ContentLength > maxUploadFile {
					http.Error(w, "larger than 64 MB", http.StatusRequestEntityTooLarge)
					return
				}
				var tooBig *http.MaxBytesError
				switch err := ws.WriteNewFrom(rel, http.MaxBytesReader(w, r.Body, maxUploadFile)); {
				case err == nil:
					w.WriteHeader(http.StatusCreated)
				case errors.Is(err, fs.ErrExist):
					http.Error(w, "exists", http.StatusConflict)
				case errors.Is(err, workspace.ErrOutside):
					http.Error(w, "outside the workspace", http.StatusBadRequest)
				case errors.As(err, &tooBig):
					http.Error(w, "larger than 64 MB", http.StatusRequestEntityTooLarge)
				default:
					log.Printf("upload %s: %v", rel, err)
					http.Error(w, "the file can't be saved", http.StatusInternalServerError)
				}
			case r.URL.Path == uploadAttachment:
				if r.Method != http.MethodPost {
					http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
					return
				}
				path, err := saveAttachment(r.URL.Query().Get("name"), r.Body)
				switch {
				case errors.Is(err, errAttachmentTooBig):
					http.Error(w, err.Error(), http.StatusRequestEntityTooLarge)
				case err != nil:
					log.Printf("upload attachment: %v", err)
					http.Error(w, "the file can't be saved", http.StatusInternalServerError)
				default:
					w.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(w).Encode(map[string]string{"path": path})
				}
			default:
				next.ServeHTTP(w, r)
			}
		})
	}
}
