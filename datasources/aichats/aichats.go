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

// Package aichats imports the conversations with Claude and ChatGPT. Their exports are
// read by the sync service (see sync/sync.py), which only keeps the text.
package aichats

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
	for _, imp := range []Importer{{"claude", "Claude"}, {"chatgpt", "ChatGPT"}} {
		err := timeline.RegisterDataSource(timeline.DataSource{
			Name:            imp.app,
			Title:           imp.title,
			Icon:            imp.app + ".svg",
			Description:     "Your chats with " + imp.title,
			NewOptions:      func() any { return new(Options) },
			NewFileImporter: func() timeline.FileImporter { return imp },
		})
		if err != nil {
			timeline.Log.Fatal("registering data source", zap.Error(err))
		}
	}
}

// Options configures the data source.
type Options struct {
	// The ID of the owner entity. REQUIRED, as one of the two sides of the chats.
	OwnerEntityID uint64 `json:"owner_entity_id"`
}

// Importer imports the chats with one of the assistants.
type Importer struct{ app, title string }

type chat struct {
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	Messages []message `json:"messages"`
}

type message struct {
	ID        string `json:"id"`
	FromMe    bool   `json:"from_me"`
	Timestamp int64  `json:"timestamp"` // unix milliseconds
	Text      string `json:"text"`
}

// Recognize returns whether the input is supported.
func (imp Importer) Recognize(_ context.Context, entry timeline.DirEntry, _ timeline.RecognizeParams) (timeline.Recognition, error) {
	if entry.IsDir() || strings.ToLower(path.Ext(entry.Name())) != ".json" {
		return timeline.Recognition{}, nil
	}
	file, err := entry.FS.Open(entry.Filename)
	if err != nil {
		return timeline.Recognition{}, err
	}
	defer file.Close()
	want := fmt.Sprintf(`{"app":%q,"chats":[`, imp.app)
	start := make([]byte, len(want))
	if _, err := io.ReadFull(file, start); err == nil && string(start) == want {
		return timeline.Recognition{Confidence: 1}, nil
	}
	return timeline.Recognition{}, nil
}

// FileImport imports the chats from the file.
func (imp Importer) FileImport(ctx context.Context, entry timeline.DirEntry, params timeline.ImportParams) error {
	options, ok := params.DataSourceOptions.(*Options)
	if !ok || options == nil || options.OwnerEntityID == 0 {
		return errors.New("the owner of these chats is not known")
	}
	file, err := entry.FS.Open(entry.Filename)
	if err != nil {
		return err
	}
	defer file.Close()

	// one chat at a time: years of them can be a lot of text
	dec := json.NewDecoder(file)
	for _, want := range []json.Token{json.Delim('{'), "app", imp.app, "chats", json.Delim('[')} {
		if token, err := dec.Token(); err != nil || token != want {
			return fmt.Errorf("not a file with chats from %s", imp.title)
		}
	}
	for dec.More() {
		var c chat
		if err := dec.Decode(&c); err != nil {
			return fmt.Errorf("decoding chat: %w", err)
		}
		for _, graph := range imp.graphs(c, timeline.Entity{ID: options.OwnerEntityID}) {
			if err := ctx.Err(); err != nil {
				return err
			}
			if params.Timeframe.ContainsItem(graph.Item, false) {
				params.Pipeline <- graph
			}
		}
	}
	return nil
}

// graphs returns the messages of the chat, each of them connected to the chat itself.
func (imp Importer) graphs(c chat, owner timeline.Entity) []*timeline.Graph {
	if c.ID == "" || len(c.Messages) == 0 {
		return nil
	}
	assistant := timeline.Entity{
		Name:       imp.title,
		Attributes: []timeline.Attribute{{Name: "ai_assistant", Value: imp.app, Identity: true}},
	}
	graphs := make([]*timeline.Graph, 0, len(c.Messages))
	for _, msg := range c.Messages {
		from, to, mediaType := assistant, owner, "text/markdown"
		if msg.FromMe {
			from, to, mediaType = owner, assistant, "text/plain"
		}
		graph := &timeline.Graph{Item: &timeline.Item{
			ID:             msg.ID,
			Classification: timeline.ClassMessage,
			Timestamp:      time.UnixMilli(msg.Timestamp),
			Owner:          from,
			Content:        timeline.ItemData{Data: timeline.StringData(msg.Text), MediaType: mediaType},
		}}
		graph.ToEntity(timeline.RelSent, &to)
		graph.ToItem(timeline.RelInCollection, &timeline.Item{
			ID:             "chat-" + c.ID,
			Classification: timeline.ClassCollection,
			Timestamp:      time.UnixMilli(c.Messages[0].Timestamp),
			Owner:          owner,
			Content:        timeline.ItemData{Data: timeline.StringData(c.Title), MediaType: "text/plain"},
			Metadata:       timeline.Metadata{"Kind": "thread"},
		})
		graphs = append(graphs, graph)
	}
	return graphs
}
