package timeline

import (
	"runtime"
	"testing"
)

func TestDefaultPhoneRegion(t *testing.T) {
	for _, tc := range []struct {
		lang, expect string
	}{
		{lang: "en_US.UTF-8", expect: "US"},
		{lang: "en_GB.UTF-8", expect: "GB"},
		{lang: "en_GB", expect: "GB"},
		{lang: "de_DE@euro", expect: "DE"},
		{lang: "de_AT.UTF-8@euro", expect: "AT"},
		{lang: "C.UTF-8", expect: "US"},
		{lang: "en_XX.UTF-8", expect: "US"},
	} {
		t.Setenv("LANG", tc.lang)
		if actual := DefaultPhoneRegion(t.Context()); actual != tc.expect {
			t.Errorf("LANG=%s: expected region %s, got %s", tc.lang, tc.expect, actual)
		}
	}

	if runtime.GOOS != "windows" {
		t.Setenv("LANG", "")
		if actual := DefaultPhoneRegion(t.Context()); actual != "US" {
			t.Errorf("no locale: expected region US, got %s", actual)
		}
	}
}

func TestNormalizePhoneNumberAttribute(t *testing.T) {
	t.Setenv("LANG", "en_US.UTF-8")

	for _, tc := range []struct {
		input, expect string
	}{
		{input: "303-555-0123", expect: "+13035550123"},
		{input: "GB:07721111111", expect: "+447721111111"},
		{input: "GB:+447721111111", expect: "+447721111111"},
		{input: "GB:+1 303 555 0123", expect: "+13035550123"},
		{input: "GB:unknown", expect: "unknown"},
		{input: "home:unknown", expect: "home:unknown"},
	} {
		attr := normalizeAttribute(t.Context(), Attribute{Name: AttributePhoneNumber, Value: tc.input})
		if attr.Value != tc.expect {
			t.Errorf("%s: expected %s, got %v", tc.input, tc.expect, attr.Value)
		}
	}
}
