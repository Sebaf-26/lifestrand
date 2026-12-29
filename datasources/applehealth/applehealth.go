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

// Package applehealth imports the workouts of the Health app. The export is read by
// the sync service (see sync/sync.py), which leaves everything else out.
package applehealth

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
	err := timeline.RegisterDataSource(timeline.DataSource{
		Name:            "apple_health",
		Title:           "Apple Health",
		Icon:            "apple_health.svg",
		Description:     "Workouts from the Health app of an iPhone",
		NewOptions:      func() any { return new(Options) },
		NewFileImporter: func() timeline.FileImporter { return new(Importer) },
	})
	if err != nil {
		timeline.Log.Fatal("registering data source", zap.Error(err))
	}
}

// Options configures the data source.
type Options struct {
	// The ID of the owner entity. REQUIRED if entity is to be related in DB.
	OwnerEntityID uint64 `json:"owner_entity_id"`
}

// Importer imports the workouts.
type Importer struct{}

type export struct {
	Workouts *[]workout `json:"workouts"`
}

type workout struct {
	Activity   string    `json:"activity"`
	Start      time.Time `json:"start"`
	End        time.Time `json:"end"`
	Minutes    int       `json:"minutes"`
	Kilometers float64   `json:"km"`
	Calories   int       `json:"kcal"`
	Source     string    `json:"source"`

	// everything else that is known, by the name it is shown with
	Details map[string]string `json:"details"`
}

// Recognize returns whether the input is supported.
func (Importer) Recognize(_ context.Context, entry timeline.DirEntry, _ timeline.RecognizeParams) (timeline.Recognition, error) {
	if entry.IsDir() || strings.ToLower(path.Ext(entry.Name())) != ".json" {
		return timeline.Recognition{}, nil
	}
	file, err := entry.FS.Open(entry.Filename)
	if err != nil {
		return timeline.Recognition{}, err
	}
	defer file.Close()
	start := make([]byte, 64) //nolint:mnd // the key is the first thing in the file
	n, err := io.ReadFull(file, start)
	if err != nil && n == 0 {
		return timeline.Recognition{}, nil
	}
	if strings.Contains(string(start[:n]), `"workouts"`) {
		return timeline.Recognition{Confidence: 1}, nil
	}
	return timeline.Recognition{}, nil
}

// FileImport imports the workouts from the file.
func (Importer) FileImport(ctx context.Context, entry timeline.DirEntry, params timeline.ImportParams) error {
	options, ok := params.DataSourceOptions.(*Options)
	if !ok || options == nil {
		options = new(Options)
	}
	file, err := entry.FS.Open(entry.Filename)
	if err != nil {
		return err
	}
	defer file.Close()

	var data export
	if err := json.NewDecoder(file).Decode(&data); err != nil {
		return fmt.Errorf("decoding workouts: %w", err)
	}
	if data.Workouts == nil {
		return errors.New("no workouts in this file")
	}
	owner := timeline.Entity{ID: options.OwnerEntityID}

	for _, w := range *data.Workouts {
		if err := ctx.Err(); err != nil {
			return err
		}
		item := w.item(owner)
		if params.Timeframe.ContainsItem(item, false) {
			params.Pipeline <- &timeline.Graph{Item: item}
		}
	}
	return nil
}

func (w workout) item(owner timeline.Entity) *timeline.Item {
	meta := timeline.Metadata{
		"Type":       "workout",
		"Minutes":    w.Minutes,
		"Kilometers": w.Kilometers,
		"Calories":   w.Calories,
		"Source":     w.Source,
	}
	for name, value := range w.Details {
		if _, ok := meta[name]; !ok {
			meta[name] = value
		}
	}
	meta.Clean()
	return &timeline.Item{
		// the export has no IDs, but nobody starts the same workout twice in a second
		ID:             fmt.Sprintf("%s %d", w.Activity, w.Start.Unix()),
		Classification: timeline.ClassEvent,
		Timestamp:      w.Start,
		Timespan:       w.End,
		Owner:          owner,
		Content: timeline.ItemData{
			Data:      timeline.StringData(w.Activity),
			MediaType: "text/plain",
		},
		Metadata: meta,
	}
}
