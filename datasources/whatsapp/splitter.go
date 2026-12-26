package whatsapp

import (
	"bufio"
	"bytes"
)

var lro = []byte{0xE2, 0x80, 0x8E} // U+200E (LRM)
const (
	splitTwo   = 2
	scanOffset = 4
)

type messageHeader struct {
	HeaderLen int
	HasLRO    bool
	Date      string
	Time      string
	Name      string // empty for WhatsApp's own notices, which have no sender
}

func chatSplit(data []byte, atEOF bool) (advance int, token []byte, err error) {
	// Start a few bytes in to avoid matching a message start at the very beginning of the buffer
	loc := findMessageStart(data, scanOffset)

	if loc == -1 {
		// We have the last message — return it
		if atEOF {
			return 0, data, bufio.ErrFinalToken
		}
		// We need more data to find a whole message
		return 0, nil, nil
	}

	message := data[:loc]
	return len(message), message, nil
}

// findMessageStart returns the index of the next message start at or after offset, or -1 if none.
func findMessageStart(data []byte, offset int) int {
	for i := offset; i < len(data); i++ {
		// Only at the start of a line; otherwise the "2/10/24" in "12/10/24"
		// or a date quoted in someone's message would look like a new message
		if i > 0 && data[i-1] != '\n' {
			continue
		}
		c := data[i]
		if c != '[' && (c < '0' || c > '9') && c != lro[0] {
			continue
		}
		if c == lro[0] && !bytes.HasPrefix(data[i:], lro) {
			continue
		}
		if isMessageStart(data[i:]) {
			return i
		}
	}
	return -1
}

func isMessageStart(b []byte) bool {
	_, ok := parseMessageHeader(b)
	return ok
}

func parseMessageHeader(b []byte) (messageHeader, bool) {
	origLen := len(b)

	var h messageHeader
	if bytes.HasPrefix(b, lro) {
		h.HasLRO = true
		b = b[len(lro):]
	}
	if len(b) == 0 {
		return messageHeader{}, false
	}

	// The header is always on one line, so don't look for it any further
	if eol := bytes.IndexByte(b, '\n'); eol != -1 {
		b = b[:eol]
	}

	// Standard WhatsApp export:
	// [YYYY/MM/DD, HH:MM(:SS)] Name: message
	if b[0] == '[' {
		endBracket := bytes.IndexByte(b, ']')
		if endBracket == -1 {
			return messageHeader{}, false
		}
		header := b[1:endBracket]
		parts := bytes.SplitN(header, []byte(", "), splitTwo)
		if len(parts) != splitTwo || !isDate(parts[0]) || !isTime(parts[1]) {
			return messageHeader{}, false
		}

		nameStart := endBracket + len("] ")
		if nameStart >= len(b) || b[endBracket+1] != ' ' {
			return messageHeader{}, false
		}
		nameEndRel := bytes.Index(b[nameStart:], []byte(": "))
		if nameEndRel <= 0 {
			return messageHeader{}, false
		}
		nameEnd := nameStart + nameEndRel

		h.Date = string(parts[0])
		h.Time = string(parts[1])
		h.Name = string(b[nameStart:nameEnd])

		hLen := nameEnd + len(": ")
		if h.HasLRO {
			hLen += len(lro)
		}
		// sanity
		if hLen > origLen {
			return messageHeader{}, false
		}
		h.HeaderLen = hLen
		return h, true
	}

	// Mobile export variant:
	// DD/MM/YYYY, HH:MM(:SS) - Name: message
	parts := bytes.SplitN(b, []byte(", "), splitTwo)
	if len(parts) != splitTwo || !isDate(parts[0]) {
		return messageHeader{}, false
	}
	dateStr := parts[0]

	parts2 := bytes.SplitN(parts[1], []byte(" - "), splitTwo)
	if len(parts2) != splitTwo || !isTime(parts2[0]) {
		return messageHeader{}, false
	}
	timeStr := parts2[0]
	nameAndMsg := parts2[1]

	h.Date = string(dateStr)
	h.Time = string(timeStr)

	nameEnd := bytes.Index(nameAndMsg, []byte(": "))
	if nameEnd <= 0 {
		// A notice, eg. "12/10/24, 2:42 PM - Rosa left". It starts a new
		// message, so that it isn't taken as more of the previous one
		h.HeaderLen = len(dateStr) + len(", ") + len(timeStr) + len(" - ")
		if h.HasLRO {
			h.HeaderLen += len(lro)
		}
		return h, true
	}

	h.Name = string(nameAndMsg[:nameEnd])

	hLen := len(dateStr) + len(", ") + len(timeStr) + len(" - ") + nameEnd + len(": ")
	if h.HasLRO {
		hLen += len(lro)
	}
	if hLen > origLen {
		return messageHeader{}, false
	}
	h.HeaderLen = hLen
	return h, true
}

func isDate(b []byte) bool {
	_, ok := parseChatDate(b)
	return ok
}

func isTime(b []byte) bool {
	_, ok := parseClock(b)
	return ok
}
