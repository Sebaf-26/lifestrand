package tlzapp

import (
	"archive/zip"
	"cmp"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/timelinize/timelinize/timeline"
	"go.uber.org/zap"
)

// Files can be sent from the browser to be imported, like the ones of a Google Takeout
// export. They arrive in pieces, so that a big one can continue where it was interrupted.

// maxUploadPiece is the most that can be sent in one request. The page sends less than this.
const maxUploadPiece = 32 << 20

// uploadsMu has a lock for each file that is being received.
var uploadsMu sync.Map

type uploadedFile struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Got  int64  `json:"got"` // less than the size if some of it is still missing
}

func (app *App) registerUploadCommands() {
	maps.Copy(app.commands, map[string]Endpoint{
		"uploads": {
			Handler: app.server.handleUploads,
			Method:  http.MethodGet,
			Help:    "Lists the files that were uploaded to be imported (fork).",
		},
		"upload": {
			Handler: app.server.handleUpload,
			Method:  http.MethodPost,
			Help:    "Receives a piece of a file to import, sent as the request body (fork).",
		},
		"plan-uploads": {
			Handler: app.server.handlePlanUploads,
			Method:  http.MethodPost,
			Help:    "Lists what the uploaded files contain, to choose what to import (fork).",
		},
		"delete-uploads": {
			Handler: app.server.handleDeleteUploads,
			Method:  http.MethodPost,
			Help:    "Deletes the uploaded files; what was imported from them stays (fork).",
		},
	})
}

// uploadsDir returns the folder with the uploaded files, and creates it if needed.
func uploadsDir() (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(cache, "timelinize", "uploads")
	return dir, os.MkdirAll(dir, 0700)
}

func badUpload(message string) error {
	return Error{
		Err:        errors.New(message),
		HTTPStatus: http.StatusBadRequest,
		Log:        "uploading file",
		Message:    message,
	}
}

// checkUploadName makes sure that the file can only end up in the folder of the uploads.
func checkUploadName(name string) error {
	const maxLength = 200
	if name == "" || len(name) > maxLength || strings.HasPrefix(name, ".") ||
		strings.ContainsAny(name, "/\\\x00") || !filepath.IsLocal(name) {
		return badUpload("This file name can't be used.")
	}
	return nil
}

// partialName is the name of a file that has not been received completely. The size is part
// of it so that a different file with the same name doesn't continue this one.
func partialName(name string, size int64) string {
	return fmt.Sprintf(".%s.%d.part", name, size)
}

func parsePartialName(partial string) (string, int64, bool) {
	stem, ok := strings.CutSuffix(partial, ".part")
	stem, dot := strings.CutPrefix(stem, ".")
	idx := strings.LastIndex(stem, ".")
	if !ok || !dot || idx < 1 {
		return "", 0, false
	}
	size, err := strconv.ParseInt(stem[idx+1:], 10, 64)
	return stem[:idx], size, err == nil
}

func listUploads(dir string) ([]uploadedFile, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	files := []uploadedFile{}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if name, size, ok := parsePartialName(entry.Name()); ok {
			files = append(files, uploadedFile{Name: name, Size: size, Got: info.Size()})
		} else if !strings.HasPrefix(entry.Name(), ".") {
			files = append(files, uploadedFile{Name: entry.Name(), Size: info.Size(), Got: info.Size()})
		}
	}
	slices.SortFunc(files, func(a, b uploadedFile) int { return cmp.Compare(a.Name, b.Name) })
	return files, nil
}

func (s *server) handleUploads(w http.ResponseWriter, _ *http.Request) error {
	dir, err := uploadsDir()
	if err != nil {
		return err
	}
	files, err := listUploads(dir)
	return jsonResponse(w, files, err)
}

func (s *server) handleUpload(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	name := query.Get("name")
	if err := checkUploadName(name); err != nil {
		return err
	}
	size, err := strconv.ParseInt(query.Get("size"), 10, 64)
	if err != nil || size <= 0 {
		return badUpload("This file is empty.")
	}
	offset, err := strconv.ParseInt(query.Get("offset"), 10, 64)
	if err != nil || offset < 0 {
		return badUpload("The position in the file is missing.")
	}
	dir, err := uploadsDir()
	if err != nil {
		return err
	}
	got, err := receiveUpload(dir, name, size, offset, http.MaxBytesReader(w, r.Body, maxUploadPiece))
	if err != nil {
		return Error{
			Err:        err,
			HTTPStatus: http.StatusInternalServerError,
			Log:        "receiving uploaded file",
			Message:    "The file could not be saved on the server.",
		}
	}
	return jsonResponse(w, map[string]any{"got": got}, nil)
}

