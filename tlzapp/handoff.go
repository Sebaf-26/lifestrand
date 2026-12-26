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
	"errors"
	"maps"
	"net/http"

	"github.com/timelinize/timelinize/timeline"
)

// registerHandoffCommands adds the commands for
// making a package that can be handed to someone else.
func (app *App) registerHandoffCommands() {
	maps.Copy(app.commands, map[string]Endpoint{
		"handoff-info": {
			Handler:     app.server.handleHandoffInfo,
			Method:      http.MethodPost,
			Payload:     handoffPayload{},
			ContentType: JSON,
			Help:        "Describes what a handoff package of the whole timeline would hold.",
		},
		"create-handoff-package": {
			Handler:     app.server.handleCreateHandoffPackage,
			Method:      http.MethodPost,
			Payload:     handoffPayload{},
			ContentType: JSON,
			Help:        "Starts writing a handoff package, with everything in the timeline, to a new folder in the destination.",
		},
		"handoff-result": {
			Handler:     app.server.handleHandoffResult,
			Method:      http.MethodPost,
			Payload:     handoffPayload{},
			ContentType: JSON,
			Help:        "Describes a finished handoff package.",
		},
	})
}

type handoffPayload struct {
	RepoID      string `json:"repo_id"`
	Destination string `json:"destination,omitempty"` // only used when creating a package
	JobID       uint64 `json:"job_id,omitempty"`      // only used for the result
}

type handoffResponse struct {
	JobID  uint64                `json:"job_id,omitempty"`
	Folder string                `json:"folder,omitempty"`
	Info   *timeline.HandoffInfo `json:"info,omitempty"`
}

func (s *server) handleHandoffInfo(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*handoffPayload)
	tl, err := getOpenTimeline(payload.RepoID)
	if err != nil {
		return err
	}
	info, err := tl.HandoffInfo(r.Context())
	return jsonResponse(w, handoffResponse{Info: &info}, err)
}

func (s *server) handleCreateHandoffPackage(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*handoffPayload)
	tl, err := getOpenTimeline(payload.RepoID)
	if err != nil {
		return err
	}
	jobID, folder, err := tl.CreateHandoffPackage(r.Context(), payload.Destination)
	return jsonResponse(w, handoffResponse{JobID: jobID, Folder: folder}, handoffError(err))
}

func (s *server) handleHandoffResult(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*handoffPayload)
	tl, err := getOpenTimeline(payload.RepoID)
	if err != nil {
		return err
	}
	info, folder, err := tl.HandoffResult(r.Context(), payload.JobID)
	return jsonResponse(w, handoffResponse{JobID: payload.JobID, Folder: folder, Info: &info}, handoffError(err))
}

// handoffError keeps the message that was written for the
// person, instead of showing them the underlying error.
func handoffError(err error) error {
	var herr timeline.HandoffError
	if errors.As(err, &herr) {
		return Error{
			Err:        err,
			HTTPStatus: http.StatusBadRequest,
			Log:        "handoff package",
			Message:    herr.Message,
		}
	}
	return err
}
