package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/threatwinds/go-sdk/catcher"
	"github.com/utmstack/UTMStack/plugins/o365/config"
	"github.com/utmstack/go-sdk/plugins"
)

type CloudEnvironment string

const (
	GRANTTYPE                                  = "client_credentials"
	endPointLogin                              = "/oauth2/v2.0/token"
	endPointStartSubscription                  = "/activity/feed/subscriptions/start"
	endPointContent                            = "/activity/feed/subscriptions/content"
	DefaultTenant                              = "ce66672c-e36d-4761-a8c8-90058fee1a24"
	apiVersion                                 = "api/v1.0/"
	maxContentListPages                        = 1000
	contentFetchConcurrency                    = 8
	tokenRefreshMargin                         = 5 * time.Minute
	defaultTokenLifetime                       = 50 * time.Minute
	CloudCommercial           CloudEnvironment = "Commercial"
	CloudGCC                  CloudEnvironment = "GCC"
	CloudGCCHigh              CloudEnvironment = "GCCHigh"
	CloudDoD                  CloudEnvironment = "DoD"
)

type CloudConfig struct {
	LoginAuthority     string
	ManagementEndpoint string
	Scope              string
}

func GetCloudConfig(env CloudEnvironment) CloudConfig {
	configs := map[CloudEnvironment]CloudConfig{
		CloudCommercial: {
			LoginAuthority:     "https://login.microsoftonline.com/",
			ManagementEndpoint: "https://manage.office.com/",
			Scope:              "https://manage.office.com/.default",
		},
		CloudGCC: {
			LoginAuthority:     "https://login.microsoftonline.com/",
			ManagementEndpoint: "https://manage-gcc.office.com/",
			Scope:              "https://manage-gcc.office.com/.default",
		},
		CloudGCCHigh: {
			LoginAuthority:     "https://login.microsoftonline.us/",
			ManagementEndpoint: "https://manage.office365.us/",
			Scope:              "https://manage.office365.us/.default",
		},
		CloudDoD: {
			LoginAuthority:     "https://login.microsoftonline.us/",
			ManagementEndpoint: "https://manage.protection.apps.mil/",
			Scope:              "https://manage.protection.apps.mil/.default",
		},
	}

	cfg, exists := configs[env]
	if !exists {
		return configs[CloudCommercial]
	}
	return cfg
}

func main() {
	mode := plugins.GetCfg("plugin_com.utmstack.o365").Env.Mode
	if mode != "manager" {
		return
	}

	go config.StartConfigurationSystem()

	for i := 0; i < 2*runtime.NumCPU(); i++ {
		go plugins.SendLogsFromChannel("com.utmstack.o365")
	}

	watchConfigAndPull()
}

func watchConfigAndPull() {
	time.Sleep(3 * time.Second)

	positions := newWindowPositions(defaultStatePath())
	scheduler := newGroupScheduler(
		context.Background(),
		positions,
		defaultPullInterval,
		defaultCatchUpDelay,
		defaultRetryDelay,
		newGroupPuller,
	)

	if initialConfig := config.GetConfig(); initialConfig != nil && initialConfig.ModuleActive {
		checkConfiguredEnvironments(initialConfig.ModuleGroups)
		scheduler.sync(initialConfig)
	}

	for newConfig := range config.GetConfigUpdateChannel() {
		catcher.Info("Received config update, syncing groups", map[string]any{
			"moduleActive": newConfig != nil && newConfig.ModuleActive,
			"process":      "plugin_com.utmstack.o365",
		})
		if newConfig != nil && newConfig.ModuleActive {
			checkConfiguredEnvironments(newConfig.ModuleGroups)
		}
		scheduler.sync(newConfig)
	}
}

func checkConfiguredEnvironments(groups []*config.ModuleGroup) {
	uniqueAuthorities := make(map[string]CloudEnvironment)

	for _, group := range groups {
		if group == nil {
			continue
		}
		env := getGroupEnvironment(group)
		cloudConfig := GetCloudConfig(env)
		uniqueAuthorities[cloudConfig.LoginAuthority] = env
	}

	for authority, env := range uniqueAuthorities {
		if err := ConnectionChecker(authority); err != nil {
			_ = catcher.Error("External connection failure detected", err, map[string]any{
				"process":     "plugin_com.utmstack.o365",
				"environment": env,
				"authority":   authority,
			})
		}
	}
}

func getGroupEnvironment(group *config.ModuleGroup) CloudEnvironment {
	for _, cnf := range group.ModuleGroupConfigurations {
		if cnf.ConfKey == "office365_cloud_environment" && cnf.ConfValue != "" {
			return CloudEnvironment(cnf.ConfValue)
		}
	}
	return CloudCommercial
}

