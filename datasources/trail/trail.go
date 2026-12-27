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

// Package trail imports the trips recorded in AirTrail (flights) and in
// TrainTrail (train journeys), from the JSON returned by their list APIs.
package trail

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"path"
	"strings"
	"time"

	"github.com/timelinize/timelinize/timeline"
	"go.uber.org/zap"
)

const (
	airTrail   = "airtrail"
	trainTrail = "traintrail"
)

func init() {
	for _, ds := range []timeline.DataSource{
		{
			Name:            airTrail,
			Title:           "AirTrail",
			Icon:            "airtrail.svg",
			Description:     "Flights recorded in AirTrail",
			NewOptions:      func() any { return new(Options) },
			NewFileImporter: func() timeline.FileImporter { return Importer{airTrail} },
		},
		{
			Name:            trainTrail,
			Title:           "TrainTrail",
			Icon:            "traintrail.svg",
			Description:     "Train journeys recorded in TrainTrail",
			NewOptions:      func() any { return new(Options) },
			NewFileImporter: func() timeline.FileImporter { return Importer{trainTrail} },
		},
	} {
		if err := timeline.RegisterDataSource(ds); err != nil {
			timeline.Log.Fatal("registering data source", zap.Error(err))
		}
	}
}

// Options configures the data source.
type Options struct {
	// The ID of the owner entity. REQUIRED if entity is to be related in DB.
	OwnerEntityID uint64 `json:"owner_entity_id"`
}

// Importer imports the trips of one of the supported apps.
type Importer struct{ app string }

// export is the response of /api/flight/list or /api/journey/list.
type export struct {
	Flights  *[]trip `json:"flights"`
	Journeys *[]trip `json:"journeys"`
}

func (e export) trips(app string) *[]trip {
	if app == airTrail {
		return e.Flights
	}
	return e.Journeys
}

type trip struct {
	ID        json.Number `json:"id"`
	From      *stop       `json:"from"`
	To        *stop       `json:"to"`
	Date      string      `json:"date"`
	Departure string      `json:"departure"`
	Arrival   string      `json:"arrival"`
	Note      string      `json:"note"`

	FlightNumber string `json:"flightNumber"`
	Airline      *named `json:"airline"`
	Aircraft     *named `json:"aircraft"`
	AircraftReg  string `json:"aircraftReg"`

	TrainNumber string `json:"trainNumber"`
	Operator    *named `json:"operator"`
	Train       *named `json:"train"`
}

type named struct {
	Name string `json:"name"`
}

func (n *named) String() string {
	if n == nil {
		return ""
	}
	return n.Name
}

type stop struct {
	Name string   `json:"name"`
	IATA string   `json:"iata"`
	Lat  *float64 `json:"lat"`
	Lon  *float64 `json:"lon"`
	TZ   string   `json:"tz"`
}

// at returns t in the time zone of the stop, if known.
func (s *stop) at(t time.Time) time.Time {
	if t.IsZero() || s.TZ == "" {
		return t
	}
	if loc, err := time.LoadLocation(s.TZ); err == nil {
		return t.In(loc)
	}
	return t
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
	key := `"journeys"`
	if imp.app == airTrail {
		key = `"flights"`
	}
	start := make([]byte, 64) //nolint:mnd // the key is one of the first things in the file
	n, err := io.ReadFull(file, start)
	if err != nil && n == 0 {
		return timeline.Recognition{}, nil
	}
	if strings.Contains(string(start[:n]), key) {
		return timeline.Recognition{Confidence: 1}, nil
	}
	return timeline.Recognition{}, nil
}

// FileImport imports the trips from the file.
func (imp Importer) FileImport(ctx context.Context, entry timeline.DirEntry, params timeline.ImportParams) error {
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
		return fmt.Errorf("decoding trips: %w", err)
	}
	trips := data.trips(imp.app)
	if trips == nil {
		return fmt.Errorf("no %s trips in this file", imp.app)
	}
	owner := timeline.Entity{ID: options.OwnerEntityID}

	for _, t := range *trips {
		if err := ctx.Err(); err != nil {
			return err
		}
		graph := t.graph(imp.app, owner)
		if graph == nil {
			params.Log.Warn("trip has no usable date or stops; skipping", zap.String("id", t.ID.String()))
			continue
		}
		if params.Timeframe.ContainsItem(graph.Item, false) {
			params.Pipeline <- graph
		}
	}
	return nil
}

func (t trip) graph(app string, owner timeline.Entity) *timeline.Graph {
	if t.From == nil || t.To == nil {
		return nil
	}
	departure, arrival := t.From.at(parseTime(t.Departure)), t.To.at(parseTime(t.Arrival))
	start := departure
	if start.IsZero() {
		// only the day is known; noon is the least wrong guess
		day, err := time.Parse(time.DateOnly, t.Date)
		if err != nil {
			return nil
		}
		const noon = 12
		start = day.Add(noon * time.Hour)
	}

	carrier, number := t.Operator.String(), t.TrainNumber
	if app == airTrail {
		carrier, number = t.Airline.String(), t.FlightNumber
	}
	title := t.From.Name + " → " + t.To.Name
	if service := strings.TrimSpace(carrier + " " + number); service != "" {
		title += " (" + service + ")"
	}
	if t.Note != "" {
		title += "\n\n" + t.Note
	}

	meta := timeline.Metadata{
		"From":          t.From.Name,
		"To":            t.To.Name,
		"From IATA":     t.From.IATA,
		"To IATA":       t.To.IATA,
		"Carrier":       carrier,
		"Number":        number,
		"Aircraft":      t.Aircraft.String(),
		"Aircraft tail": t.AircraftReg,
		"Train":         t.Train.String(),
	}
	meta.Clean()

	id := t.ID.String()
	graph := &timeline.Graph{Item: &timeline.Item{
		ID:             id,
		Classification: timeline.ClassCollection,
		Timestamp:      start,
		Timespan:       arrival,
		Owner:          owner,
		Content: timeline.ItemData{
			Data:      timeline.StringData(title),
			MediaType: "text/markdown",
		},
		Metadata: meta,
	}}
	addStop(graph, t.From, start, owner, id, "departure")
	if !arrival.IsZero() {
		addStop(graph, t.To, arrival, owner, id, "arrival")
	}
	return graph
}

func addStop(graph *timeline.Graph, s *stop, when time.Time, owner timeline.Entity, id, kind string) {
	if s.Lat == nil || s.Lon == nil {
		return
	}
	graph.ToItemWithValue(timeline.RelInCollection, &timeline.Item{
		ID:             id + "-" + kind,
		Classification: timeline.ClassLocation,
		Location:       timeline.Location{Latitude: s.Lat, Longitude: s.Lon},
		Timestamp:      when,
		Owner:          owner,
	}, kind)
	graph.ToEntity(timeline.RelVisit, &timeline.Entity{
		Type: timeline.EntityPlace,
		Name: s.Name,
		Attributes: []timeline.Attribute{{
			Name:      "coordinate",
			Latitude:  s.Lat,
			Longitude: s.Lon,
			Identity:  true,
		}},
	})
}

func parseTime(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}
	}
	return t
}
