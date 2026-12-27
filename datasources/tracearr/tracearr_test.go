package tracearr

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/timelinize/timelinize/timeline"
)

func TestPlays(t *testing.T) {
	const input = `{"plays":[
		{"id":"a","mediaType":"episode","mediaTitle":"Pilota","showTitle":"Il Faro","seasonNumber":0,"episodeNumber":3,"year":2024,
		 "durationMs":2700000,"startedAt":"2026-10-17T20:00:00.000Z","stoppedAt":"2026-10-17T20:50:00.000Z","watched":true,"artistName":null},
		{"id":"b","mediaType":"movie","mediaTitle":"La Costa","year":2019,"startedAt":"2026-10-17T20:00:00.000Z","stoppedAt":"2026-10-20T20:50:00.000Z"},
		{"id":"c","mediaType":"track","mediaTitle":"Onda","artistName":"I Moli","startedAt":"2026-10-17T20:00:00.000Z","stoppedAt":null},
		{"id":"d","mediaType":"movie","mediaTitle":"Senza data","startedAt":null}]}`
	var data export
	if err := json.Unmarshal([]byte(input), &data); err != nil {
		t.Fatal(err)
	}
	plays := *data.Plays
	for i, want := range []string{"Il Faro · 0x03 · Pilota", "La Costa (2019)", "I Moli – Onda"} {
		if got := plays[i].title(); got != want {
			t.Errorf("expected %q, got %q", want, got)
		}
	}

	start := time.Date(2026, 10, 17, 20, 0, 0, 0, time.UTC)
	item := plays[0].item(timeline.Entity{ID: 1})
	if item.ID != "a" || !item.Timestamp.Equal(start) || !item.Timespan.Equal(start.Add(50*time.Minute)) {
		t.Errorf("unexpected item: %s %s %s", item.ID, item.Timestamp, item.Timespan)
	}
	if item.Metadata["Minutes watched"] != 45 || item.Metadata["Episode"] != 3 {
		t.Errorf("unexpected metadata: %v", item.Metadata)
	}
	if item = plays[1].item(timeline.Entity{}); !item.Timespan.IsZero() {
		t.Error("a play resumed days later should have no end")
	}
	if item = plays[3].item(timeline.Entity{}); item != nil {
		t.Error("a play without a date should be skipped")
	}
}