func newGroupPuller(group *config.ModuleGroup) pullFunc {
	agent := GetOfficeProcessor(group)
	return func(ctx context.Context, startTime, endTime time.Time, grp *config.ModuleGroup) error {
		return agent.PullWindow(ctx, startTime, endTime, func(raw string) {
			plugins.EnqueueLog(&plugins.Log{
				Id:         uuid.New().String(),
				TenantId:   agent.TenantId,
				DataType:   "o365",
				DataSource: grp.GroupName,
				Timestamp:  time.Now().UTC().Format(time.RFC3339Nano),
				Raw:        raw,
			}, "com.utmstack.o365")
		})
	}
}

type OfficeProcessor struct {
	authMu               sync.Mutex
	Credentials          MicrosoftLoginResponse
	tokenExpiry          time.Time
	subscriptionsStarted bool
	GroupName            string
	TenantId             string
	ClientId             string
	ClientSecret         string
	Subscriptions        []string
	CloudEnvironment     CloudEnvironment
	CloudConfig          CloudConfig
}

type MicrosoftLoginResponse struct {
	TokenType   string `json:"token_type,omitempty"`
	Expires     int    `json:"expires_in,omitempty"`
	ExtExpires  int    `json:"ext_expires_in,omitempty"`
	AccessToken string `json:"access_token,omitempty"`
}

type StartSubscriptionResponse struct {
	ContentType string `json:"contentType,omitempty"`
	Status      string `json:"status,omitempty"`
	WebHook     any    `json:"webhook,omitempty"`
	Error       struct {
		Message string `json:"message,omitempty"`
		Code    string `json:"code,omitempty"`
	} `json:"error,omitempty"`
}

type ContentList struct {
	ContentUri        string `json:"contentUri,omitempty"`
	ContentId         string `json:"contentId,omitempty"`
	ContentType       string `json:"contentType,omitempty"`
	ContentCreated    string `json:"contentCreated,omitempty"`
	ContentExpiration string `json:"contentExpiration,omitempty"`
}

type ContentDetailsResponse []map[string]any

func GetOfficeProcessor(group *config.ModuleGroup) *OfficeProcessor {
	offProc := &OfficeProcessor{
		GroupName:        group.GroupName,
		CloudEnvironment: CloudCommercial,
	}

	for _, cnf := range group.ModuleGroupConfigurations {
		switch cnf.ConfKey {
		case "office365_client_id":
			offProc.ClientId = strings.TrimSpace(cnf.ConfValue)
		case "office365_client_secret":
			offProc.ClientSecret = cnf.ConfValue
		case "office365_tenant_id":
			offProc.TenantId = strings.TrimSpace(cnf.ConfValue)
		case "office365_cloud_environment":
			if cnf.ConfValue != "" {
				offProc.CloudEnvironment = CloudEnvironment(strings.TrimSpace(cnf.ConfValue))
			}
		}
	}

	offProc.CloudConfig = GetCloudConfig(offProc.CloudEnvironment)

	offProc.Subscriptions = []string{
		"Audit.AzureActiveDirectory",
		"Audit.Exchange",
		"Audit.General",
		"DLP.All",
		"Audit.SharePoint",
	}

	return offProc
}

func (o *OfficeProcessor) PullWindow(ctx context.Context, startTime, endTime time.Time, emit func(raw string)) error {
	if _, err := o.getAuthHeader(ctx, ""); err != nil {
		return catcher.Error("error getting auth", err, map[string]any{
			"process": "plugin_com.utmstack.o365",
			"group":   o.GroupName,
		})
	}

	if !o.subscriptionsStarted {
		if err := o.StartSubscriptions(ctx); err != nil {
			return catcher.Error("error starting subscriptions", err, map[string]any{
				"process": "plugin_com.utmstack.o365",
				"group":   o.GroupName,
			})
		}
		o.subscriptionsStarted = true
	}

	if err := o.StreamLogs(ctx, startTime, endTime, emit); err != nil {
		return err
	}
	return nil
}

