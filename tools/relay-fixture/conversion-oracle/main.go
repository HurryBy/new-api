package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/relayconvert/convmeta"
	"github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/tokenkit"
)

type options struct {
	Model                  string                     `json:"model"`
	OriginModel            string                     `json:"origin_model"`
	ChannelType            int                        `json:"channel_type"`
	IsStream               bool                       `json:"is_stream"`
	EstimatePromptTokens   int                        `json:"estimate_prompt_tokens"`
	ClaudeDefaultMaxTokens *int                       `json:"claude_default_max_tokens"`
	ClaudeThinkingAdapter  bool                       `json:"claude_thinking_adapter"`
	GeminiThinkingAdapter  bool                       `json:"gemini_thinking_adapter"`
	ThinkingBudgetRatio    float64                    `json:"thinking_budget_ratio"`
	GeminiJSONSchema       bool                       `json:"gemini_supports_json_schema"`
	GeminiImagine          bool                       `json:"gemini_supports_imagine"`
	GeminiThoughtSignature bool                       `json:"gemini_thought_signature"`
	GeminiSafety           string                     `json:"gemini_safety"`
	ToolLossPolicy         types.ConversionLossPolicy `json:"tool_loss_policy"`
	OpenRouterDialect      bool                       `json:"openrouter_dialect"`
	ID                     string                     `json:"id"`
	Created                int64                      `json:"created"`
	IncludeUsage           bool                       `json:"include_usage"`
	EmitSequenceNumber     bool                       `json:"emit_sequence_number"`
	NormalizeVolatile      bool                       `json:"normalize_volatile"`
}

type input struct {
	Kind         string            `json:"kind"`
	From         string            `json:"from"`
	To           string            `json:"to"`
	Request      json.RawMessage   `json:"request"`
	Response     json.RawMessage   `json:"response"`
	StreamChunks []json.RawMessage `json:"streamchunks"`
	Options      options           `json:"options"`
	Text         string            `json:"text"`
	RequestBody  string            `json:"request_body"`
	Width        int               `json:"width"`
	Height       int               `json:"height"`
	Detail       string            `json:"detail"`
}

type output struct {
	OK          bool                         `json:"ok"`
	Value       any                          `json:"value,omitempty"`
	Usage       *dto.Usage                   `json:"usage,omitempty"`
	Events      []any                        `json:"events,omitempty"`
	Diagnostics []types.ConversionDiagnostic `json:"diagnostics,omitempty"`
	Converter   string                       `json:"converter,omitempty"`
	Quality     string                       `json:"quality,omitempty"`
	Steps       any                          `json:"steps,omitempty"`
	Error       string                       `json:"error,omitempty"`
}

var volatileHex = regexp.MustCompile(`[0-9a-f]{32}`)
var volatileTimestamp = regexp.MustCompile(`("created(_at)?"\s*:\s*)\d{9,}`)

