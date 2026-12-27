package tlzapp

import (
	"net/url"
	"testing"
)

// The names have to be the same that nome_copertina gives in sync/sync.py.
func TestCoverName(t *testing.T) {
	for query, expected := range map[string]string{
		"type=track&artist=I+Moli&album=Onde&title=ignored": "a099e2bf75a19aa35890fa744a508b623ecc5877b40bdec17172b956148895d8",
		"type=movie&title=La+Costa&year=2019":               "1eccb8947d8b63cf608a7d0b48e670aa77ea55359fcdab15244f3b9bc8a84ec7",
		"type=episode&show=Il+Faro&year=2024":               "7d01d06ae086fb16199e4a0c1e40cbae01f9312c5e45a6dc36d996b5408f3435",
	} {
		q, err := url.ParseQuery(query)
		if err != nil {
			t.Fatal(err)
		}
		if actual := coverName(q); actual != expected {
			t.Errorf("%s: expected %s, got %s", query, expected, actual)
		}
	}
}
