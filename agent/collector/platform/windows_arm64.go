//go:build windows && arm64
// +build windows,arm64

package platform

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/threatwinds/go-sdk/entities"
	"github.com/utmstack/UTMStack/agent/collector/configwatcher"
	"github.com/utmstack/UTMStack/agent/collector/schema"
	"github.com/utmstack/UTMStack/agent/config"
	"github.com/utmstack/UTMStack/agent/utils"
	"github.com/utmstack/go-sdk/v2/plugins"
	"golang.org/x/sys/windows"
)

type Event struct {
	XMLName   xml.Name     `xml:"Event"`
	System    SystemData   `xml:"System"`
	EventData []*EventData `xml:"EventData>Data"`
}

type EventData struct {
	Key   string `xml:"Name,attr"`
	Value string `xml:",chardata"`
}

type ProviderData struct {
	ProviderName string `xml:"Name,attr"`
	ProviderGUID string `xml:"Guid,attr"`
}

type TimeCreatedData struct {
	SystemTime string `xml:"SystemTime,attr"`
}

type CorrelationData struct {
	ActivityID string `xml:"ActivityID,attr"`
}

type ExecutionData struct {
	ProcessID int `xml:"ProcessID,attr"`
	ThreadID  int `xml:"ThreadID,attr"`
}

// SecurityData holds the SID of the security context the event was raised
// in. Windows only populates <Security UserID="..."> for events tied to a
// specific user's session — many System-category events leave it empty.
type SecurityData struct {
	UserID string `xml:"UserID,attr"`
}

type SystemData struct {
	Provider      ProviderData    `xml:"Provider"`
	EventID       int             `xml:"EventID"`
	Version       int             `xml:"Version"`
	Level         int             `xml:"Level"`
	Task          int             `xml:"Task"`
	Opcode        int             `xml:"Opcode"`
	Keywords      string          `xml:"Keywords"`
	TimeCreated   TimeCreatedData `xml:"TimeCreated"`
	EventRecordID int64           `xml:"EventRecordID"`
	Correlation   CorrelationData `xml:"Correlation"`
	Execution     ExecutionData   `xml:"Execution"`
	Channel       string          `xml:"Channel"`
	Computer      string          `xml:"Computer"`
	Security      SecurityData    `xml:"Security"`
}

type EventSubscription struct {
	Channel      string
	Query        string
	Errors       chan error
	winAPIHandle windows.Handle
	bookmark     windows.Handle
	bookmarks    *bookmarkStore
	// events is this channel's own delivery queue (see A5 in
	// GAPS_AND_IMPROVEMENTS.md) — a burst on one Windows Event Log channel
	// (e.g. verbose PowerShell script block logging) fills only its own
	// queue, instead of a single shared one that would also delay events
	// from every other channel (including Security).
	events chan windowsEventEnvelope

	// runCtx is per-subscription, cancelled by Close() so a removed channel's
	// eventWorker and any pending resubscribe stop without touching others.
	// retrying keeps a burst of error callbacks from spawning competing loops.
	retrying bool
	runCtx   context.Context
	cancel   context.CancelFunc

	mu sync.Mutex
}

const (
	EvtSubscribeToFutureEvents     = 1
	EvtSubscribeStartAfterBookmark = 3
	evtSubscribeActionError        = 0
	evtSubscribeActionDeliver      = 1
	evtRenderEventXML              = 1
	evtRenderBookmark              = 2

	// perChannelQueueSize is the buffer size of each channel's own events
	// queue (see EventSubscription.events).
	perChannelQueueSize = 256

	// maxResubscribeAttempts caps the resubscribe loop in scheduleResubscribe.
	// Without it, a channel that stays unavailable (e.g. a client-added channel
	// that does not exist on this host) would retry forever.
	maxResubscribeAttempts = 10
	resubscribeBaseDelay   = 5 * time.Second
	resubscribeMaxDelay    = 5 * time.Minute

	// Coalesces the burst of events an editor emits on save.
	channelReloadDebounce = 1 * time.Second
)

var (
	modwevtapi            = windows.NewLazySystemDLL("wevtapi.dll")
	procEvtSubscribe      = modwevtapi.NewProc("EvtSubscribe")
	procEvtRender         = modwevtapi.NewProc("EvtRender")
	procEvtClose          = modwevtapi.NewProc("EvtClose")
	procEvtCreateBookmark = modwevtapi.NewProc("EvtCreateBookmark")
	procEvtUpdateBookmark = modwevtapi.NewProc("EvtUpdateBookmark")
)