func main() {
	relayconvert.SetMediaResolver(relayconvert.MediaResolver{
		GetBase64Data: func(_ context.Context, source types.FileSource, _ ...string) (string, string, error) {
			if source.IsURL() {
				return "", "", errors.New("offline oracle does not fetch remote media")
			}
			return embeddedMedia(source.GetRawData())
		},
		DecodeBase64FileData: embeddedMedia,
	})
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 64<<10), 32<<20)
	writer := bufio.NewWriter(os.Stdout)
	defer writer.Flush()
	for scanner.Scan() {
		if len(strings.TrimSpace(scanner.Text())) == 0 {
			continue
		}
		var request input
		var result output
		if err := kitutil.Unmarshal(scanner.Bytes(), &request); err != nil {
			result.Error = err.Error()
		} else {
			result = convert(request)
		}
		encoded, err := kitutil.Marshal(result)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if request.Options.NormalizeVolatile {
			encoded = volatileHex.ReplaceAll(encoded, []byte("<uuid>"))
			encoded = volatileTimestamp.ReplaceAll(encoded, []byte(`${1}0`))
		}
		if _, err := writer.Write(append(encoded, '\n')); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if err := writer.Flush(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	if err := scanner.Err(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func embeddedMedia(value string) (string, string, error) {
	data := strings.TrimSpace(value)
	mime := ""
	if header, content, found := strings.Cut(data, ","); found && strings.HasPrefix(header, "data:") {
		if !strings.HasSuffix(header, ";base64") {
			return "", "", errors.New("offline oracle requires base64 data URIs")
		}
		mime = strings.TrimSuffix(strings.TrimPrefix(header, "data:"), ";base64")
		data = content
	}
	decoded, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return "", "", err
	}
	if mime == "" {
		mime = http.DetectContentType(decoded)
	}
	return data, mime, nil
}

func format(name string) (types.RelayFormat, error) {
	switch name {
	case "chat", "openai":
		return types.RelayFormatOpenAI, nil
	case "responses", "openai_responses":
		return types.RelayFormatOpenAIResponses, nil
	case "claude":
		return types.RelayFormatClaude, nil
	case "gemini":
		return types.RelayFormatGemini, nil
	default:
		return "", fmt.Errorf("unsupported protocol %q", name)
	}
}

func typedValue(source types.RelayFormat, raw json.RawMessage, request bool, stream bool) (any, error) {
	var value any
	if request {
		switch source {
		case types.RelayFormatOpenAI:
			value = &dto.GeneralOpenAIRequest{}
		case types.RelayFormatOpenAIResponses:
			value = &dto.OpenAIResponsesRequest{}
		case types.RelayFormatClaude:
			value = &dto.ClaudeRequest{}
		case types.RelayFormatGemini:
			value = &dto.GeminiChatRequest{}
		}
	} else {
		switch source {
		case types.RelayFormatOpenAI:
			if stream {
				value = &dto.ChatCompletionsStreamResponse{}
			} else {
				value = &dto.OpenAITextResponse{}
			}
		case types.RelayFormatOpenAIResponses:
			if stream {
				value = &dto.ResponsesStreamResponse{}
			} else {
				value = &dto.OpenAIResponsesResponse{}
			}
		case types.RelayFormatClaude:
			value = &dto.ClaudeResponse{}
		case types.RelayFormatGemini:
			value = &dto.GeminiChatResponse{}
		}
	}
	if value == nil {
		return nil, errors.New("unsupported source DTO")
	}
	if err := kitutil.Unmarshal(raw, value); err != nil {
		return nil, err
	}
	return value, nil
}

func convert(request input) (result output) {
	defer func() {
		if recovered := recover(); recovered != nil {
			result = output{Error: fmt.Sprintf("original Go converter panic: %v", recovered)}
		}
	}()
	if request.RequestBody != "" {
		request.Request = json.RawMessage(request.RequestBody)
	}
	if request.Kind == "tokens" {
		return output{OK: true, Value: map[string]any{"model": request.Options.Model, "family": tokenkit.ModelFamily(request.Options.Model), "count": tokenkit.Count(request.Options.Model, request.Text), "estimate": tokenkit.Estimate(request.Options.Model, request.Text)}}
	}
	if request.Kind == "image_tokens" {
		return output{OK: true, Value: map[string]any{"tokens": tokenkit.ImageTokens(request.Options.Model, tokenkit.Image{Width: request.Width, Height: request.Height, Detail: request.Detail}), "needs_size": tokenkit.ImageNeedsSize(request.Options.Model, request.Detail)}}
	}
	source, err := format(request.From)
	if err != nil {
		return output{Error: err.Error()}
	}
	target, err := format(request.To)
	if request.Kind == "token_request" {
		target, err = source, nil
	}
	if err != nil {
		return output{Error: err.Error()}
	}
	opt := request.Options
	defaultMax := 4096
	if opt.ClaudeDefaultMaxTokens != nil {
		defaultMax = *opt.ClaudeDefaultMaxTokens
	}
	meta := &convmeta.Values{
		OriginModelName: opt.OriginModel, UpstreamModelName: opt.Model, ChannelType: opt.ChannelType,
		ChannelMetaAttached: opt.Model != "", IsStream: opt.IsStream || request.Kind == "stream", EstimatePromptTokens: opt.EstimatePromptTokens,
		Options: &convmeta.Options{ToolLossPolicy: opt.ToolLossPolicy, OpenRouterDialect: opt.OpenRouterDialect,
			Claude: convmeta.ClaudeOptions{ThinkingAdapterEnabled: opt.ClaudeThinkingAdapter, ThinkingAdapterBudgetTokensPercentage: opt.ThinkingBudgetRatio, DefaultMaxTokens: func(string) int { return defaultMax }},
			Gemini: convmeta.GeminiOptions{ThinkingAdapterEnabled: opt.GeminiThinkingAdapter, ThinkingAdapterBudgetTokensPercentage: opt.ThinkingBudgetRatio, FunctionCallThoughtSignatureEnabled: opt.GeminiThoughtSignature,
				SupportsJSONSchema: func(string) bool { return opt.GeminiJSONSchema }, SupportsImagine: func(string) bool { return opt.GeminiImagine }, SafetySetting: func(string) string { return opt.GeminiSafety }},
		},
	}
	ctx := context.Background()
	switch request.Kind {
	case "token_request":
		value, err := typedValue(source, request.Request, true, false)
		if err != nil {
			return output{Error: err.Error()}
		}
		meta := value.(dto.Request).GetTokenCountMeta()
		textTokens := tokenkit.Count(opt.Model, meta.CombineText)
		if meta.TokenType == types.TokenTypeTextNumber {
			textTokens = utf8.RuneCountInString(meta.CombineText)
		}
		headerTokens := 0
		if source == types.RelayFormatOpenAI {
			headerTokens = meta.ToolsCount*8 + meta.MessagesCount*3 + meta.NameCount*3 + 3
		}
		return output{OK: true, Value: map[string]any{"meta": meta, "count": textTokens, "text_and_message_tokens": textTokens + headerTokens, "message_overhead_tokens": headerTokens, "media_tokens_included": false}}
	case "", "request":
		value, err := typedValue(source, request.Request, true, false)
		if err != nil {
			return output{Error: err.Error()}
		}
		converted, err := relayconvert.ConvertRequest(ctx, meta, target, value)
		if err != nil {
			var loss *types.ConversionLossError
			if errors.As(err, &loss) {
				result.Diagnostics = loss.Diagnostics
			}
			result.Error = err.Error()
			return result
		}
		return output{OK: true, Value: converted.Value, Diagnostics: converted.Diagnostics, Converter: converted.Converter, Quality: string(converted.Quality), Steps: converted.Steps}
	case "response":
		value, err := typedValue(source, request.Response, false, false)
		if err != nil {
			return output{Error: err.Error()}
		}
		converted, err := relayconvert.ConvertResponse(ctx, meta, target, value)
		if err != nil {
			return output{Error: err.Error()}
		}
		return output{OK: true, Value: converted.Value, Usage: converted.Usage, Diagnostics: converted.Diagnostics, Converter: converted.Converter, Quality: string(converted.Quality), Steps: converted.Steps}
	case "stream":
		id := opt.ID
		if id == "" {
			id = "oracle-response"
		}
		state, err := relayconvert.NewResponseStreamState(source, target, relayconvert.ResponseStreamOptions{ID: id, Model: opt.Model, Created: opt.Created, IncludeUsage: opt.IncludeUsage, EmitSequenceNumber: opt.EmitSequenceNumber})
		if err != nil {
			return output{Error: err.Error()}
		}
		result = output{OK: true, Events: []any{}, Converter: state.Converter, Quality: string(state.Quality), Steps: state.Steps}
		for _, chunk := range request.StreamChunks {
			value, err := typedValue(source, chunk, false, true)
			if err != nil {
				result.OK, result.Error = false, err.Error()
				return result
			}
			events, err := relayconvert.ConvertStreamResponseChunk(ctx, meta, state, value)
			if err != nil {
				result.OK, result.Error = false, err.Error()
				return result
			}
			for _, event := range events {
				result.Events = append(result.Events, event.Value)
				result.Diagnostics = append(result.Diagnostics, event.Diagnostics...)
			}
		}
		events, err := relayconvert.FinalizeStreamResponse(ctx, meta, state)
		if err != nil {
			result.OK, result.Error = false, err.Error()
			return result
		}
		for _, event := range events {
			result.Events = append(result.Events, event.Value)
			result.Diagnostics = append(result.Diagnostics, event.Diagnostics...)
		}
		result.Usage = state.Usage()
		return result
	default:
		return output{Error: "kind must be request, response or stream"}
	}
}
