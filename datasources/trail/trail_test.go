package trail

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/timelinize/timelinize/timeline"
)

func TestTripGraph(t *testing.T) {
	const input = `{"journeys":[
		{"id":7,"date":"2026-10-17","departure":"2026-10-17T06:10:00.000Z","arrival":"2026-10-17T07:15:00.000Z","trainNumber":"9512",
		 "operator":{"name":"Trenitalia"},
		 "from":{"name":"Paris Gare de Lyon","lat":48.8443,"lon":2.3744,"tz":"Europe/Paris"},
		 "to":{"name":"Lyon Part-Dieu","lat":45.7606,"lon":4.8601,"tz":"Europe/Paris"}},
		{"id":8,"date":"2026-08-08","from":{"name":"A"},"to":{"name":"B"}},
		{"id":9,"date":"2026","from":{"name":"A"},"to":{"name":"B"}}]}`
	var data export
	if err := json.Unmarshal([]byte(input), &data); err != nil {
		t.Fatal(err)
	}
	if data.trips(airTrail) != nil {
		t.Error("journeys must not be taken for flights")
	}
	trips := *data.trips(trainTrail)

	g := trips[0].graph(trainTrail, timeline.Entity{ID: 1})
	if g.Item.ID != "7" || g.Item.Timestamp.Hour() != 8 || g.Item.Timespan.Hour() != 9 {
		t.Errorf("unexpected item: %s %s %s", g.Item.ID, g.Item.Timestamp, g.Item.Timespan)
	}
	if g.Item.Metadata["Carrier"] != "Trenitalia" || g.Item.Metadata["Number"] != "9512" {
		t.Errorf("unexpected metadata: %v", g.Item.Metadata)
	}
	if len(g.Edges) != 4 { // two locations and two places
		t.Errorf("expected 4 edges, got %d", len(g.Edges))
	}

	g = trips[1].graph(trainTrail, timeline.Entity{})
	if want := time.Date(2026, 8, 8, 12, 0, 0, 0, time.UTC); !g.Item.Timestamp.Equal(want) {
		t.Errorf("expected %s, got %s", want, g.Item.Timestamp)
	}
	if len(g.Edges) != 0 {
		t.Errorf("stops without coordinates should have no edges, got %d", len(g.Edges))
	}

	if g = trips[2].graph(trainTrail, timeline.Entity{}); g != nil {
		t.Error("a trip without a usable date should be skipped")
	}
}
