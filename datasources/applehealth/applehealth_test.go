package applehealth

import (
	"encoding/json"
	"testing"

	"github.com/timelinize/timelinize/timeline"
)

func TestWorkouts(t *testing.T) {
	const input = `{"workouts":[
		{"activity":"Running","start":"2026-10-17T18:05:00+02:00","end":"2026-10-17T18:47:00+02:00","minutes":42,"km":7.31,"kcal":410,"source":"Watch","details":{"Heart rate":"152 bpm","Type":"other"}},
		{"activity":"Yoga","start":"2026-10-18T07:00:00+02:00","end":"2026-10-18T07:30:00+02:00","minutes":30}]}`
	var data export
	if err := json.Unmarshal([]byte(input), &data); err != nil {
		t.Fatal(err)
	}
	run := (*data.Workouts)[0].item(timeline.Entity{ID: 1})
	if run.ID != "Running 1792253100" || run.Timestamp.Hour() != 18 || run.Timespan.Sub(run.Timestamp).Minutes() != 42 {
		t.Errorf("unexpected item: %s %s %s", run.ID, run.Timestamp, run.Timespan)
	}
	if run.Metadata["Kilometers"] != 7.31 || run.Metadata["Minutes"] != 42 {
		t.Errorf("unexpected metadata: %v", run.Metadata)
	}
	if run.Metadata["Heart rate"] != "152 bpm" || run.Metadata["Type"] != "workout" {
		t.Errorf("unexpected details: %v", run.Metadata)
	}
	yoga := (*data.Workouts)[1].item(timeline.Entity{ID: 1})
	if _, ok := yoga.Metadata["Kilometers"]; ok {
		t.Error("a workout without a distance should not say it was 0 km")
	}
}