type windowsEventEnvelope struct {
	channel  string
	xml      string
	bookmark string
}

func (evtSub *EventSubscription) Create(initialBookmarkXML string) error {
	evtSub.mu.Lock()
	defer evtSub.mu.Unlock()
	return evtSub.createLocked(initialBookmarkXML)
}

func (evtSub *EventSubscription) createLocked(initialBookmarkXML string) error {
	// Requires evtSub.mu; Go mutexes are not reentrant, so the resubscribe
	// path takes it once and calls this directly. A cancelled runCtx means
	// this subscription was just removed, so it must not be recreated.
	if evtSub.runCtx.Err() != nil {
		return fmt.Errorf("windows_events: subscription is stopped")
	}

	if evtSub.winAPIHandle != 0 {
		return fmt.Errorf("windows_events: subscription has already been created")
	}

	winChannel, err := windows.UTF16PtrFromString(evtSub.Channel)
	if err != nil {
		return fmt.Errorf("windows_events: invalid channel name: %s", err)
	}

	winQuery, err := windows.UTF16PtrFromString(evtSub.Query)
	if err != nil {
		return fmt.Errorf("windows_events: invalid query: %s", err)
	}

	flags := uintptr(EvtSubscribeToFutureEvents)
	var bookmarkArg uintptr
	if initialBookmarkXML != "" {
		if bookmarkXMLPtr, perr := windows.UTF16PtrFromString(initialBookmarkXML); perr == nil {
			if h, _, cerr := procEvtCreateBookmark.Call(uintptr(unsafe.Pointer(bookmarkXMLPtr))); h != 0 {
				evtSub.bookmark = windows.Handle(h)
				bookmarkArg = h
				flags = EvtSubscribeStartAfterBookmark
			} else {
				utils.Logger.ErrorF("windows_events: failed to create bookmark for channel %s, starting from now: %v", evtSub.Channel, cerr)
			}
		} else {
			utils.Logger.ErrorF("windows_events: invalid saved bookmark for channel %s, starting from now: %v", evtSub.Channel, perr)
		}
	}

	if evtSub.bookmark == 0 {
		// No usable saved bookmark: create an empty one so this event's
		// position can still be tracked and saved going forward.
		h, _, cerr := procEvtCreateBookmark.Call(0)
		if h == 0 {
			return fmt.Errorf("windows_events: failed to create bookmark: %v", cerr)
		}
		evtSub.bookmark = windows.Handle(h)
	}

	callback := syscall.NewCallback(evtSub.winAPICallback)

	handle, _, err := procEvtSubscribe.Call(
		0,
		0,
		uintptr(unsafe.Pointer(winChannel)),
		uintptr(unsafe.Pointer(winQuery)),
		bookmarkArg,
		0,
		callback,
		flags,
	)

	if handle == 0 {
		return fmt.Errorf("windows_events: failed to subscribe to events: %v", err)
	}

	evtSub.winAPIHandle = windows.Handle(handle)
	return nil
}

func (evtSub *EventSubscription) Close() error {
	evtSub.mu.Lock()
	defer evtSub.mu.Unlock()
	err := evtSub.closeLocked()
	// Stop this channel's eventWorker and any pending resubscribe; the
	// shared collector context is left alone so other channels keep running.
	evtSub.cancel()
	return err
}

// closeLocked requires evtSub.mu.
func (evtSub *EventSubscription) closeLocked() error {
	if evtSub.winAPIHandle == 0 {
		return fmt.Errorf("windows_events: no active subscription to close")
	}
	ret, _, err := procEvtClose.Call(uintptr(evtSub.winAPIHandle))
	if ret == 0 {
		return fmt.Errorf("windows_events: error closing handle: %s", err)
	}
	evtSub.winAPIHandle = 0

	if evtSub.bookmark != 0 {
		procEvtClose.Call(uintptr(evtSub.bookmark))
		evtSub.bookmark = 0
	}

	return nil
}

