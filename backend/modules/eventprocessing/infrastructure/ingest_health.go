package infrastructure

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

// The bucket and key the event processor publishes the state of the ingestion queue under.
const (
	ingestHealthBucket = "ingest-health"
	ingestHealthKey    = "queue"
)

// IngestHealth is the state of the ingestion queue: how long logs wait before they are processed and how many
// were discarded because it was full.
type IngestHealth struct {
	Available        bool       `json:"available"`
	DiscardedTotal   int64      `json:"discardedTotal"`
	DiscardedLast24h int64      `json:"discardedLast24h"`
	LastDiscardAt    *time.Time `json:"lastDiscardAt,omitempty"`
	Pending          uint64     `json:"pending"`
	Bytes            uint64     `json:"bytes"`
	MaxBytes         int64      `json:"maxBytes"`
	OldestAgeSeconds int64      `json:"oldestAgeSeconds"`
	ConsumerStalled  bool       `json:"consumerStalled,omitempty"`
	ConsumerResets   int64      `json:"consumerResets,omitempty"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

// IngestHealthReader reads IngestHealth from NATS. It connects when first asked and keeps the connection, so the
// backend does not depend on NATS to start.
type IngestHealthReader struct {
	url string

	mu sync.Mutex
	nc *nats.Conn
	kv jetstream.KeyValue
}

func NewIngestHealthReader(natsURL string) *IngestHealthReader {
	return &IngestHealthReader{url: natsURL}
}

func (r *IngestHealthReader) bucket(ctx context.Context) (jetstream.KeyValue, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.kv != nil {
		return r.kv, nil
	}
	if r.url == "" {
		return nil, errors.New("NATS_URL is not set")
	}

	if r.nc == nil {
		nc, err := nats.Connect(r.url, nats.MaxReconnects(-1), nats.Name("backend-ingest-health"), nats.Timeout(3*time.Second))
		if err != nil {
			return nil, err
		}
		r.nc = nc
	}

	js, err := jetstream.New(r.nc)
	if err != nil {
		return nil, err
	}
	kv, err := js.KeyValue(ctx, ingestHealthBucket)
	if err != nil {
		return nil, err
	}
	r.kv = kv

	return kv, nil
}

// Read returns the published state. Before the event processor has published anything it is not an error: the
// answer is simply not available.
func (r *IngestHealthReader) Read(ctx context.Context) (IngestHealth, error) {
	kv, err := r.bucket(ctx)
	if err != nil {
		if errors.Is(err, jetstream.ErrBucketNotFound) {
			return IngestHealth{}, nil
		}
		return IngestHealth{}, err
	}

	entry, err := kv.Get(ctx, ingestHealthKey)
	if err != nil {
		if errors.Is(err, jetstream.ErrKeyNotFound) {
			return IngestHealth{}, nil
		}
		return IngestHealth{}, err
	}

	var h IngestHealth
	if err := json.Unmarshal(entry.Value(), &h); err != nil {
		return IngestHealth{}, err
	}
	h.Available = true

	return h, nil
}
