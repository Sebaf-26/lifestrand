package whatsapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path"
	"time"

	"github.com/timelinize/timelinize/timeline"
	"go.uber.org/zap"
)

// gatewayPath is the file written by the sync service (see the sync folder) with the
// chats it reads from an OpenWA gateway. The media files are in the same folder.
const gatewayPath = "whatsapp-sync.json"

// Options configures the data source.
type Options struct {
	// The ID of the owner entity. Only needed for the chats that come from a gateway,
	// since the exports made by the phone have the name of the owner.
	OwnerEntityID uint64 `json:"owner_entity_id"`
}

type gatewayExport struct {
	Chats  []gatewayChat   `json:"chats"`
	People []gatewayPerson `json:"people"` // those with a picture, even if they have no new messages
}

type gatewayChat struct {
	ID       string           `json:"id"`
	Name     string           `json:"name"`
	Group    bool             `json:"group"`
	Members  []gatewayPerson  `json:"members"` // the other people in the chat, not the owner
	Messages []gatewayMessage `json:"messages"`
}

type gatewayPerson struct {
	ID    string `json:"id"`
	Phone string `json:"phone"` // only digits, with the country code
	Name  string `json:"name"`

	Picture string `json:"picture"` // file relative to the folder
}

type gatewayMessage struct {
	ID        string         `json:"id"`
	Timestamp int64          `json:"timestamp"` // unix seconds
	FromMe    bool           `json:"from_me"`
	Sender    *gatewayPerson `json:"sender"` // if not from the owner
	Text      string         `json:"text"`
	Forwarded bool           `json:"forwarded"`
	Media     *struct {
		File     string `json:"file"` // relative to the folder
		Filename string `json:"filename"`
		Type     string `json:"type"`
	} `json:"media"`
	Location *struct {
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"location"`
}

func (p gatewayPerson) entity() timeline.Entity {
	attr := timeline.Attribute{Name: "whatsapp_id", Value: p.ID, Identity: true}
	if p.Phone != "" {
		// the number is what connects this person to the other data sources
		attr = timeline.Attribute{Name: timeline.AttributePhoneNumber, Value: "+" + p.Phone, Identity: true}
	}
	return timeline.Entity{Name: p.Name, Attributes: []timeline.Attribute{attr}}
}

func importGateway(ctx context.Context, dirEntry timeline.DirEntry, params timeline.ImportParams) error {
	var owner timeline.Entity
	if options, ok := params.DataSourceOptions.(*Options); ok && options != nil {
		owner.ID = options.OwnerEntityID
	}
	if owner.ID == 0 {
		return errors.New("the owner of these chats is not known")
	}

	file, err := dirEntry.FS.Open(gatewayPath)
	if err != nil {
		return err
	}
	defer file.Close()
	var export gatewayExport
	if err := json.NewDecoder(file).Decode(&export); err != nil {
		return fmt.Errorf("decoding chats: %w", err)
	}

	for _, person := range export.People {
		if person.Picture == "" || person.ID == "" {
			continue
		}
		entity := person.entity()
		name := path.Clean("/" + person.Picture)[1:] // never outside of the folder
		entity.NewPicture = func(_ context.Context) (io.ReadCloser, error) {
			return dirEntry.FS.Open(name)
		}
		params.Pipeline <- &timeline.Graph{Entity: &entity}
	}

	for _, chat := range export.Chats {
		for _, msg := range chat.Messages {
			if err := ctx.Err(); err != nil {
				return err
			}
			graph := chat.graph(msg, owner, dirEntry)
			if graph == nil {
				params.Log.Debug("message has nothing to import; skipping", zap.String("id", msg.ID))
				continue
			}
			if params.Timeframe.ContainsItem(graph.Item, false) {
				params.Pipeline <- graph
			}
		}
	}
	return nil
}

func (c gatewayChat) graph(msg gatewayMessage, owner timeline.Entity, dirEntry timeline.DirEntry) *timeline.Graph {
	if msg.ID == "" || msg.Timestamp <= 0 || (!msg.FromMe && msg.Sender == nil) {
		return nil
	}

	sender := owner
	if !msg.FromMe {
		sender = msg.Sender.entity()
	}
	item := func(id string) *timeline.Item {
		return &timeline.Item{
			ID:             id,
			Classification: timeline.ClassMessage,
			Timestamp:      time.Unix(msg.Timestamp, 0),
			Owner:          sender,
		}
	}

	graph := &timeline.Graph{Item: item(msg.ID)}
	if msg.Text != "" {
		graph.Item.Content.Data = timeline.StringData(msg.Text)
	}
	if msg.Location != nil {
		graph.Item.Location = timeline.Location{Latitude: &msg.Location.Latitude, Longitude: &msg.Location.Longitude}
	}
	if msg.Media != nil && msg.Media.File != "" {
		name := path.Clean("/" + msg.Media.File)[1:] // never outside of the folder
		content := timeline.ItemData{
			Filename:  msg.Media.Filename,
			MediaType: msg.Media.Type,
			Data: func(_ context.Context) (io.ReadCloser, error) {
				return dirEntry.FS.Open(name)
			},
		}
		if msg.Text == "" {
			graph.Item.Content = content
		} else {
			attachment := item(msg.ID + "-media")
			attachment.Content = content
			graph.ToItem(timeline.RelAttachment, attachment)
		}
	}
	if graph.Item.Content.Data == nil && msg.Location == nil {
		return nil
	}

	meta := timeline.Metadata{}
	if c.Group {
		meta["Group"] = c.Name
	}
	if msg.Forwarded {
		meta["Forwarded"] = true
	}
	meta.Clean()
	graph.Item.Metadata = meta

	// a conversation is made of the messages that have the same people, so
	// everyone in the chat has to be on every message, whoever wrote it
	if !msg.FromMe {
		graph.ToEntity(timeline.RelSent, &owner)
	}
	for _, member := range c.Members {
		if !msg.FromMe && member.ID == msg.Sender.ID {
			continue
		}
		recipient := member.entity()
		graph.ToEntity(timeline.RelSent, &recipient)
	}
	return graph
}

func isGatewayFolder(dirEntry timeline.DirEntry) bool {
	return dirEntry.FileExists(gatewayPath)
}
