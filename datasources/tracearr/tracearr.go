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

// Package tracearr imports what was watched on Plex, Jellyfin or Emby, from
// the play history kept by Tracearr (the /api/v1/public/history endpoint).
package tracearr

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
		Name:            "tracearr",
		Title:           "Tracearr",
		Icon:            "tracearr.svg",
		Description:     "Movies, episodes and music played on Plex, Jellyfin or Emby, as recorded by Tracearr",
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

// Importer imports the plays.
type Importer struct{}

type export struct {
	Plays *[]play `json:"plays"`
}

// play is an entry of the history, with only the fields that are used here.
type play struct {
	ID            string `json:"id"`
	MediaType     string `json:"mediaType"`
	MediaTitle    string `json:"mediaTitle"`
	ShowTitle     string `json:"showTitle"`
	SeasonNumber  *int   `json:"seasonNumber"`
	EpisodeNumber *int   `json:"episodeNumber"`
	Year          int    `json:"year"`
	ArtistName    string `json:"artistName"`
	AlbumName     string `json:"albumName"`
	DurationMs    int64  `json:"durationMs"`
	StartedAt     string `json:"startedAt"`
	StoppedAt     string `json:"stoppedAt"`
	Watched       bool   `json:"watched"`
	Player        string `json:"player"`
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
	if strings.Contains(string(start[:n]), `"plays"`) {
		return timeline.Recognition{Confidence: 1}, nil
	}
	return timeline.Recognition{}, nil
}

// FileImport imports the plays from the file.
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
		return fmt.Errorf("decoding plays: %w", err)
	}
	if data.Plays == nil {
		return errors.New("no plays in this file")
	}
	owner := timeline.Entity{ID: options.OwnerEntityID}

	for _, p := range *data.Plays {
		if err := ctx.Err(); err != nil {
			return err
		}
		item := p.item(owner)
		if item == nil {
			params.Log.Warn("play has no ID, title or usable date; skipping", zap.String("id", p.ID))
			continue
		}
		if params.Timeframe.ContainsItem(item, false) {
			params.Pipeline <- &timeline.Graph{Item: item}
		}
	}
	return nil
}

func (p play) item(owner timeline.Entity) *timeline.Item {
	start, err := time.Parse(time.RFC3339, p.StartedAt)
	title := p.title()
	if err != nil || p.ID == "" || title == "" {
		return nil
	}

	// a play that is resumed days later is still the same one; it didn't last that long
	const longest = 12 * time.Hour
	stop, err := time.Parse(time.RFC3339, p.StoppedAt)
	if err != nil || !stop.After(start) || stop.Sub(start) > longest {
		stop = time.Time{}
	} else {
		stop = stop.Local()
	}

	meta := timeline.Metadata{
		"Type":            p.MediaType,
		"Show":            p.ShowTitle,
		"Year":            p.Year,
		"Artist":          p.ArtistName,
		"Album":           p.AlbumName,
		"Minutes watched": int((time.Duration(p.DurationMs) * time.Millisecond).Round(time.Minute).Minutes()),
		"Finished":        p.Watched,
		"Player":          p.Player,
	}
	// there can be a season 0 (specials), so these are not left to Clean
	if p.SeasonNumber != nil {
		meta["Season"] = *p.SeasonNumber
	}
	if p.EpisodeNumber != nil {
		meta["Episode"] = *p.EpisodeNumber
	}
	meta.Clean()

	return &timeline.Item{
		ID:             p.ID,
		Classification: timeline.ClassEvent,
		Timestamp:      start.Local(),
		Timespan:       stop,
		Owner:          owner,
		Content: timeline.ItemData{
			Data:      timeline.StringData(title),
			MediaType: "text/plain",
		},
		Metadata: meta,
	}
}

func (p play) title() string {
	switch p.MediaType {
	case "episode":
		var number string
		if p.SeasonNumber != nil && p.EpisodeNumber != nil {
			number = fmt.Sprintf("%dx%02d", *p.SeasonNumber, *p.EpisodeNumber)
		}
		return join(" · ", p.ShowTitle, number, p.MediaTitle)
	case "track":
		return join(" – ", p.ArtistName, p.MediaTitle)
	case "movie":
		if p.MediaTitle != "" && p.Year > 0 {
			return fmt.Sprintf("%s (%d)", p.MediaTitle, p.Year)
		}
	}
	return p.MediaTitle
}

func join(separator string, parts ...string) string {
	var filled []string
	for _, part := range parts {
		if part != "" {
			filled = append(filled, part)
		}
	}
	return strings.Join(filled, separator)
}