// getAuthHeader returns a valid Authorization header, refreshing proactively
// before token expiry or when a caller reports a 401 for staleHeader.
func (o *OfficeProcessor) getAuthHeader(ctx context.Context, staleHeader string) (string, error) {
	o.authMu.Lock()
	defer o.authMu.Unlock()

	currentHeader := ""
	if o.Credentials.AccessToken != "" {
		tokenType := o.Credentials.TokenType
		if tokenType == "" {
			tokenType = "Bearer"
		}
		currentHeader = fmt.Sprintf("%s %s", tokenType, o.Credentials.AccessToken)
	}

	needsRefresh := currentHeader == "" || time.Now().After(o.tokenExpiry)
	if staleHeader != "" && currentHeader == staleHeader {
		needsRefresh = true
	}

	if !needsRefresh {
		return currentHeader, nil
	}

	if err := o.getAuthLocked(ctx); err != nil {
		return "", err
	}

	tokenType := o.Credentials.TokenType
	if tokenType == "" {
		tokenType = "Bearer"
	}
	return fmt.Sprintf("%s %s", tokenType, o.Credentials.AccessToken), nil
}

func (o *OfficeProcessor) GetAuth(ctx context.Context) error {
	o.authMu.Lock()
	defer o.authMu.Unlock()
	return o.getAuthLocked(ctx)
}

func (o *OfficeProcessor) getAuthLocked(ctx context.Context) error {
	requestUrl := fmt.Sprintf("%s%s%s", o.CloudConfig.LoginAuthority, o.TenantId, endPointLogin)

	data := url.Values{}
	data.Set("grant_type", GRANTTYPE)
	data.Set("client_id", o.ClientId)
	data.Set("client_secret", o.ClientSecret)
	data.Set("scope", o.CloudConfig.Scope)

	headers := map[string]string{
		"Content-Type": "application/x-www-form-urlencoded",
	}

	dataBytes := []byte(data.Encode())

	maxRetries := 3
	retryDelay := contentRetryDelay

	var result MicrosoftLoginResponse
	var respHeaders http.Header
	var err error

	for retry := 0; retry < maxRetries; retry++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		result, respHeaders, _, err = doReqWithHeaders[MicrosoftLoginResponse](ctx, requestUrl, dataBytes, http.MethodPost, headers)
		if err == nil && result.AccessToken != "" {
			o.Credentials = result
			lifetime := defaultTokenLifetime
			if result.Expires > 0 {
				candidate := time.Duration(result.Expires)*time.Second - tokenRefreshMargin
				if candidate > time.Minute {
					lifetime = candidate
				} else {
					lifetime = time.Duration(result.Expires) * time.Second / 2
				}
			}
			o.tokenExpiry = time.Now().Add(lifetime)
			return nil
		}
		if err == nil {
			err = fmt.Errorf("empty access_token in OAuth response")
		}

		_ = catcher.Error("error getting authentication, retrying", err, map[string]any{
			"process":    "plugin_com.utmstack.o365",
			"group":      o.GroupName,
			"retry":      retry + 1,
			"maxRetries": maxRetries,
		})

		if retry < maxRetries-1 {
			if !sleepWithContext(ctx, retryWait(respHeaders, retryDelay)) {
				return ctx.Err()
			}
			retryDelay *= 2
		}
	}

	return catcher.Error("all retries failed when getting authentication", err, map[string]any{
		"process": "plugin_com.utmstack.o365",
		"group":   o.GroupName,
	})
}

func (o *OfficeProcessor) StartSubscriptions(ctx context.Context) error {
	for _, subscription := range o.Subscriptions {
		link := fmt.Sprintf("%s%s%s%s?contentType=%s",
			o.CloudConfig.ManagementEndpoint,
			apiVersion,
			o.TenantId,
			endPointStartSubscription,
			subscription)

		maxRetries := 3
		retryDelay := contentRetryDelay

		var err error
		var respHeaders http.Header
		var status int
		staleAuth := ""

		for retry := 0; retry < maxRetries; retry++ {
			if ctx.Err() != nil {
				return ctx.Err()
			}

			authHeader, authErr := o.getAuthHeader(ctx, staleAuth)
			if authErr != nil {
				return authErr
			}
			staleAuth = ""

			headers := map[string]string{
				"Content-Type":  "application/json",
				"Authorization": authHeader,
			}

			_, respHeaders, status, err = doReqWithHeaders[StartSubscriptionResponse](ctx, link, []byte("{}"), http.MethodPost, headers)
			if err == nil {
				break
			}

			// Microsoft reports an already enabled subscription as HTTP 400.
			if strings.Contains(err.Error(), "subscription is already enabled") {
				err = nil
				break
			}

			if status == http.StatusUnauthorized {
				staleAuth = authHeader
			}

			_ = catcher.Error("error starting subscription, retrying", err, map[string]any{
				"process":      "plugin_com.utmstack.o365",
				"group":        o.GroupName,
				"retry":        retry + 1,
				"maxRetries":   maxRetries,
				"subscription": subscription,
				"status":       status,
			})

			if retry < maxRetries-1 {
				if !sleepWithContext(ctx, retryWait(respHeaders, retryDelay)) {
					return ctx.Err()
				}
				retryDelay *= 2
			}
		}

		if err != nil {
			return catcher.Error("all retries failed when starting subscription", err, map[string]any{
				"process":      "plugin_com.utmstack.o365",
				"group":        o.GroupName,
				"subscription": subscription,
			})
		}
	}

	return nil
}

