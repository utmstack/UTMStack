package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const maxRetryAfterWait = 60 * time.Second

var requestClient = &http.Client{
	Timeout: 90 * time.Second,
	Transport: &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		MaxIdleConns:          64,
		MaxIdleConnsPerHost:   32,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
	},
}

// doReqWithHeaders performs an HTTP request using the pooled requestClient,
// honoring context cancellation and returning response headers and HTTP status.
func doReqWithHeaders[T any](ctx context.Context, link string, body []byte, method string, headers map[string]string) (T, http.Header, int, error) {
	var result T

	var payload io.Reader
	if len(body) > 0 {
		payload = bytes.NewReader(body)
	}

	req, err := http.NewRequestWithContext(ctx, method, link, payload)
	if err != nil {
		return result, nil, 0, err
	}

	for key, value := range headers {
		req.Header.Set(key, value)
	}

	resp, err := requestClient.Do(req)
	if err != nil {
		return result, nil, 0, err
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return result, resp.Header, resp.StatusCode, err
	}

	// Same error shape as utils.DoReq, so a failure carries the API's own code.
	if resp.StatusCode >= http.StatusBadRequest {
		return result, resp.Header, resp.StatusCode,
			fmt.Errorf("error response (status=%d): %s", resp.StatusCode, string(respBody))
	}

	if err := json.Unmarshal(respBody, &result); err != nil {
		return result, resp.Header, resp.StatusCode, err
	}

	return result, resp.Header, resp.StatusCode, nil
}

// retryWait parses Retry-After (in integer seconds) when present on throttling
// responses and falls back to the caller's exponential backoff delay.
func retryWait(headers http.Header, fallback time.Duration) time.Duration {
	if headers != nil {
		if raw := strings.TrimSpace(headers.Get("Retry-After")); raw != "" {
			if secs, err := strconv.Atoi(raw); err == nil && secs > 0 {
				wait := time.Duration(secs) * time.Second
				if wait > maxRetryAfterWait {
					return maxRetryAfterWait
				}
				return wait
			}
		}
	}
	return fallback
}

func sleepWithContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
