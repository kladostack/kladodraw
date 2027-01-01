package config

import (
	"encoding/json"

	"github.com/kladostack/kladodraw/internal/atomicfile"
)

// runningFile tells another start of the app where this one answers. It holds no
// token, because that would be a secret on the disk.
const runningFile = "running.json"

type running struct {
	Port int `json:"port"`
	// Next is the build that wants to take over from the copy on this port.
	Next string `json:"next,omitempty"`
}

// Running returns the port of the copy that runs, or 0. It can be out of date.
func (d *Dir) Running() int { return d.running().Port }

// Next returns the build that asked to take over, or "". Only a program that can
// write the settings of this user can ask.
func (d *Dir) Next() string { return d.running().Next }

func (d *Dir) running() running {
	var now running
	data, err := d.root.ReadFile(runningFile)
	if err != nil || json.Unmarshal(data, &now) != nil || now.Port < 1 || now.Port > 65535 {
		return running{}
	}
	return now
}

func (d *Dir) SaveRunning(port int) error { return d.saveRunning(running{Port: port}) }

// AskToReplace lets the copy on this port know that the request is genuine.
func (d *Dir) AskToReplace(port int, build string) error {
	return d.saveRunning(running{Port: port, Next: build})
}

func (d *Dir) saveRunning(now running) error {
	data, err := json.Marshal(now)
	if err != nil {
		return err
	}
	return atomicfile.Replace(d.root, runningFile, data, 0o600)
}

// RemoveRunning leaves the entry of another copy alone.
func (d *Dir) RemoveRunning(port int) {
	if d.Running() == port {
		_ = d.root.Remove(runningFile)
	}
}