func (o *OfficeProcessor) GetContentList(ctx context.Context, subscription string, startTime time.Time, endTime time.Time) ([]ContentList, error) {
	link := fmt.Sprintf("%s%s%s%s?startTime=%s&endTime=%s&contentType=%s",
		o.CloudConfig.ManagementEndpoint,
		apiVersion,
		o.TenantId,
		endPointContent,
		startTime.UTC().Format("2006-01-02T15:04:05"),
		endTime.UTC().Format("2006-01-02T15:04:05"),
		subscription)

	contentList := make([]ContentList, 0, 10)

	for page := 0; page < maxContentListPages; page++ {
		entries, respHeaders, err := o.getContentListPage(ctx, link, subscription)
		if err != nil {
			return []ContentList{}, err
		}

		contentList = append(contentList, entries...)

		nextPageUri := respHeaders.Get("NextPageUri")
		if nextPageUri == "" {
			return contentList, nil
		}

		if err := o.validateManagementUri(nextPageUri); err != nil {
			return []ContentList{}, err
		}

		// Followed verbatim: its nextPage parameter is an opaque server-side id.
		link = nextPageUri
	}

	return []ContentList{}, catcher.Error("exceeded the content list page limit", nil, map[string]any{
		"process":      "plugin_com.utmstack.o365",
		"group":        o.GroupName,
		"subscription": subscription,
		"maxPages":     maxContentListPages,
	})
}

func (o *OfficeProcessor) validateManagementUri(rawUri string) error {
	endpoint, err := url.Parse(o.CloudConfig.ManagementEndpoint)
	if err != nil {
		return catcher.Error("cannot parse management endpoint", err, map[string]any{
			"process": "plugin_com.utmstack.o365",
			"group":   o.GroupName,
		})
	}

	target, err := url.Parse(rawUri)
	if err != nil {
		return catcher.Error("cannot parse management URI", err, map[string]any{
			"process": "plugin_com.utmstack.o365",
			"group":   o.GroupName,
		})
	}

	if !strings.EqualFold(target.Scheme, endpoint.Scheme) || !strings.EqualFold(target.Host, endpoint.Host) {
		return catcher.Error("URI does not match the management endpoint", nil, map[string]any{
			"process": "plugin_com.utmstack.o365",
			"group":   o.GroupName,
			"host":    target.Host,
			"scheme":  target.Scheme,
		})
	}

	return nil
}

var contentRetryDelay = 2 * time.Second

func (o *OfficeProcessor) getContentListPage(ctx context.Context, link string, subscription string) ([]ContentList, http.Header, error) {
	maxRetries := 3
	retryDelay := contentRetryDelay

	var respBody []ContentList
	var respHeaders http.Header
	var status int
	var err error
	staleAuth := ""

	for retry := 0; retry < maxRetries; retry++ {
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}

		authHeader, authErr := o.getAuthHeader(ctx, staleAuth)
		if authErr != nil {
			return nil, nil, authErr
		}
		staleAuth = ""

		headers := map[string]string{
			"Content-Type":  "application/json",
			"Authorization": authHeader,
		}

		respBody, respHeaders, status, err = doReqWithHeaders[[]ContentList](ctx, link, nil, http.MethodGet, headers)
		if err == nil && status == http.StatusOK {
			return respBody, respHeaders, nil
		}

		if status == http.StatusUnauthorized {
			staleAuth = authHeader
		}

		_ = catcher.Error("error getting content list, retrying", err, map[string]any{
			"process":      "plugin_com.utmstack.o365",
			"group":        o.GroupName,
			"retry":        retry + 1,
			"maxRetries":   maxRetries,
			"subscription": subscription,
			"status":       status,
		})

		if retry < maxRetries-1 {
			if !sleepWithContext(ctx, retryWait(respHeaders, retryDelay)) {
				return nil, nil, ctx.Err()
			}
			retryDelay *= 2
		}
	}

	return nil, nil, catcher.Error("all retries failed when getting content list", err, map[string]any{
		"process":      "plugin_com.utmstack.o365",
		"group":        o.GroupName,
		"subscription": subscription,
		"status":       status,
	})
}

