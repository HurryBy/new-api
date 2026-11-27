package main

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type mediaInput struct {
	Kind              string          `json:"kind"`
	Protocol          string          `json:"protocol"`
	Model             string          `json:"model"`
	Request           json.RawMessage `json:"request"`
	RequestBody       string          `json:"request_body"`
	Stream            bool            `json:"stream"`
	GetMedia          bool            `json:"get_media"`
	GetMediaNonStream bool            `json:"get_media_nonstream"`
	Data              string          `json:"data"`
	Mime              string          `json:"mime"`
	Image             bool            `json:"image"`
	DecodeImage       bool            `json:"decode_image"`
}

type mediaOutput struct {
	OK           bool                  `json:"ok"`
	Base64       string                `json:"base64,omitempty"`
	Mime         string                `json:"mime,omitempty"`
	FileType     string                `json:"file_type,omitempty"`
	Size         int64                 `json:"size,omitempty"`
	Width        int                   `json:"width,omitempty"`
	Height       int                   `json:"height,omitempty"`
	Format       string                `json:"format,omitempty"`
	ImageError   string                `json:"image_error,omitempty"`
	DecodeBase64 string                `json:"decode_base64,omitempty"`
	DecodeMime   string                `json:"decode_mime,omitempty"`
	DecodeError  string                `json:"decode_error,omitempty"`
	Error        string                `json:"error,omitempty"`
	Tokens       *int                  `json:"tokens,omitempty"`
	Meta         *types.TokenCountMeta `json:"meta,omitempty"`
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 64<<10), 32<<20)
	writer := bufio.NewWriter(os.Stdout)
	defer writer.Flush()
	for scanner.Scan() {
		var request mediaInput
		result := mediaOutput{}
		if err := common.Unmarshal(scanner.Bytes(), &request); err != nil {
			result.Error = err.Error()
		} else if request.Kind == "sniff" {
			decoded, err := base64.StdEncoding.DecodeString(request.Data)
			if err != nil {
				result.Error = err.Error()
			} else {
				result.Mime, _, _ = strings.Cut(http.DetectContentType(decoded), ";")
				result.OK, result.Size, result.FileType = true, int64(len(decoded)), string(service.DetectFileType(result.Mime))
			}
		} else if request.Kind == "count_request" {
			result = countRequest(request)
		} else if strings.HasPrefix(request.Data, "http://") || strings.HasPrefix(request.Data, "https://") {
			result.Error = "offline media oracle does not fetch remote URLs"
		} else {
			source := types.NewBase64FileSource(request.Data, request.Mime)
			loaded, err := service.LoadFileSource(nil, source, "offline_oracle")
			if err != nil {
				result.Error = err.Error()
			} else {
				result.Base64, result.Mime, err = service.GetBase64Data(nil, source, "offline_oracle")
				if err != nil {
					result.Error = err.Error()
				} else {
					result.OK = true
					result.Size = loaded.Size
					result.FileType = string(service.DetectFileType(result.Mime))
					if request.Image {
						config, format, err := service.GetImageConfig(nil, source)
						if err != nil {
							result.ImageError = err.Error()
						} else {
							result.Width, result.Height, result.Format = config.Width, config.Height, format
						}
					}
				}
				loaded.Close()
			}
			if request.DecodeImage {
				// DecodeBase64FileData is a separate original public compatibility
				// routine, whose data URI parsing deliberately differs from loading.
				result.DecodeMime, result.DecodeBase64, err = service.DecodeBase64FileData(request.Data)
				if err != nil {
					result.DecodeError = err.Error()
				}
			}
		}
		encoded, err := common.Marshal(result)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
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

func countRequest(input mediaInput) mediaOutput {
	var request dto.Request
	var format types.RelayFormat
	switch input.Protocol {
	case "chat":
		request, format = &dto.GeneralOpenAIRequest{}, types.RelayFormatOpenAI
	case "responses":
		request, format = &dto.OpenAIResponsesRequest{}, types.RelayFormatOpenAIResponses
	case "claude":
		request, format = &dto.ClaudeRequest{}, types.RelayFormatClaude
	case "gemini":
		request, format = &dto.GeminiChatRequest{}, types.RelayFormatGemini
	default:
		return mediaOutput{Error: "unsupported request protocol"}
	}
	if input.RequestBody != "" {
		input.Request = json.RawMessage(input.RequestBody)
	}
	if err := common.Unmarshal(input.Request, request); err != nil {
		return mediaOutput{Error: err.Error()}
	}
	meta := request.GetTokenCountMeta()
	for _, file := range meta.Files {
		if file.Source != nil && file.Source.IsURL() {
			return mediaOutput{Error: "offline media oracle does not fetch request URLs"}
		}
	}
	constant.GetMediaToken = input.GetMedia
	constant.GetMediaTokenNotStream = input.GetMediaNonStream
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/offline-oracle", nil)
	common.SetContextKey(c, constant.ContextKeyOriginalModel, input.Model)
	tokens, err := service.CountRequestToken(c, meta, &relaycommon.RelayInfo{RelayFormat: format, IsStream: input.Stream})
	for _, file := range meta.Files {
		if file.Source != nil && file.Source.HasCache() {
			file.Source.GetCache().Close()
		}
	}
	if err != nil {
		return mediaOutput{Error: err.Error(), Meta: meta}
	}
	return mediaOutput{OK: true, Tokens: &tokens, Meta: meta}
}
