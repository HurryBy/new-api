package controller

import (
	"context"
	"errors"
	"iter"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const channelMonitorMaxResponseBytes = 8 << 20

type channelStatusProbe struct {
	Prompt         string
	LogName        string
	Body           []byte
	Reply          string
	ReplyError     error
	ResponseStatus int
	LogRecorded    bool
}

// Stop streaming once a probe exceeds the recording budget, rather than
// allowing an untrusted provider to grow the in-memory recorder indefinitely.
type channelProbeRecorder struct {
	*httptest.ResponseRecorder
	cancel context.CancelFunc
}

func (w *channelProbeRecorder) Write(p []byte) (int, error) {
	if w.Body.Len()+len(p) > channelMonitorMaxResponseBytes {
		w.cancel()
		return 0, errors.New("The probe response exceeded the size limit")
	}
	return w.ResponseRecorder.Write(p)
}

func (w *channelProbeRecorder) WriteString(s string) (int, error) {
	return w.Write([]byte(s))
}

func (probe *channelStatusProbe) prepare(request dto.Request) error {
	budget := uint(8192)
	switch req := request.(type) {
	case *dto.GeneralOpenAIRequest:
		req.Messages = []dto.Message{{Role: "user", Content: probe.Prompt}}
		if dto.IsOpenAIReasoningOModel(req.Model) {
			req.MaxTokens = nil
			req.MaxCompletionTokens = &budget
		} else {
			req.MaxTokens = &budget
		}
	case *dto.OpenAIResponsesRequest:
		input, err := common.Marshal([]dto.Message{{Role: "user", Content: probe.Prompt}})
		if err != nil {
			return err
		}
		req.Input = input
		req.MaxOutputTokens = &budget
	case *dto.ClaudeRequest:
		req.Messages = []dto.ClaudeMessage{{Role: "user", Content: probe.Prompt}}
		req.MaxTokens = &budget
	case *dto.GeminiChatRequest:
		req.Contents = []dto.GeminiChatContent{{Role: "user", Parts: []dto.GeminiPart{{Text: probe.Prompt}}}}
		req.GenerationConfig.MaxOutputTokens = &budget
	default:
		return errors.New("This monitor requires a text generation model")
	}
	return nil
}

func channelMonitorSupportsChat(channel *model.Channel, name string) bool {
	if channel.Type == constant.ChannelTypeTaskPlugin {
		return false
	}
	switch channel.Type {
	case constant.ChannelTypeMidjourney, constant.ChannelTypeMidjourneyPlus, constant.ChannelTypeSunoAPI,
		constant.ChannelTypeKling, constant.ChannelTypeJimeng, constant.ChannelTypeDoubaoVideo, constant.ChannelTypeVidu:
		return false
	}
	apiType, _ := common.ChannelType2APIType(channel.Type)
	if apiType < 0 {
		return false
	}
	probe := channelStatusProbe{Prompt: "test"}
	return probe.prepare(buildTestRequest(name, normalizeChannelTestEndpoint(channel, ""), channel, false)) == nil
}

func requestChannelMonitorText(ctx context.Context, channel *model.Channel, userID int, name, logName, prompt string) (string, error) {
	timeout := 120 * time.Second
	isStream := shouldUseStreamForAutomaticChannelTest(channel)
	if logName == "Pelican test" {
		// Long HTML replies can exceed an upstream gateway's non-streaming
		// timeout. Streaming keeps the connection active while tokens arrive.
		isStream = true
		timeout = 180 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	started := time.Now()
	probe := &channelStatusProbe{Prompt: prompt, LogName: logName}
	result := testChannel(ctx, channel, userID, name, "", isStream, probe)
	failure := probe.ReplyError
	if ctx.Err() != nil || result.localErr != nil || result.newAPIError != nil {
		failure = errors.New("Channel probe failed")
		var timeoutErr net.Error
		switch {
		case probe.ResponseStatus == 408 || probe.ResponseStatus == 504 || probe.ResponseStatus == 524:
			failure = errors.New("The upstream timed out while generating the reply")
		case errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.As(result.localErr, &timeoutErr) && timeoutErr.Timeout():
			failure = errors.New("The probe timed out before the reply completed")
		case probe.ResponseStatus >= 400:
			failure = errors.New("The upstream rejected the probe request")
		case result.newAPIError != nil && result.newAPIError.GetErrorCode() == types.ErrorCodeModelPriceError:
			failure = errors.New("Configure model pricing before running this probe")
		}
	}
	if failure == nil {
		return probe.Reply, nil
	}
	if !probe.LogRecorded {
		c := result.context
		if c == nil {
			c, _ = gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, "/v1/chat/completions", nil)
		}
		if c.GetString(common.RequestIdKey) == "" {
			c.Set(common.RequestIdKey, common.NewRequestId())
		}
		if cache, err := model.GetUserCache(userID); err == nil {
			c.Set("username", cache.Username)
			c.Set("group", cache.Group)
		}
		parts := []*common.Message{common.NewMessage(logName), common.NewMessage(failure.Error())}
		other := model.NewLogOther()
		other.SetPublic("content_parts", parts)
		other.SetPublic("request_path", c.Request.URL.Path)
		other.SetPublic("status_code", probe.ResponseStatus)
		if result.newAPIError != nil {
			other.SetAdmin("error_code", result.newAPIError.GetErrorCode())
		}
		// Failed monitoring attempts remain visible even when ordinary relay
		// error logging is disabled. Never persist upstream error text or keys.
		model.RecordErrorLog(c, userID, channel.Id, name, logName, logName+", "+failure.Error(), 0,
			int(time.Since(started)/time.Second), isStream, c.GetString("group"), other)
	}
	return "", failure
}

// channelMonitorReply extracts only visible assistant text across the relay's
// supported text protocols. Reasoning, tool arguments and metadata are excluded.
func channelMonitorReply(body []byte) (string, error) {
	if len(body) > channelMonitorMaxResponseBytes {
		return "", errors.New("The probe response exceeded the size limit")
	}
	if detectErrorFromTestResponseBody(body) != nil {
		return "", errors.New("The upstream rejected the probe request")
	}
	var text strings.Builder
	var finalText string
	stream := !gjson.ValidBytes(body)
	complete := !stream
	var chunks iter.Seq[string] = slices.Values([]string{string(body)})
	if stream {
		chunks = strings.SplitSeq(string(body), "\n")
	}
	for chunk := range chunks {
		if stream {
			var ok bool
			chunk, ok = strings.CutPrefix(strings.TrimSpace(chunk), "data:")
			if !ok {
				continue
			}
			if strings.TrimSpace(chunk) == "[DONE]" {
				complete = true
				continue
			}
		}
		root := gjson.Parse(chunk)
		if root.Get("choices.0.finish_reason").String() == "length" || root.Get("type").String() == "response.incomplete" || root.Get("status").String() == "incomplete" || root.Get("stop_reason").String() == "max_tokens" || root.Get("delta.stop_reason").String() == "max_tokens" || root.Get("candidates.0.finishReason").String() == "MAX_TOKENS" {
			return "", errors.New("The probe reply reached the output token limit")
		}
		if root.Get("choices.0.finish_reason").String() == "stop" || root.Get("type").String() == "response.completed" || root.Get("type").String() == "message_stop" || root.Get("candidates.0.finishReason").String() == "STOP" {
			complete = true
		}
		if value := root.Get("choices.0.message.content"); value.Type == gjson.String {
			text.WriteString(value.String())
		}
		if value := root.Get("choices.0.delta.content"); value.Type == gjson.String {
			text.WriteString(value.String())
		}
		for _, item := range root.Get("content").Array() {
			if item.Get("type").String() == "text" {
				text.WriteString(item.Get("text").String())
			}
		}
		for _, item := range root.Get("candidates.0.content.parts").Array() {
			if !item.Get("thought").Bool() {
				text.WriteString(item.Get("text").String())
			}
		}
		if root.Get("type").String() == "content_block_delta" && root.Get("delta.type").String() == "text_delta" {
			text.WriteString(root.Get("delta.text").String())
		}
		if root.Get("type").String() == "response.output_text.delta" {
			text.WriteString(root.Get("delta").String())
		}
		output := root.Get("output")
		if stream {
			output = root.Get("response.output")
		}
		var completed strings.Builder
		for _, item := range output.Array() {
			if item.Get("type").String() != "message" {
				continue
			}
			for _, part := range item.Get("content").Array() {
				if part.Get("type").String() == "output_text" {
					completed.WriteString(part.Get("text").String())
				}
			}
		}
		if completed.Len() > 0 {
			finalText = completed.String()
		}
	}
	if finalText == "" {
		finalText = text.String()
	}
	finalText = strings.TrimSpace(finalText)
	if !complete {
		return "", errors.New("The probe stream ended before completion")
	}
	if len(finalText) > 256<<10 {
		return "", errors.New("The probe response exceeded the size limit")
	}
	if finalText == "" {
		return "", errors.New("The probe returned no visible text")
	}
	return finalText, nil
}
