package github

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
		Name:            "github_activity",
		Title:           "GitHub activity",
		Icon:            "github.svg",
		Description:     "Commits, releases and new repositories, prepared by the sync service",
		NewOptions:      func() any { return new(ActivityOptions) },
		NewFileImporter: func() timeline.FileImporter { return Activity{} },
	})
	if err != nil {
		timeline.Log.Fatal("registering data source", zap.Error(err))
	}
}

// ActivityOptions configures the data source.
type ActivityOptions struct {
	// The ID of the owner entity. REQUIRED if entity is to be related in DB.
	OwnerEntityID uint64 `json:"owner_entity_id"`
}

// Activity imports what was done in one's own repositories.
type Activity struct{}

type activityEntry struct {
	ID         string `json:"id"`
	Time       int64  `json:"time"` // unix seconds
	Kind       string `json:"kind"` // commit, release or repository
	Text       string `json:"text"`
	Repository string `json:"repository"`
	URL        string `json:"url"`
}

const activityStart = `{"github":"activity",`

// Recognize returns whether the input is supported.
func (Activity) Recognize(_ context.Context, dirEntry timeline.DirEntry, _ timeline.RecognizeParams) (timeline.Recognition, error) {
	if dirEntry.IsDir() || strings.ToLower(path.Ext(dirEntry.Name())) != ".json" {
		return timeline.Recognition{}, nil
	}
	file, err := dirEntry.FS.Open(dirEntry.Filename)
	if err != nil {
		return timeline.Recognition{}, err
	}
	defer file.Close()
	start := make([]byte, len(activityStart))
	if _, err := io.ReadFull(file, start); err == nil && string(start) == activityStart {
		return timeline.Recognition{Confidence: 1}, nil
	}
	return timeline.Recognition{}, nil
}

// FileImport imports the entries from the file.
func (Activity) FileImport(ctx context.Context, dirEntry timeline.DirEntry, params timeline.ImportParams) error {
	options, ok := params.DataSourceOptions.(*ActivityOptions)
	if !ok || options == nil {
		options = new(ActivityOptions)
	}
	file, err := dirEntry.FS.Open(dirEntry.Filename)
	if err != nil {
		return err
	}
	defer file.Close()
	var data struct {
		Entries []activityEntry `json:"entries"`
	}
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

func (e activityEntry) item(owner timeline.Entity) *timeline.Item {
	if e.ID == "" || e.Text == "" || e.Time <= 0 {
		return nil
	}
	meta := timeline.Metadata{
		"Type":       "github", // these have a page of their own, and are not shown in the days
		"Kind":       e.Kind,
		"Repository": e.Repository,
		"URL":        e.URL,
	}
	meta.Clean()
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