// scheduleResubscribe retries a failed subscription with backoff. A burst of
// error callbacks on the same channel reuses the pending loop. It gives up
// after maxResubscribeAttempts, so a permanently unavailable channel does not
// spin; a later reconcile for the same channel can create it again.
func (evtSub *EventSubscription) scheduleResubscribe(cause error) {
	evtSub.mu.Lock()
	if evtSub.retrying {
		evtSub.mu.Unlock()
		return
	}
	evtSub.retrying = true
	_ = evtSub.closeLocked()
	evtSub.mu.Unlock()

	go func(channel string) {
		defer func() {
			evtSub.mu.Lock()
			evtSub.retrying = false
			evtSub.mu.Unlock()
			if r := recover(); r != nil {
				utils.Logger.ErrorF("panic resubscribing to channel %s: %v", channel, r)
			}
		}()

		utils.Logger.LogF(100, "Attempting to resubscribe to channel: %s after error: %v", channel, cause)

		delay := resubscribeBaseDelay
		for attempt := 1; attempt <= maxResubscribeAttempts; attempt++ {
			// Waiting outside the lock keeps teardown from blocking on a backoff.
			select {
			case <-evtSub.runCtx.Done():
				return
			case <-time.After(delay):
			}

			evtSub.mu.Lock()
			if err := evtSub.createLocked(evtSub.bookmarks.get(channel)); err != nil {
				evtSub.mu.Unlock()
				utils.Logger.ErrorF("Retry %d/%d failed for channel %s: %s", attempt, maxResubscribeAttempts, channel, err)
				delay = utils.IncrementReconnectDelay(delay, resubscribeMaxDelay)
				continue
			}
			evtSub.mu.Unlock()
			utils.Logger.LogF(100, "Resubscribed to channel: %s", channel)
			return
		}

		utils.Logger.ErrorF("windows_events: channel %s unavailable after %d attempts, giving up", channel, maxResubscribeAttempts)
	}(evtSub.Channel)
}

func (evtSub *EventSubscription) winAPICallback(action, userContext, event uintptr) uintptr {
	// Runs on a threadpool thread, not a goroutine: a panic here crashes the
	// whole process. Recover so one bad event can't take the agent down.
	defer func() {
		if r := recover(); r != nil {
			utils.Logger.ErrorF("windows_events: panic in callback for %s: %v", evtSub.Channel, r)
		}
	}()
	switch action {
	case evtSubscribeActionError:
		err := fmt.Errorf("windows_events: error in callback, code: %x", uint16(event))
		evtSub.Errors <- err
		evtSub.scheduleResubscribe(err)

	case evtSubscribeActionDeliver:
		utils.Logger.LogF(100, "Received event from channel: %s", evtSub.Channel)
		xmlStr, err := renderHandle(event, evtRenderEventXML)
		if err != nil {
			evtSub.Errors <- fmt.Errorf("render in callback: %v", err)
			break
		}

		bookmarkXML := ""
		if evtSub.bookmark != 0 {
			if ok, _, uerr := procEvtUpdateBookmark.Call(uintptr(evtSub.bookmark), event); ok == 0 {
				utils.Logger.ErrorF("failed to update bookmark for channel %s: %v", evtSub.Channel, uerr)
			} else if rendered, rerr := renderHandle(uintptr(evtSub.bookmark), evtRenderBookmark); rerr == nil {
				bookmarkXML = rendered
			} else {
				utils.Logger.ErrorF("failed to render bookmark for channel %s: %v", evtSub.Channel, rerr)
			}
		}

		select {
		case evtSub.events <- windowsEventEnvelope{channel: evtSub.Channel, xml: xmlStr, bookmark: bookmarkXML}:
		default:
			utils.Logger.ErrorF("events queue full for channel %s: event discarded", evtSub.Channel)
		}
	default:
		evtSub.Errors <- fmt.Errorf("windows_events: unsupported action in callback: %x", uint16(action))
	}
	return 0
}

func renderHandle(h uintptr, flag uintptr) (string, error) {
	bufSize := uint32(4096)
	for {
		space := make([]uint16, bufSize/2)
		used := uint32(0)
		prop := uint32(0)

		ret, _, err := procEvtRender.Call(
			0, h, flag,
			uintptr(bufSize),
			uintptr(unsafe.Pointer(&space[0])),
			uintptr(unsafe.Pointer(&used)),
			uintptr(unsafe.Pointer(&prop)),
		)
		if ret == 0 {
			if err == windows.ERROR_INSUFFICIENT_BUFFER {
				bufSize *= 2
				continue
			}
			return "", err
		}
		return cleanXML(windows.UTF16ToString(space)), nil
	}
}

