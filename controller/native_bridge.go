package controller

import (
	"bytes"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/redact_setting"
	hosttypes "github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

// The native bridge is the private loopback API through which the Rust relay
// core reads the configuration Go owns (effective pricing, groups, switches)
// and hands back the rare upstream-error and low-balance decisions that stay in
// Go. The request path itself never calls it. Without NEW_API_NATIVE_SECRET
// the routes are not registered at all.
const nativeBridgeSecretHeader = "X-Newapi-Native-Secret"

// NativeBridgeSecret returns the configured shared secret, or "" when the
// bridge is disabled. A short secret disables the bridge rather than weakening it.
func NativeBridgeSecret() string {
	secret := os.Getenv("NEW_API_NATIVE_SECRET")
	if len(secret) < 32 || len(secret) > 1024 {
		return ""
	}
	return secret
}

// NativeBridgeAuth admits only loopback peers presenting the shared secret.
// The peer address comes from the socket, never from forwarding headers, and
// the secret is compared in constant time and never logged.
func NativeBridgeAuth(secret string) gin.HandlerFunc {
	return func(c *gin.Context) {
		host, _, err := net.SplitHostPort(c.Request.RemoteAddr)
		ip := net.ParseIP(host)
		presented := c.GetHeader(nativeBridgeSecretHeader)
		if err != nil || ip == nil || !ip.IsLoopback() || subtle.ConstantTimeCompare([]byte(presented), []byte(secret)) != 1 {
			logger.LogWarn(c, "native bridge request rejected")
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		c.Next()
	}
}

type nativeBridgeModel struct {
	BillingModel         string            `json:"billing_model"`
	Tiered               bool              `json:"tiered"`
	PriceError           string            `json:"price_error,omitempty"`
	UsePrice             bool              `json:"use_price"`
	ModelPrice           float64           `json:"model_price"`
	ModelRatio           float64           `json:"model_ratio"`
	CompletionRatio      float64           `json:"completion_ratio"`
	CacheRatio           float64           `json:"cache_ratio"`
	CacheCreationRatio   float64           `json:"cache_creation_ratio"`
	CacheCreation5mRatio float64           `json:"cache_creation_5m_ratio"`
	CacheCreation1hRatio float64           `json:"cache_creation_1h_ratio"`
	ImageRatio           float64           `json:"image_ratio"`
	AudioRatio           float64           `json:"audio_ratio"`
	AudioCompletionRatio float64           `json:"audio_completion_ratio"`
	HasAudioRatio        bool              `json:"has_audio_ratio"`
	ClaudeMaxTokens      int               `json:"claude_default_max_tokens"`
	ClaudeHeaders        map[string]string `json:"claude_headers,omitempty"`
	GeminiVersion        string            `json:"gemini_version"`
	SearchPreviewPrice   float64           `json:"search_preview_price"`
	// GeminiAudioInputPrice is the separate audio-input price per million
	// tokens; a non-zero value changes settlement when audio tokens appear.
	GeminiAudioInputPrice float64 `json:"gemini_audio_input_price"`
}

type nativeBridgeRoute struct {
	ChannelID        int    `json:"channel_id"`
	Model            string `json:"model"`
	ChatViaResponses bool   `json:"chat_via_responses"`
	ResponsesViaChat bool   `json:"responses_via_chat"`
}

// GetNativeBridgeSnapshot returns the configuration the native relay needs.
// Pricing is computed by the same helpers the Go relay calls, so the native
// core never re-implements a ratio table or its built-in defaults.
func GetNativeBridgeSnapshot(c *gin.Context) {
	now := time.Now()
	abilities, err := model.GetAllEnableAbilityWithChannels()
	if err != nil {
		c.AbortWithStatus(http.StatusServiceUnavailable)
		return
	}
	models := make(map[string]nativeBridgeModel)
	routes := make([]nativeBridgeRoute, 0, len(abilities))
	seenRoutes := make(map[string]struct{}, len(abilities))
	for _, ability := range abilities {
		if _, ok := models[ability.Model]; !ok {
			models[ability.Model] = nativeBridgeModelPricing(ability.Model)
		}
		key := ability.Model + "\x00" + strconv.Itoa(ability.ChannelId)
		if _, ok := seenRoutes[key]; ok {
			continue
		}
		seenRoutes[key] = struct{}{}
		chatViaResponses := service.ShouldChatCompletionsUseResponsesGlobal(ability.ChannelId, ability.ChannelType, ability.Model)
		responsesViaChat := service.ShouldResponsesUseChatCompletionsGlobal(ability.ChannelId, ability.ChannelType, ability.Model)
		if chatViaResponses || responsesViaChat {
			routes = append(routes, nativeBridgeRoute{ChannelID: ability.ChannelId, Model: ability.Model, ChatViaResponses: chatViaResponses, ResponsesViaChat: responsesViaChat})
		}
	}

	groupSetting := ratio_setting.GetGroupRatioSetting()
	globalSetting := model_setting.GetGlobalSettings()
	quotaSetting := operation_setting.GetQuotaSetting()
	preConsumeMultiplier, multiplierErr := operation_setting.InputPreConsumeMultiplier()
	overload := common.CheckSystemOverload(common.GetSystemStatus(), common.GetPerformanceMonitorConfig(), now)
	safety := make(map[string]string)
	for _, category := range []string{"HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"} {
		safety[category] = model_setting.GetGeminiSafetySetting(category)
	}

	c.JSON(http.StatusOK, gin.H{
		"version":      1,
		"generated_at": now.Unix(),
		"env": gin.H{
			"count_token":                   constant.CountToken,
			"get_media_token":               constant.GetMediaToken,
			"get_media_token_not_stream":    constant.GetMediaTokenNotStream,
			"force_stream_option":           constant.ForceStreamOption,
			"streaming_timeout":             constant.StreamingTimeout,
			"relay_timeout":                 common.RelayTimeout,
			"relay_response_header_timeout": common.RelayResponseHeaderTimeout,
			"retry_times":                   common.RetryTimes,
			"batch_update_enabled":          common.BatchUpdateEnabled,
			"memory_cache_enabled":          common.MemoryCacheEnabled,
			"redis_enabled":                 common.RedisEnabled,
			"log_consume_enabled":           common.LogConsumeEnabled,
			"data_export_enabled":           common.DataExportEnabled,
			"error_log_enabled":             constant.ErrorLogEnabled,
			"node_name":                     common.NodeName,
			"quota_per_unit":                common.QuotaPerUnit,
			"tls_insecure_skip_verify":      common.TLSInsecureSkipVerify,
			"quota_remind_enabled":          common.QuotaRemindEnabled,
			"quota_remind_threshold":        common.QuotaRemindThreshold,
			"self_use_mode":                 operation_setting.SelfUseModeEnabled,
			"log_database_type":             string(common.LogDatabaseType()),
			"main_database_type":            string(common.MainDatabaseType()),
		},
		"quota": gin.H{
			"trust_quota":                   quotaSetting.TrustQuotaUSD * common.QuotaPerUnit,
			"pre_consume_multiplier":        preConsumeMultiplier,
			"pre_consume_multiplier_valid":  multiplierErr == nil,
			"enable_free_model_pre_consume": quotaSetting.EnableFreeModelPreConsume,
		},
		"groups": gin.H{
			"group_ratio":                ratio_setting.GetGroupRatioCopy(),
			"group_group_ratio":          groupSetting.GroupGroupRatio.ReadAll(),
			"group_special_usable_group": groupSetting.GroupSpecialUsableGroup.ReadAll(),
			"user_usable_groups":         setting.GetUserUsableGroupsCopy(),
			"auto_groups":                setting.GetAutoGroups(),
			"max_token_auto_groups":      setting.GetMaxTokenAutoGroups(),
		},
		"model_names": gin.H{
			"thinking_blacklist":      globalSetting.ThinkingModelBlacklist,
			"effort_tail_model_ids":   globalSetting.EffortTailModelIDs,
			"claude_thinking_adapter": model_setting.GetClaudeSettings().ThinkingAdapterEnabled,
			"gemini_thinking_adapter": model_setting.GetGeminiSettings().ThinkingAdapterEnabled,
		},
		"features": gin.H{
			"model_request_rate_limit": setting.ModelRequestRateLimitEnabled,
			"sensitive_prompt_check":   setting.ShouldCheckPromptSensitive(),
			"channel_affinity":         operation_setting.GetChannelAffinitySetting().Enabled,
			"redact":                   redact_setting.MaskModelNames() || redact_setting.MaskErrorRenders(),
			"pass_through_global":      globalSetting.PassThroughRequestEnabled,
			"perf_metrics":             perf_metrics_setting.GetSetting().Enabled,
			"system_overloaded":        overload != nil,
			"ping_interval_enabled":    operation_setting.GetGeneralSetting().PingIntervalEnabled,
		},
		"gemini": gin.H{
			"safety_settings":                 safety,
			"function_call_thought_signature": model_setting.GetGeminiSettings().FunctionCallThoughtSignatureEnabled,
		},
		"dto_kinds": gin.H{
			"chat":      nativeBridgeJSONKinds(reflect.TypeFor[dto.GeneralOpenAIRequest]()),
			"responses": nativeBridgeJSONKinds(reflect.TypeFor[dto.OpenAIResponsesRequest]()),
			"claude":    nativeBridgeJSONKinds(reflect.TypeFor[dto.ClaudeRequest]()),
			"gemini":    nativeBridgeJSONKinds(reflect.TypeFor[dto.GeminiChatRequest]()),
		},
		"models":              models,
		"routes":              routes,
		"priced_tool_names":   nativeBridgePricedToolNames(models),
		"perf_bucket_seconds": perf_metrics_setting.GetBucketSeconds(),
	})
}

// nativeBridgeModelPricing evaluates the Go price helper once per model. Group
// ratios are applied by the native core, so the helper runs for a group whose
// ratio does not change any field reported here.
func nativeBridgeModelPricing(modelName string) nativeBridgeModel {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	info := &relaycommon.RelayInfo{OriginModelName: modelName, Request: &dto.GeneralOpenAIRequest{}}
	info.UserGroup, info.UsingGroup = "default", "default"
	result := nativeBridgeModel{
		ClaudeMaxTokens: model_setting.GetClaudeSettings().GetDefaultMaxTokens(modelName),
		GeminiVersion:   model_setting.GetGeminiVersionSetting(modelName),
	}
	if headers, ok := model_setting.GetClaudeSettings().HeadersSettings[modelName]; ok && len(headers) > 0 {
		result.ClaudeHeaders = map[string]string{"configured": "true"}
	}
	price, err := helper.ModelPriceHelper(c, info, 0, &types.TokenCountMeta{})
	result.BillingModel = info.GetBillingModelName()
	result.Tiered = billing_setting.GetBillingMode(result.BillingModel) == billing_setting.BillingModeTieredExpr
	if err != nil {
		result.PriceError = err.Error()
		return result
	}
	result.UsePrice = price.UsePrice
	result.ModelPrice = price.ModelPrice
	result.ModelRatio = price.ModelRatio
	result.CompletionRatio = price.CompletionRatio
	result.CacheRatio = price.CacheRatio
	result.CacheCreationRatio = price.CacheCreationRatio
	result.CacheCreation5mRatio = price.CacheCreation5mRatio
	result.CacheCreation1hRatio = price.CacheCreation1hRatio
	result.ImageRatio = price.ImageRatio
	result.AudioRatio = price.AudioRatio
	result.AudioCompletionRatio = price.AudioCompletionRatio
	result.HasAudioRatio = ratio_setting.ContainsAudioRatio(modelName) || ratio_setting.ContainsAudioCompletionRatio(modelName)
	if strings.HasSuffix(result.BillingModel, "search-preview") {
		result.SearchPreviewPrice = operation_setting.GetToolPriceForModel(dto.BuildInToolWebSearchPreview, result.BillingModel)
	}
	result.GeminiAudioInputPrice = operation_setting.GetGeminiInputAudioPricePerMillionTokens(result.BillingModel)
	return result
}

// nativeBridgeKnownToolNames lists the tool names the built-in price seed can
// price. Names an operator configures are read from the option itself.
var nativeBridgeKnownToolNames = []string{
	"web_search", "web_search_preview", "file_search", "google_search", "google_search_grounded_prompt",
	"image_generation", "search_std", "search_pro", "search_pro_sogou", "search_pro_quark",
	"search_strategy_turbo", "search_strategy_max", "search_strategy_agent", "search_strategy_agent_max",
	"bing_web_search", "x_search_posts", "x_search_profiles", "deepseek_search", "deepseek_fetch",
}

// nativeBridgePricedToolNames reports every tool name that carries a price for
// at least one routable model. A request naming such a tool is billed by Go.
func nativeBridgePricedToolNames(models map[string]nativeBridgeModel) []string {
	candidates := make(map[string]struct{}, len(nativeBridgeKnownToolNames))
	for _, name := range nativeBridgeKnownToolNames {
		candidates[name] = struct{}{}
	}
	common.OptionMapRWMutex.RLock()
	configured := common.OptionMap[operation_setting.ToolPriceOptionKey]
	common.OptionMapRWMutex.RUnlock()
	var operatorPrices map[string]float64
	if configured != "" && common.UnmarshalJsonStr(configured, &operatorPrices) == nil {
		for key := range operatorPrices {
			name, _, _ := strings.Cut(key, ":")
			candidates[name] = struct{}{}
		}
	}
	priced := make([]string, 0, len(candidates))
	for name := range candidates {
		for modelName, pricing := range models {
			if operation_setting.GetToolPriceForModel(name, modelName) > 0 || operation_setting.GetToolPriceForModel(name, pricing.BillingModel) > 0 {
				priced = append(priced, name)
				break
			}
		}
	}
	return priced
}

// nativeBridgeJSONKinds reports, for each JSON field of a request DTO, the
// value kind encoding/json accepts for it, so the native core can reject a
// request exactly where the Go decoder would fail.
func nativeBridgeJSONKinds(requestType reflect.Type) map[string]string {
	kinds := make(map[string]string, requestType.NumField())
	for i := range requestType.NumField() {
		field := requestType.Field(i)
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "-" || !field.IsExported() && !field.Anonymous {
			continue
		}
		if field.Anonymous && name == "" {
			embedded := field.Type
			for embedded.Kind() == reflect.Pointer {
				embedded = embedded.Elem()
			}
			if embedded.Kind() == reflect.Struct {
				for key, kind := range nativeBridgeJSONKinds(embedded) {
					if _, exists := kinds[key]; !exists {
						kinds[key] = kind
					}
				}
				continue
			}
		}
		if name == "" {
			name = field.Name
		}
		kinds[name] = nativeBridgeKind(field.Type)
	}
	return kinds
}

func nativeBridgeKind(fieldType reflect.Type) string {
	for fieldType.Kind() == reflect.Pointer {
		fieldType = fieldType.Elem()
	}
	if fieldType == reflect.TypeFor[json.RawMessage]() || reflect.PointerTo(fieldType).Implements(reflect.TypeFor[json.Unmarshaler]()) {
		return "any"
	}
	switch fieldType.Kind() {
	case reflect.String:
		return "string"
	case reflect.Bool:
		return "bool"
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return "int"
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return "uint"
	case reflect.Float32, reflect.Float64:
		return "float"
	case reflect.Slice, reflect.Array:
		return "array"
	case reflect.Map, reflect.Struct:
		return "object"
	default:
		return "any"
	}
}

type nativeBridgeUpstreamError struct {
	RequestID         string                `json:"request_id"`
	Path              string                `json:"path"`
	RelayFormat       string                `json:"relay_format"`
	ClientIP          string                `json:"client_ip"`
	UserID            int                   `json:"user_id"`
	Username          string                `json:"username"`
	UserGroup         string                `json:"user_group"`
	UsingGroup        string                `json:"using_group"`
	TokenID           int                   `json:"token_id"`
	TokenName         string                `json:"token_name"`
	OriginModel       string                `json:"origin_model"`
	BillingModel      string                `json:"billing_model"`
	ChannelID         int                   `json:"channel_id"`
	IsStream          bool                  `json:"is_stream"`
	GroupRatio        float64               `json:"group_ratio"`
	StartTimeMS       int64                 `json:"start_time_ms"`
	PolicyStartMS     int64                 `json:"policy_start_ms"`
	Attempts          int                   `json:"attempts"`
	RetryRemaining    int                   `json:"retry_remaining"`
	UsedChannels      []string              `json:"used_channels"`
	Events            []service.PolicyEvent `json:"events"`
	UpstreamOrigin    string                `json:"upstream_origin"`
	TransportError    string                `json:"transport_error"`
	UpstreamStatus    int                   `json:"upstream_status"`
	UpstreamHeaders   [][2]string           `json:"upstream_headers"`
	UpstreamBodyBytes string                `json:"upstream_body_base64"`
}

// PostNativeBridgeUpstreamError runs the Go relay's failure handling for an
// attempt the native core sent upstream: error parsing, status mapping, the
// retry decision, channel health and the error log. On a final failure it also
// returns the exact client-facing error body.
func PostNativeBridgeUpstreamError(c *gin.Context) {
	var input nativeBridgeUpstreamError
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, (1<<20)*4))
	if err != nil || common.Unmarshal(body, &input) != nil || input.ChannelID <= 0 || input.UserID <= 0 {
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}
	channel, err := model.CacheGetChannel(input.ChannelID)
	if err != nil || channel == nil {
		channel, err = model.GetChannelById(input.ChannelID, true)
	}
	if err != nil || channel == nil {
		c.AbortWithStatus(http.StatusConflict)
		return
	}

	rc, _ := gin.CreateTestContext(httptest.NewRecorder())
	rc.Request = httptest.NewRequest(http.MethodPost, input.Path, nil).WithContext(c.Request.Context())
	rc.Request.RemoteAddr = net.JoinHostPort(input.ClientIP, "0")
	rc.Set(common.RequestIdKey, input.RequestID)
	rc.Set("id", input.UserID)
	rc.Set("username", input.Username)
	rc.Set("group", input.UserGroup)
	rc.Set("token_id", input.TokenID)
	rc.Set("token_name", input.TokenName)
	common.SetContextKey(rc, constant.ContextKeyUsingGroup, input.UsingGroup)
	common.SetContextKey(rc, constant.ContextKeyIsStream, input.IsStream)
	common.SetContextKey(rc, constant.ContextKeyRequestStartTime, time.UnixMilli(input.StartTimeMS))
	if setupErr := middleware.SetupContextForSelectedChannel(rc, channel, input.OriginModel); setupErr != nil {
		c.AbortWithStatus(http.StatusConflict)
		return
	}
	if input.UpstreamOrigin != "" {
		common.SetContextKey(rc, constant.ContextKeyUpstreamRequestOrigin, input.UpstreamOrigin)
	}
	rc.Set("use_channel", input.UsedChannels)
	service.RestoreRequestPolicy(rc, time.UnixMilli(input.PolicyStartMS), input.Attempts, input.UsingGroup, input.Events)

	var apiErr *types.NewAPIError
	if input.TransportError != "" {
		apiErr = types.NewOpenAIError(errors.New(input.TransportError), types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	} else {
		upstreamBody, decodeErr := base64.StdEncoding.DecodeString(input.UpstreamBodyBytes)
		if decodeErr != nil {
			c.AbortWithStatus(http.StatusBadRequest)
			return
		}
		header := http.Header{}
		for _, pair := range input.UpstreamHeaders {
			header.Add(pair[0], pair[1])
		}
		apiErr = service.RelayErrorHandler(rc.Request.Context(), &http.Response{StatusCode: input.UpstreamStatus, Header: header, Body: io.NopCloser(bytes.NewReader(upstreamBody))}, false)
		service.ResetStatusCode(apiErr, rc.GetString("status_code_mapping"))
	}

	info := &relaycommon.RelayInfo{
		OriginModelName:  input.OriginModel,
		BillingModelName: input.BillingModel,
		UserId:           input.UserID,
		TokenId:          input.TokenID,
		UsingGroup:       input.UsingGroup,
		UserGroup:        input.UserGroup,
		IsStream:         input.IsStream,
		StartTime:        time.UnixMilli(input.StartTimeMS),
		RelayFormat:      types.RelayFormat(input.RelayFormat),
		RequestId:        input.RequestID,
		PriceData:        hosttypes.PriceData{GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: input.GroupRatio}},
	}
	info.InitChannelMeta(rc)

	apiErr = service.NormalizeViolationFeeError(apiErr)
	decision := service.DecideRelayRetry(rc, apiErr, input.RetryRemaining)
	service.RecordPolicyFailure(rc, channel.Id, apiErr, decision)
	service.ProcessChannelError(rc, *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(rc, constant.ContextKeyChannelKey), channel.GetAutoBan()), apiErr, info)

	response := gin.H{"retry": decision.Action == "retry", "decision": decision}
	if decision.Action != "retry" {
		service.RecordRequestPolicyTermination(rc, apiErr)
		apiErr = relay.RefundFailedRequestBilling(rc, info, apiErr)
		perfmetrics.RecordRelayResult(rc.Request.Context(), info, apiErr)
		logger.LogError(rc, common.LogText("relay error: %s", common.LocalLogPreview(apiErr.Error())))
		apiErr.SetMessage(common.MessageWithRequestId(apiErr.Error(), input.RequestID))
		upstreamURLs := common.UpstreamAddresses(rc)
		if types.RelayFormat(input.RelayFormat) == types.RelayFormatClaude {
			response["body"] = gin.H{"type": "error", "error": apiErr.ToClaudeError(upstreamURLs...)}
		} else {
			response["body"] = gin.H{"error": apiErr.ToOpenAIError(upstreamURLs...)}
		}
		response["status"] = apiErr.StatusCode
	}
	response["events"] = service.RequestPolicy(rc).Events()
	c.JSON(http.StatusOK, response)
}

type nativeBridgeQuotaNotify struct {
	UserID      int `json:"user_id"`
	QuotaBefore int `json:"quota_before"`
	Charged     int `json:"charged"`
	PreConsumed int `json:"pre_consumed"`
}

// PostNativeBridgeQuotaNotify sends the low-balance reminder a native
// settlement crossed, through the same notifier the Go settlement uses.
func PostNativeBridgeQuotaNotify(c *gin.Context) {
	var input nativeBridgeQuotaNotify
	if err := common.DecodeJson(io.LimitReader(c.Request.Body, 1<<16), &input); err != nil || input.UserID <= 0 {
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}
	user, err := model.GetUserById(input.UserID, false)
	if err != nil || user == nil {
		c.AbortWithStatus(http.StatusConflict)
		return
	}
	info := &relaycommon.RelayInfo{UserId: user.Id, UserEmail: user.Email, UserQuota: input.QuotaBefore, UserSetting: user.GetSetting()}
	service.NotifyNativeSettlement(info, input.Charged, input.PreConsumed)
	c.Status(http.StatusNoContent)
}