// receiveUpload adds a piece to the file and returns how much of it there is. If the piece
// doesn't start where the file ends, nothing is added: the sender continues from the result.
func receiveUpload(dir, name string, size, offset int64, piece io.Reader) (int64, error) {
	partial := filepath.Join(dir, partialName(name, size))
	mu, _ := uploadsMu.LoadOrStore(partial, new(sync.Mutex))
	mu.(*sync.Mutex).Lock()
	defer mu.(*sync.Mutex).Unlock()

	final := filepath.Join(dir, name)
	if info, err := os.Stat(final); err == nil && info.Size() == size {
		return size, nil // it's here already
	}

	file, err := os.OpenFile(partial, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return 0, err
	}
	got := info.Size()
	if offset != got {
		return got, nil
	}
	n, err := io.Copy(file, io.LimitReader(piece, size-got))
	got += n
	if err != nil {
		return got, err // what arrived is kept
	}
	if got < size {
		return got, nil
	}
	if err := file.Close(); err != nil {
		return got, err
	}
	return got, os.Rename(partial, final)
}

func (s *server) handleDeleteUploads(w http.ResponseWriter, _ *http.Request) error {
	dir, err := uploadsDir()
	if err != nil {
		return err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.Type().IsRegular() {
			err = errors.Join(err, os.Remove(filepath.Join(dir, entry.Name())))
		}
	}
	return jsonResponse(w, nil, err)
}

// uploadPart is something in the uploaded files that can be imported or not.
type uploadPart struct {
	Label      string             `json:"label"`
	DataSource string             `json:"data_source"` // the first one, for the icon
	Files      []uploadPartSource `json:"files"`
	Count      int                `json:"count"`
	Bytes      uint64             `json:"bytes"`
}

type uploadPartSource struct {
	DataSource string   `json:"data_source"`
	Filenames  []string `json:"filenames"`
}

func (part *uploadPart) add(dataSource, filename string) {
	for i := range part.Files {
		if part.Files[i].DataSource == dataSource {
			part.Files[i].Filenames = append(part.Files[i].Filenames, filename)
			return
		}
	}
	part.Files = append(part.Files, uploadPartSource{dataSource, []string{filename}})
}

type uploadContents struct {
	Parts   []*uploadPart `json:"parts"`
	Ignored []string      `json:"ignored"` // what can't be imported
}

func (s *server) handlePlanUploads(w http.ResponseWriter, r *http.Request) error {
	dir, err := uploadsDir()
	if err != nil {
		return err
	}
	files, err := listUploads(dir)
	if err != nil {
		return err
	}
	contents := uploadContents{Parts: []*uploadPart{}, Ignored: []string{}}
	byLabel := make(map[string]*uploadPart)
	byPath := make(map[string]*uploadPart)
	var complete []string
	for _, file := range files {
		if file.Got < file.Size {
			continue
		}
		// each file on its own, otherwise loose files could claim what is in the archives
		root := filepath.Join(dir, file.Name)
		complete = append(complete, root)
		plan, err := s.app.PlanImport(r.Context(), PlannerOptions{
			Path:             root,
			Recursive:        true,
			TraverseArchives: true,
			SkipDotFiles:     true,
		})
		if err != nil {
			if r.Context().Err() != nil {
				return err
			}
			s.app.log.Error("reading uploaded file", zap.String("file", file.Name), zap.Error(err))
			contents.Ignored = append(contents.Ignored, file.Name)
			continue
		}
		for _, found := range plan.Files {
			if len(found.DataSources) == 0 {
				continue
			}
			ds := found.DataSources[0].DataSource
			label := uploadPartLabel(filepath.ToSlash(found.Filename), ds)
			part := byLabel[label]
			if part == nil {
				part = &uploadPart{Label: label, DataSource: ds.Name}
				byLabel[label] = part
				contents.Parts = append(contents.Parts, part)
			}
			part.add(ds.Name, found.Filename)
			byPath[filepath.ToSlash(found.Filename)] = part
		}
	}
	contents.measure(complete, byPath)
	slices.SortFunc(contents.Parts, func(a, b *uploadPart) int { return cmp.Compare(a.Label, b.Label) })
	return jsonResponse(w, contents, nil)
}