func cleanXML(xmlStr string) string {
	xmlStr = strings.TrimSpace(xmlStr)
	if idx := strings.Index(xmlStr, "<?xml"); idx > 0 {
		xmlStr = xmlStr[idx:]
	}
	xmlStr = strings.Map(func(r rune) rune {
		if r < 32 && r != '\n' && r != '\r' && r != '\t' {
			return -1
		}
		return r
	}, xmlStr)
	return xmlStr
}

type Windows struct {
	stopChan      chan struct{}
	subscriptions []*EventSubscription
	mu            sync.Mutex
}

var windowsCollector = &Windows{
	stopChan: make(chan struct{}),
}

func GetCollectors() []Collector {
	return []Collector{
		windowsCollector,
	}
}

func (w *Windows) Name() string {
	return "windows-arm64"
}

func (w *Windows) Start(ctx context.Context, enqueue func(*plugins.Log) error) {
	defer func() {
		if r := recover(); r != nil {
			utils.Logger.ErrorF("panic in Windows ARM64 collector: %v", r)
		}
	}()

	bookmarks := loadBookmarkStore()
	go bookmarks.flushLoop(ctx)

	errorsChan := make(chan error, 10)
	go func() {
		defer func() {
			if r := recover(); r != nil {
				utils.Logger.ErrorF("panic in error handler: %v", r)
			}
		}()
		for err := range errorsChan {
			utils.Logger.ErrorF("Subscription error: %s", err)
		}
	}()

	// runCtx is cancelled by Stop() as well as by the caller, so the
	// watcher and any pending resubscribe observe both exit paths.
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		select {
		case <-runCtx.Done():
		case <-w.stopChan:
			cancel()
		}
	}()

	go configwatcher.WatchFile(runCtx, "windows collector", config.WindowsEventChannelsFile,
		channelReloadDebounce, func() { w.reconcile(runCtx, enqueue, errorsChan, bookmarks) })

	utils.Logger.Info("Windows ARM64 collector starting...")
	w.reconcile(runCtx, enqueue, errorsChan, bookmarks)

	// Block until context is cancelled or Stop() is called
	<-runCtx.Done()

	utils.Logger.Info("Windows ARM64 collector stopping...")
	w.mu.Lock()
	for _, sub := range w.subscriptions {
		if err := sub.Close(); err != nil {
			utils.Logger.ErrorF("Error closing subscription for %s: %v", sub.Channel, err)
		}
	}
	w.subscriptions = nil
	w.mu.Unlock()
	utils.Logger.Info("Windows ARM64 collector stopped.")
}

// newEventSubscription wires a fresh subscription into the shared error
// channel and derives a per-subscription context from runCtx so Close() can
// stop just this channel's worker and resubscribe loop.
func newEventSubscription(runCtx context.Context, channel string, errorsChan chan error, bookmarks *bookmarkStore) *EventSubscription {
	ctx, cancel := context.WithCancel(runCtx)
	return &EventSubscription{
		Channel:   channel,
		Query:     "*",
		Errors:    errorsChan,
		bookmarks: bookmarks,
		runCtx:    ctx,
		cancel:    cancel,
		events:    make(chan windowsEventEnvelope, perChannelQueueSize),
	}
}

