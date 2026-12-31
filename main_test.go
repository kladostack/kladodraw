package main

import "testing"

func TestThePublicAddressIsOnThisMachine(t *testing.T) {
	for address, want := range map[string]string{
		"http://127.0.0.1:9000": "9000", "http://localhost:9000/": "9000", "http://localhost": "80",
		"https://127.0.0.1:9000": "", "http://192.0.2.1:9000": "", "http://drawings.example.com": "",
		"http://127.0.0.1.example.com:9000": "", "http://a@127.0.0.1:9000": "", "http://127.0.0.1:9000/x": "",
		"http://127.0.0.1:x": "", "127.0.0.1:9000": "", "9000": "",
	} {
		got, err := publicPort(address)
		if got != want || (err == nil) != (want != "") {
			t.Errorf("%s: %q, %v", address, got, err)
		}
	}
}
