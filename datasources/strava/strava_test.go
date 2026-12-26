package strava

import (
	"bytes"
	"compress/gzip"
	"testing"
	"testing/fstest"

	"github.com/timelinize/timelinize/timeline"
	"go.uber.org/zap"
)

const testProfile = `Athlete ID,Email Address,First Name,Last Name,Sex,Description,Weight,City,State,Country,Health Consent Status,Date of Health Consent
1,ruth@example.com,Ruth,Ellis,,,,Boulder,Colorado,United States,,
`

// The FIT, corrupted, missing, and file-less activities come before the last good
// one, so that we know the import carries on after each of them (issue #13).
const testActivities = `Activity ID,Activity Name,Filename
101,Plain GPX,activities/101.gpx
102,FIT,activities/102.fit.gz
103,Corrupted GPX,activities/103.gpx
104,Not really compressed,activities/104.gpx.gz
105,Export error,#error#
106,Entered manually,
107,Compressed GPX,activities/107.gpx.gz
`

const testGPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><type>walking</type><trkseg>
<trkpt lat="40.0150" lon="-105.2705"><ele>1655</ele><time>2023-04-01T17:00:00Z</time></trkpt>
<trkpt lat="40.0250" lon="-105.2805"><ele>1660</ele><time>2023-04-01T17:20:00Z</time></trkpt>
</trkseg></trk></gpx>`

func compress(t *testing.T, data string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := gzip.NewWriter(&buf)
	if _, err := w.Write([]byte(data)); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestFileImport(t *testing.T) {
	pipeline := make(chan *timeline.Graph, 100)

	err := new(FileImporter).FileImport(t.Context(), timeline.DirEntry{
		FS: fstest.MapFS{
			"profile.csv":           {Data: []byte(testProfile)},
			"activities.csv":        {Data: []byte(testActivities)},
			"activities/101.gpx":    {Data: []byte(testGPX)},
			"activities/102.fit.gz": {Data: compress(t, "\x0e\x20.FIT")},
			"activities/103.gpx":    {Data: []byte("\x0e\x20.FIT")},
			"activities/104.gpx.gz": {Data: []byte(testGPX)},
			"activities/107.gpx.gz": {Data: compress(t, testGPX)},
		},
		Filename: ".",
	}, timeline.ImportParams{
		Pipeline:          pipeline,
		Log:               zap.NewNop(),
		DataSourceOptions: new(Options),
	})
	if err != nil {
		t.Fatalf("expected import to succeed, got: %v", err)
	}
	close(pipeline)

	points := make(map[string]int) // activity ID to number of points
	for g := range pipeline {
		for _, edge := range g.Edges {
			if edge.To != nil && edge.To.Item != nil {
				points[edge.To.Item.ID]++
			}
		}
	}

	if len(points) != 2 || points["101"] != 2 || points["107"] != 2 {
		t.Errorf("expected 2 points for each of activities 101 and 107, got: %v", points)
	}
}