// reconcile aligns the live subscriptions with the configured channels.
// It is called once from Start and again on every change to the channels
// file, so the same code path adds, removes and keeps subscriptions.
// A malformed file degrades to the current set: an editor save that
// truncates the file briefly is not worth dropping every custom channel.
func (w *Windows) reconcile(runCtx context.Context, enqueue func(*plugins.Log) error, errorsChan chan error, bookmarks *bookmarkStore) {
	channels, skipped, err := schema.ResolveWindowsEventChannels(config.WindowsEventChannelsFile, config.DefaultWindowsEventChannels)
	if err != nil {
		utils.Logger.ErrorF("Error reading custom event channels, keeping current subscriptions: %s", err)
		return
	}
	for _, reason := range skipped {
		utils.Logger.Info("Custom event channel skipped: %s", reason)
	}

	desired := make(map[string]struct{}, len(channels))
	for _, channel := range channels {
		desired[strings.ToLower(channel)] = struct{}{}
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	active := make(map[string]*EventSubscription, len(w.subscriptions))
	kept := w.subscriptions[:0:0]
	for _, sub := range w.subscriptions {
		key := strings.ToLower(sub.Channel)
		if _, wanted := desired[key]; !wanted {
			// Defaults are always in desired, so only client-added channels
			// are removed here.
			utils.Logger.Info("Unsubscribing from removed channel: %s", sub.Channel)
			sub.Close()
			bookmarks.forget(sub.Channel)
			continue
		}
		active[key] = sub
		kept = append(kept, sub)
	}
	w.subscriptions = kept

	for _, channel := range channels {
		key := strings.ToLower(channel)
		if _, running := active[key]; running {
			continue
		}
		sub := newEventSubscription(runCtx, channel, errorsChan, bookmarks)
		if err := sub.Create(bookmarks.get(channel)); err != nil {
			utils.Logger.ErrorF("Error subscribing to channel %s: %s", channel, err)
			continue
		}
		w.subscriptions = append(w.subscriptions, sub)
		go eventWorker(sub.events, sub.runCtx.Done(), enqueue, bookmarks)
		utils.Logger.LogF(100, "Subscribed to channel: %s", channel)
	}
}

func eventWorker(events chan windowsEventEnvelope, done <-chan struct{}, enqueue func(*plugins.Log) error, bookmarks *bookmarkStore) {
	host, err := os.Hostname()
	if err != nil {
		utils.Logger.ErrorF("error getting hostname: %v", err)
		host = "unknown"
	}

	for {
		select {
		case envelope, ok := <-events:
			if !ok {
				return
			}
			processWindowsEvent(envelope, host, enqueue, bookmarks)
		case <-done:
			return
		}
	}
}

func processWindowsEvent(envelope windowsEventEnvelope, host string, enqueue func(*plugins.Log) error, bookmarks *bookmarkStore) {
	defer func() {
		if r := recover(); r != nil {
			utils.Logger.ErrorF("panic in windows eventWorker: %v", r)
		}
	}()
	ev := new(Event)
	if err := xml.Unmarshal([]byte(envelope.xml), ev); err != nil {
		utils.Logger.ErrorF("unmarshal error: %v", err)
		return
	}

	eventJSON, err := convertEventToJSON(ev)
	if err != nil {
		utils.Logger.ErrorF("toJSON error: %v", err)
		return
	}

	validatedLog, _, err := entities.ValidateString(eventJSON, false)
	if err != nil {
		utils.Logger.LogF(100, "validation error: %s: %v", eventJSON, err)
		return
	}

	if err := enqueue(&plugins.Log{
		DataSource: host,
		DataType:   string(config.DataTypeWindowsAgent),
		Raw:        validatedLog,
	}); err != nil {
		utils.Logger.ErrorF("failed to persist windows event from channel %s, not advancing bookmark: %v", envelope.channel, err)
		return
	}

	if envelope.bookmark != "" {
		bookmarks.set(envelope.channel, envelope.bookmark)
	}
}

func convertEventToJSON(event *Event) (string, error) {
	eventMap := map[string]interface{}{
		"timestamp":     event.System.TimeCreated.SystemTime,
		"provider_name": event.System.Provider.ProviderName,
		"provider_guid": event.System.Provider.ProviderGUID,
		"eventCode":     event.System.EventID,
		"version":       event.System.Version,
		"level":         event.System.Level,
		"task":          event.System.Task,
		"opcode":        event.System.Opcode,
		"keywords":      event.System.Keywords,
		"timeCreated":   event.System.TimeCreated.SystemTime,
		"recordId":      event.System.EventRecordID,
		"correlation":   event.System.Correlation,
		"execution":     event.System.Execution,
		"channel":       event.System.Channel,
		"computer":      event.System.Computer,
		"data":          make(map[string]interface{}),
	}

	if event.System.Security.UserID != "" {
		eventMap["userId"] = event.System.Security.UserID
	}

	dataMap := eventMap["data"].(map[string]interface{})
	for _, data := range event.EventData {
		if strings.HasPrefix(data.Value, "0x") {
			if val, err := strconv.ParseInt(data.Value[2:], 16, 64); err == nil {
				dataMap[data.Key] = val
				continue
			}
		}
		if data.Key != "" {
			value := strings.TrimSpace(data.Value)
			if value != "" {
				dataMap[data.Key] = value
			}
		}
	}

	jsonBytes, err := json.Marshal(eventMap)
	if err != nil {
		return "", err
	}
	return string(jsonBytes), nil
}

func (w *Windows) Install() error {
	return nil
}

func (w *Windows) Uninstall() error {
	return nil
}

func (w *Windows) Stop() {
	select {
	case w.stopChan <- struct{}{}:
	default:
		// Already stopped or not started
	}
}
