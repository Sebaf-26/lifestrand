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

// Package homelab imports what was changed on the servers at home: what Proxmox has in its
// log, and the notes on the work that was done. Both are prepared by the sync service.
package homelab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
	"time"

	"github.com/timelinize/timelinize/timeline"
	"go.uber.org/zap"
)

func init() {
	for _, ds := range []struct{ name, title, icon, description string }{
		{"proxmox", "Proxmox", "proxmox.svg", "What changed on the nodes, containers and virtual machines of Proxmox"},
		{"claude_code", "Claude Code", "claude.svg", "Notes on the work done on the servers with Claude Code"},
	} {
		err := timeline.RegisterDataSource(timeline.DataSource{
			Name:            ds.name,
			Title:           ds.title,
			Icon:            ds.icon,
			Description:     ds.description,
			NewOptions:      func() any { return new(Options) },
			NewFileImporter: func() timeline.FileImporter { return Importer{ds.name} },
		})
		if err != nil {
			timeline.Log.Fatal("registering data source", zap.Error(err))
		}
	}
}

// Options configures the data source.
type Options struct {
	// The ID of the owner entity. REQUIRED if entity is to be related in DB.
	OwnerEntityID uint64 `json:"owner_entity_id"`
}

// Importer imports the entries of one of the sources.
type Importer struct{ source string }

type export struct {
	Entries []entry `json:"entries"`
}

type entry struct {
	ID     string `json:"id"`
	Time   int64  `json:"time"` // unix seconds
	Kind   string `json:"kind"` // note, change or log
	Text   string `json:"text"`
	Detail string `json:"detail"`
	Node   string `json:"node"`
	Failed bool   `json:"failed"`
}

// Recognize returns whether the input is supported.
func (imp Importer) Recognize(_ context.Context, dirEntry timeline.DirEntry, _ timeline.RecognizeParams) (timeline.Recognition, error) {
	if dirEntry.IsDir() || strings.ToLower(path.Ext(dirEntry.Name())) != ".json" {
		return timeline.Recognition{}, nil
	}
	file, err := dirEntry.FS.Open(dirEntry.Filename)
	if err != nil {
		return timeline.Recognition{}, err
	}
	defer file.Close()
	want := fmt.Sprintf(`{"homelab":%q,`, imp.source)
	start := make([]byte, len(want))
	if _, err := io.ReadFull(file, start); err == nil && string(start) == want {
		return timeline.Recognition{Confidence: 1}, nil
	}
	return timeline.Recognition{}, nil
}

// FileImport imports the entries from the file.
func (imp Importer) FileImport(ctx context.Context, dirEntry timeline.DirEntry, params timeline.ImportParams) error {
	options, ok := params.DataSourceOptions.(*Options)
	if !ok || options == nil {
		options = new(Options)
	}
	file, err := dirEntry.FS.Open(dirEntry.Filename)
	if err != nil {
		return err
	}
	defer file.Close()
	var data export
	if err := json.NewDecoder(file).Decode(&data); err != nil {
		return fmt.Errorf("decoding entries: %w", err)
	}
	if data.Entries == nil {
		return errors.New("no entries in this file")
	}
	for _, e := range data.Entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		item := e.item(timeline.Entity{ID: options.OwnerEntityID})
		if item != nil && params.Timeframe.ContainsItem(item, false) {
			params.Pipeline <- &timeline.Graph{Item: item}
		}
	}
	return nil
}

func (e entry) item(owner timeline.Entity) *timeline.Item {
	if e.ID == "" || e.Text == "" || e.Time <= 0 {
		return nil
	}
	meta := timeline.Metadata{
		"Type":   "homelab", // these have a page of their own, and are not shown in the days
		"Kind":   e.Kind,
		"Detail": e.Detail,
		"Node":   e.Node,
	}
	meta.Clean()
	if e.Failed {
		meta["Failed"] = true
	}
	return &timeline.Item{
		ID:             e.ID,
		Classification: timeline.ClassEvent,
		Timestamp:      time.Unix(e.Time, 0),
		Owner:          owner,
		Content: timeline.ItemData{
			Data:      timeline.StringData(e.Text),
			MediaType: "text/plain",
		},
		Metadata: meta,
	}
}
