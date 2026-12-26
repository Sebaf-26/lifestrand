package whatsapp

import (
	"bytes"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	// YYYY-MM-DD, with any of the separators WhatsApp uses.
	yearFirstDate = regexp.MustCompile(`^(\d{4})([-/.])(\d{2})([-/.])(\d{2})$`)

	// 31.12.2024, 31/12/24, 12/31/24 or 1/5/24.
	yearLastDate = regexp.MustCompile(`^(\d{1,2})([-/.])(\d{1,2})([-/.])(\d{4}|\d{2})$`)

	// 14:42, 14:42:10, 2:42 PM or 2:42:10 p.m., where the space before AM/PM may
	// be a non-breaking one. Without AM/PM, the hour always has two digits.
	clock24 = regexp.MustCompile(`^(\d{2}):(\d{2})(?::(\d{2}))?$`)
	clock12 = regexp.MustCompile(`^(\d{1,2}):(\d{2})(?::(\d{2}))?[ \x{00A0}\x{202F}]?([AaPp])\.?[ \x{00A0}\x{202F}]?[Mm]\.?$`)
)

// chatDate is a date as written in an export. When the year is last and the
// separator is a slash, first and second can each be the day or the month:
// US phones write MM/DD/YY, most others DD/MM/YY. Nothing in a single line
// says which, so that is settled for the whole chat by isMonthFirst.
type chatDate struct {
	year          int
	first, second int // in written order; month and day when the year is first
	yearFirst     bool
	shortYear     bool
	padded        bool // has a number with a leading zero, which US exports never do
	ambiguous     bool // day and month could be in either order, going by the separator
}

func parseChatDate(b []byte) (chatDate, bool) {
	if m := yearFirstDate.FindSubmatch(b); m != nil && bytes.Equal(m[2], m[4]) {
		d := chatDate{year: atoi(m[1]), first: atoi(m[3]), second: atoi(m[5]), yearFirst: true}
		return d, d.validAs(true)
	}

	m := yearLastDate.FindSubmatch(b)
	if m == nil || !bytes.Equal(m[2], m[4]) {
		return chatDate{}, false
	}
	d := chatDate{
		first:     atoi(m[1]),
		second:    atoi(m[3]),
		year:      atoi(m[5]),
		shortYear: len(m[5]) == len("06"),
		padded:    m[1][0] == '0' || m[3][0] == '0',
		ambiguous: m[2][0] == '/',
	}
	if d.shortYear {
		// same pivot as Go's "06" layout token
		const pivot, century19, century20 = 69, 1900, 2000
		if d.year >= pivot {
			d.year += century19
		} else {
			d.year += century20
		}
	}
	return d, d.validAs(false) || (d.ambiguous && d.validAs(true))
}

// validAs reports whether the date exists when read in the given order.
func (d chatDate) validAs(monthFirst bool) bool {
	month, day := d.monthDay(monthFirst)
	t := time.Date(d.year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	return d.year > 0 && int(t.Month()) == month && t.Day() == day
}

func (d chatDate) monthDay(monthFirst bool) (month, day int) {
	if monthFirst {
		return d.first, d.second
	}
	return d.second, d.first
}

// parseClock returns the time of day as an offset from midnight.
func parseClock(b []byte) (time.Duration, bool) {
	m := clock24.FindSubmatch(b)
	twelveHour := m == nil
	if twelveHour {
		if m = clock12.FindSubmatch(b); m == nil {
			return 0, false
		}
	}

	hour, minute, second := atoi(m[1]), atoi(m[2]), atoi(m[3])
	const noon, hours, minutes = 12, 24, 60
	if twelveHour {
		if hour < 1 || hour > noon {
			return 0, false
		}
		hour %= noon
		if m[4][0] == 'P' || m[4][0] == 'p' {
			hour += noon
		}
	}
	if hour >= hours || minute >= minutes || second >= minutes {
		return 0, false
	}
	return time.Duration(hour)*time.Hour + time.Duration(minute)*time.Minute + time.Duration(second)*time.Second, true
}

// isMonthFirst works out whether a chat's slash dates are MM/DD or DD/MM. The
// headers must be in the order they appear in the export.
func isMonthFirst(headers []messageHeader) bool {
	var onlyMonthFirst, onlyDayFirst int   // dates that exist in just one of the orders
	var monthBackwards, dayBackwards int   // times the chat would jump back in time
	var prevMonthFirst, prevDayFirst int64 // previous message, read each way
	var shortYear, padded bool

	for _, h := range headers {
		d, ok := parseChatDate([]byte(h.Date))
		if !ok || !d.ambiguous {
			continue
		}
		shortYear = shortYear || d.shortYear
		padded = padded || d.padded

		asMonthFirst, asDayFirst := d.validAs(true), d.validAs(false)
		switch {
		case !asDayFirst:
			onlyMonthFirst++
		case !asMonthFirst:
			onlyDayFirst++
		default:
			clock, _ := parseClock([]byte(h.Time))
			m, dd := d.at(true, clock).Unix(), d.at(false, clock).Unix()
			if m < prevMonthFirst {
				monthBackwards++
			}
			if dd < prevDayFirst {
				dayBackwards++
			}
			prevMonthFirst, prevDayFirst = m, dd
		}
	}

	if onlyMonthFirst != onlyDayFirst {
		return onlyMonthFirst > onlyDayFirst
	}
	// Messages are exported oldest first, so the right order rarely goes backwards
	if monthBackwards != dayBackwards {
		return monthBackwards < dayBackwards
	}
	// Nothing in the chat decides it (eg. it spans a single day). US exports have a
	// two-digit year and no leading zeros; anything else is more likely day-first.
	return shortYear && !padded
}

func (d chatDate) at(monthFirst bool, clock time.Duration) time.Time {
	month, day := d.monthDay(monthFirst)
	return time.Date(d.year, time.Month(month), day, 0, 0, 0, 0, time.UTC).Add(clock)
}

// parseTime converts a header's date and time. monthFirst only affects dates
// that could be read either way.
func parseTime(dateStr, timeStr string, monthFirst bool) (time.Time, error) {
	d, dateOK := parseChatDate([]byte(dateStr))
	clock, timeOK := parseClock([]byte(timeStr))
	if !dateOK || !timeOK {
		return time.Time{}, fmt.Errorf("unable to convert '%s %s' into a time", dateStr, strings.ToValidUTF8(timeStr, ""))
	}
	switch {
	case d.yearFirst:
		monthFirst = true
	case !d.ambiguous:
		monthFirst = false
	case !d.validAs(monthFirst):
		// a stray date in the other order, eg. a line pasted from another chat
		monthFirst = !monthFirst
	}
	return d.at(monthFirst, clock), nil
}

// atoi is for digits already matched by a pattern; a missing optional group is 0.
func atoi(b []byte) int {
	n, _ := strconv.Atoi(string(b))
	return n
}
