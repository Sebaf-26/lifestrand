/*
	Timelinize
	Copyright (c) 2013 Matthew Holt

	This program is free software: you can redistribute it and/or modify
	it under the terms of the GNU Affero General Public License as published
	by the Free Software Foundation, either version 3 of the License, or
	(at your option) any later version.

	This program is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
	GNU Affero General Public License for more details.

	You should have received a copy of the GNU Affero General Public License
	along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

package tlzapp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// The integrations are handled by a separate service (see the sync folder), which
// is only reachable by this server. If its address isn't set, there are none.
func syncServiceURL() string {
	return strings.TrimRight(os.Getenv("TLZ_SYNC_URL"), "/")
}

type integrationsSyncPayload struct {
	Name string `json:"name"` // if empty, all of them
}

func (s *server) handleIntegrations(w http.ResponseWriter, r *http.Request) error {
	if syncServiceURL() == "" {
		return jsonResponse(w, map[string]any{"available": false}, nil)
	}
	status, body, err := callSyncService(r.Context(), http.MethodGet, "/stato", nil)
	if err != nil || status != http.StatusOK {
		return Error{
			Err:        fmt.Errorf("sync service: HTTP %d: %w", status, err),
			HTTPStatus: http.StatusBadGateway,
			Log:        "getting integrations",
			Message:    "The sync service is not responding.",
		}
	}
	return jsonResponse(w, map[string]any{"available": true, "status": json.RawMessage(body)}, nil)
}

func (s *server) handleIntegrationsSync(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*integrationsSyncPayload)
	endpoint := "/ora"
	if payload.Name != "" {
		endpoint += "/" + url.PathEscape(payload.Name)
	}
	status, _, err := callSyncService(r.Context(), http.MethodPost, endpoint, nil)
	switch {
	case err == nil && status == http.StatusAccepted:
		return jsonResponse(w, map[string]any{"started": true}, nil)
	case err == nil && status == http.StatusConflict:
		return jsonResponse(w, map[string]any{"started": false}, nil)
	}
	return Error{
		Err:        fmt.Errorf("sync service: HTTP %d: %w", status, err),
		HTTPStatus: http.StatusBadGateway,
		Log:        "starting sync",
		Message:    "The sync could not be started.",
	}
}

type integrationsConfigPayload struct {
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
	URL     string `json:"url"`
	Key     string `json:"key"`    // if empty, the one already saved is kept
	Option  bool   `json:"option"` // the additional choice that some apps have

	// The repositories of GitHub that are shown among the changes of the servers too. If set, nothing else is changed.
	Homelab []string `json:"homelab,omitempty"`
}

func (s *server) handleIntegrationsConfig(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*integrationsConfigPayload)
	config := map[string]any{"accesa": payload.Enabled, "url": payload.URL, "chiave": payload.Key, "scelta": payload.Option}
	if payload.Homelab != nil {
		config = map[string]any{"homelab": payload.Homelab}
	}
	reqBody, err := json.Marshal(config)
	if err != nil {
		return err
	}
	status, body, err := callSyncService(r.Context(), http.MethodPost, "/config/"+url.PathEscape(payload.Name), reqBody)
	if err == nil && status == http.StatusOK {
		return jsonResponse(w, map[string]any{"saved": true}, nil)
	}
	if err == nil && status == http.StatusBadRequest {
		// what the person has to correct; not an error of this server
		var problem struct {
			Reason string `json:"errore"`
		}
		if err := json.Unmarshal(body, &problem); err != nil {
			return err
		}
		return jsonResponse(w, map[string]any{"saved": false, "reason": problem.Reason}, nil)
	}
	return Error{
		Err:        fmt.Errorf("sync service: HTTP %d: %w", status, err),
		HTTPStatus: http.StatusBadGateway,
		Log:        "configuring integration",
		Message:    "The integration could not be saved.",
	}
}

// handleIntegrationsUpload passes the export of an app that has no API on to the sync service.
// It can be very large, so it's never kept in memory.
func (s *server) handleIntegrationsUpload(w http.ResponseWriter, r *http.Request) error {
	fail := func(status int, err error) error {
		return Error{
			Err:        fmt.Errorf("sync service: HTTP %d: %w", status, err),
			HTTPStatus: http.StatusBadGateway,
			Log:        "uploading export",
			Message:    "The file could not be uploaded.",
		}
	}
	endpoint := syncServiceURL() + "/carica/" + url.PathEscape(r.URL.Query().Get("name"))
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, endpoint, r.Body)
	if err != nil {
		return fail(0, err)
	}
	req.ContentLength = r.ContentLength
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fail(0, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusAccepted && resp.StatusCode != http.StatusConflict {
		return fail(resp.StatusCode, nil)
	}
	return jsonResponse(w, map[string]any{"started": resp.StatusCode == http.StatusAccepted}, nil)
}

// coverName is the name of the file with the cover of a movie, a show or an album.
// The sync service gives it the same name (see nome_copertina in sync/sync.py).
func coverName(q url.Values) string {
	parts := []string{q.Get("type")}
	switch q.Get("type") {
	case "movie":
		parts = append(parts, q.Get("title"), q.Get("year"))
	case "episode":
		parts = append(parts, q.Get("show"))
	case "track":
		parts = append(parts, q.Get("artist"), q.Get("album"))
	default:
		parts = append(parts, q.Get("title"))
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\n")))
	return hex.EncodeToString(sum[:])
}

// serveCover responds with the cover of something that was watched or listened to.
func (s server) serveCover(w http.ResponseWriter, r *http.Request) error {
	if syncServiceURL() == "" {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	status, body, err := callSyncService(r.Context(), http.MethodGet, "/copertina/"+coverName(r.URL.Query()), nil)
	contentType := http.DetectContentType(body)
	if err != nil || status != http.StatusOK || !strings.HasPrefix(contentType, "image/") {
		w.WriteHeader(http.StatusNotFound)
		return nil
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "private, max-age=604800")
	_, err = w.Write(body)
	return err
}

func callSyncService(ctx context.Context, method, endpoint string, reqBody []byte) (int, []byte, error) {
	const timeout, maxSize = 30 * time.Second, 1 << 20
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, syncServiceURL()+endpoint, bytes.NewReader(reqBody))
	if err != nil {
		return 0, nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxSize))
	return resp.StatusCode, body, err
}
