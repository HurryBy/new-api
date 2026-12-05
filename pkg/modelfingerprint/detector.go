// Package modelfingerprint runs Dubias locally with a pinned, embedded reference bank.
// SDK and data: https://github.com/Ikaleio/dubias/tree/aa45af3b51486be84e43c47a9c1dda806a1caf36
// Copyright (c) 2026 xqy2006, MIT; see data/LICENSE.
package modelfingerprint

import (
	"context"
	"embed"
	"os"
	"path/filepath"
	"sync"

	lmfpd "github.com/Ikaleio/dubias/sdk/go"
)

//go:embed data/*
var data embed.FS

// The upstream SDK accepts local directories. Materialize the embedded files
// only while loading, then remove them. No model replies or keys leave the host.
var Load = sync.OnceValues(func() (*lmfpd.Detector, error) {
	dir, err := os.MkdirTemp("", "new-api-fingerprint-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	for _, name := range []string{"unified_bank.json", "shared_detector.bin"} {
		content, err := data.ReadFile("data/" + name)
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(filepath.Join(dir, name), content, 0o600); err != nil {
			return nil, err
		}
	}
	return lmfpd.Load(context.Background(), lmfpd.LoadOptions{Sources: []string{dir}})
})