// takeoutProduct returns the path inside of a Google export, starting with the
// folder of the product, or nothing if the file isn't in one.
func takeoutProduct(filename string) []string {
	parts := strings.Split(filename, "/")
	if idx := slices.Index(parts, "Takeout"); idx >= 0 {
		return parts[idx+1:]
	}
	return nil
}

// protonFolder matches the folder made by the export tool of Proton Mail.
var protonFolder = regexp.MustCompile(`/mail_\d{8}_\d{6}(/|$)`)

func isYouTubeFolder(product string) bool {
	return strings.HasPrefix(product, "YouTube")
}

// uploadPartLabel names what is in a file. In Google exports the folders
// are in the language of the account, so it depends on the kind of data.
func uploadPartLabel(filename string, ds timeline.DataSource) string {
	product := takeoutProduct(filename)
	if len(product) == 0 {
		if ds.Name == "email" && protonFolder.MatchString(filename) {
			return "Proton Mail"
		}
		return ds.Title
	}
	youTube := isYouTubeFolder(product[0])
	switch ds.Name {
	case "google_photos":
		return "Google Photos"
	case "email":
		return "Gmail"
	case "calendar":
		return "Google Calendar"
	case "vcard", "contact_list":
		return "Google Contacts"
	case "google_location":
		return "Location history"
	case "google_takeout_activity":
		switch {
		case !youTube:
			return "Google activity"
		case strings.EqualFold(path.Ext(filename), ".csv"):
			return "YouTube playlists"
		}
		return "YouTube history"
	case "media":
		if youTube {
			return "Videos uploaded to YouTube"
		}
		return "Photos and videos in " + product[0]
	}
	return product[0] + " · " + ds.Title
}

// measure counts the files of each part, and finds the folders of
// the Google exports with nothing that can be imported.
func (contents *uploadContents) measure(files []string, byPath map[string]*uploadPart) {
	used := make(map[string]bool) // folder in the export => whether some of it can be imported
	count := func(filename string, bytes uint64) {
		var part *uploadPart
		for dir := filename; part == nil && len(dir) > 1; dir = path.Dir(dir) {
			part = byPath[dir]
		}
		if part != nil {
			part.Count++
			part.Bytes += bytes
		}
		if product := takeoutProduct(filename); len(product) > 1 {
			folder := product[0]
			if isYouTubeFolder(folder) && len(product) > 2 { //nolint:mnd // folder, subfolder, file
				folder = "YouTube: " + product[1]
			}
			used[folder] = used[folder] || part != nil
		}
	}
	for _, file := range files {
		name := filepath.ToSlash(file)
		archive, err := zip.OpenReader(file)
		if err != nil {
			if info, err := os.Stat(file); err == nil {
				count(name, uint64(info.Size())) //nolint:gosec // sizes aren't negative
			}
			if byPath[name] == nil && !slices.ContainsFunc(slices.Collect(maps.Keys(byPath)), func(p string) bool {
				return strings.HasPrefix(p, name+"/")
			}) && !slices.Contains(contents.Ignored, path.Base(name)) {
				contents.Ignored = append(contents.Ignored, path.Base(name))
			}
			continue
		}
		recognized, takeout := false, false
		for _, entry := range archive.File {
			if entry.FileInfo().IsDir() || !fs.ValidPath(entry.Name) {
				continue
			}
			full := name + "/" + entry.Name
			count(full, entry.UncompressedSize64)
			takeout = takeout || takeoutProduct(full) != nil
		}
		archive.Close()
		for p := range byPath {
			recognized = recognized || p == name || strings.HasPrefix(p, name+"/")
		}
		if !recognized && !takeout && !slices.Contains(contents.Ignored, path.Base(name)) {
			contents.Ignored = append(contents.Ignored, path.Base(name))
		}
	}
	for folder, ok := range used {
		if !ok {
			contents.Ignored = append(contents.Ignored, folder)
		}
	}
	slices.Sort(contents.Ignored)
}