func (o *OfficeProcessor) GetContentDetails(ctx context.Context, contentUri string) (ContentDetailsResponse, error) {
	if err := o.validateManagementUri(contentUri); err != nil {
		return ContentDetailsResponse{}, err
	}

	maxRetries := 3
	retryDelay := contentRetryDelay

	var respBody ContentDetailsResponse
	var respHeaders http.Header
	var status int
	var err error
	staleAuth := ""

	for retry := 0; retry < maxRetries; retry++ {
		if ctx.Err() != nil {
			return ContentDetailsResponse{}, ctx.Err()
		}

		authHeader, authErr := o.getAuthHeader(ctx, staleAuth)
		if authErr != nil {
			return ContentDetailsResponse{}, authErr
		}
		staleAuth = ""

		headers := map[string]string{
			"Content-Type":  "application/json",
			"Authorization": authHeader,
		}

		respBody, respHeaders, status, err = doReqWithHeaders[ContentDetailsResponse](ctx, contentUri, nil, http.MethodGet, headers)
		if err == nil && status == http.StatusOK {
			return respBody, nil
		}

		if status == http.StatusUnauthorized {
			staleAuth = authHeader
		}

		_ = catcher.Error("error getting content details, retrying", err, map[string]any{
			"process":    "plugin_com.utmstack.o365",
			"group":      o.GroupName,
			"retry":      retry + 1,
			"maxRetries": maxRetries,
			"url":        contentUri,
			"status":     status,
		})

		if retry < maxRetries-1 {
			if !sleepWithContext(ctx, retryWait(respHeaders, retryDelay)) {
				return ContentDetailsResponse{}, ctx.Err()
			}
			retryDelay *= 2
		}
	}

	return ContentDetailsResponse{}, catcher.Error("all retries failed when getting content details", err, map[string]any{
		"process": "plugin_com.utmstack.o365",
		"group":   o.GroupName,
		"url":     contentUri,
		"status":  status,
	})
}

// StreamLogs fetches all subscriptions for [startTime, endTime) using bounded
// concurrent content downloads and streams each event via emit as soon as its
// blob finishes downloading, avoiding large in-memory buffers.
func (o *OfficeProcessor) StreamLogs(ctx context.Context, startTime, endTime time.Time, emit func(raw string)) error {
	var incomplete atomic.Bool
	var collected atomic.Int64

	for _, subscription := range o.Subscriptions {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		contentList, err := o.GetContentList(ctx, subscription, startTime, endTime)
		if err != nil {
			// If a subscription was disabled externally, ensure we re-start on the next attempt.
			o.subscriptionsStarted = false
			_ = catcher.Error("error getting content list", err, map[string]any{
				"process":      "plugin_com.utmstack.o365",
				"group":        o.GroupName,
				"subscription": subscription,
			})
			incomplete.Store(true)
			continue
		}

		if len(contentList) == 0 {
			continue
		}

		workers := contentFetchConcurrency
		if len(contentList) < workers {
			workers = len(contentList)
		}

		jobs := make(chan ContentList, len(contentList))
		for _, entry := range contentList {
			jobs <- entry
		}
		close(jobs)

		var wg sync.WaitGroup
		wg.Add(workers)
		for i := 0; i < workers; i++ {
			go func() {
				defer wg.Done()
				for entry := range jobs {
					if ctx.Err() != nil {
						incomplete.Store(true)
						return
					}
					details, err := o.GetContentDetails(ctx, entry.ContentUri)
					if err != nil {
						_ = catcher.Error("error getting content details", err, map[string]any{
							"process":      "plugin_com.utmstack.o365",
							"group":        o.GroupName,
							"subscription": subscription,
						})
						incomplete.Store(true)
						continue
					}

					for _, detail := range details {
						rawDetail, err := json.Marshal(detail)
						if err != nil {
							_ = catcher.Error("error marshalling content details", err, map[string]any{
								"process": "plugin_com.utmstack.o365",
								"group":   o.GroupName,
							})
							incomplete.Store(true)
							continue
						}
						if emit != nil {
							emit(string(rawDetail))
						}
						collected.Add(1)
					}
				}
			}()
		}
		wg.Wait()
	}

	if ctx.Err() != nil {
		return ctx.Err()
	}

	if incomplete.Load() {
		return catcher.Error("collection incomplete for the requested window", nil, map[string]any{
			"process":   "plugin_com.utmstack.o365",
			"group":     o.GroupName,
			"startTime": startTime.Format(time.RFC3339),
			"endTime":   endTime.Format(time.RFC3339),
			"collected": collected.Load(),
		})
	}

	return nil
}
