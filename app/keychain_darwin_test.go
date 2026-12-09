package app

import "testing"

// Round trip through the real keychain, under a name of its own that the test removes again.
func TestKeychainRoundTrip(t *testing.T) {
	const service, account = "ayaz agent test", "roundtrip"
	t.Cleanup(func() { _ = keychainClear(service, account) })
	if err := keychainSet(service, account, "sk-test_1234.abcd"); err != nil {
		t.Skip("keychain not usable here:", err)
	}
	got, err := keychainGet(service, account)
	if err != nil || got != "sk-test_1234.abcd" {
		t.Fatalf("got %q (%v)", got, err)
	}
	if err := keychainClear(service, account); err != nil {
		t.Fatal(err)
	}
	if _, err := keychainGet(service, account); err == nil {
		t.Fatal("the key must be gone")
	}
	if err := keychainClear(service, account); err != nil {
		t.Fatal("removing a missing key must be fine:", err)
	}
}
