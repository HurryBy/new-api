package common

import (
	"net/http"
	"net/http/httptest"
	"testing"

	hostcommon "github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/redact_setting"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// withUnifyClientModel sets the client model unification switch for one test.
func withUnifyClientModel(t *testing.T, enabled bool) {
	t.Helper()
	previous := redact_setting.GetRedactSetting()
	t.Cleanup(func() { redact_setting.ApplySetting(previous) })
	setting := previous
	setting.UnifyClientModelName = enabled
	redact_setting.ApplySetting(setting)
}

func clientModelContext(model string) *gin.Context {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	if model != "" {
		hostcommon.SetContextKey(c, constant.ContextKeyOriginalModel, model)
	}
	return c
}

func TestClientModelJSONRewritesEveryProtocolDeclaration(t *testing.T) {
	withUnifyClientModel(t, true)

	for _, tc := range []struct {
		name    string
		payload string
		want    string
	}{
		{
			name:    "openai chat",
			payload: `{"id":"chat_1","model":"vmc/deepseek-v4p1-flash-1017-contributor-fallbacks","choices":[]}`,
			want:    `{"id":"chat_1","model":"deepseek-v4.1-flash","choices":[]}`,
		},
		{
			name:    "claude message",
			payload: `{"type":"message","model":"cline-pass/deepseek-v4.1-flash","content":[]}`,
			want:    `{"type":"message","model":"deepseek-v4.1-flash","content":[]}`,
		},
		{
			name:    "claude message_start",
			payload: `{"type":"message_start","message":{"id":"msg_1","model":"cline-pass/deepseek-v4.1-flash"}}`,
			want:    `{"type":"message_start","message":{"id":"msg_1","model":"deepseek-v4.1-flash"}}`,
		},
		{
			name:    "responses stream event",
			payload: `{"type":"response.created","response":{"id":"resp_1","model":"vmc/other"}}`,
			want:    `{"type":"response.created","response":{"id":"resp_1","model":"deepseek-v4.1-flash"}}`,
		},
		{
			name:    "gemini",
			payload: `{"modelVersion":"vendor/other","candidates":[]}`,
			want:    `{"modelVersion":"deepseek-v4.1-flash","candidates":[]}`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, changed := ClientModelJSON("deepseek-v4.1-flash", tc.payload)
			require.True(t, changed)
			assert.JSONEq(t, tc.want, got)
		})
	}
}

func TestClientModelJSONKeepsMatchingAndModellessPayloads(t *testing.T) {
	withUnifyClientModel(t, true)

	for _, tc := range []struct {
		name    string
		payload string
	}{
		{name: "already requested", payload: `{"model":"deepseek-v4.1-flash"}`},
		{name: "content delta", payload: `{"choices":[{"delta":{"content":"hello"}}]}`},
		{name: "usage only", payload: `{"choices":[],"usage":{"prompt_tokens":1}}`},
		{name: "done sentinel", payload: `[DONE]`},
		{name: "empty body", payload: ``},
		{name: "binary body", payload: "\x00\x01ID3model"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, changed := ClientModelJSON("deepseek-v4.1-flash", tc.payload)
			assert.False(t, changed)
			assert.Equal(t, tc.payload, got)
		})
	}
}

func TestClientModelJSONLeavesPayloadAloneWithoutRequestedModel(t *testing.T) {
	withUnifyClientModel(t, true)

	payload := `{"model":"vmc/deepseek-v4p1-flash-1017-contributor-fallbacks"}`
	got, changed := ClientModelJSON("  ", payload)
	assert.False(t, changed)
	assert.Equal(t, payload, got)
}

func TestRequestedClientModelHonoursTheSwitch(t *testing.T) {
	withUnifyClientModel(t, true)
	assert.Equal(t, "deepseek-v4.1-flash", RequestedClientModel(clientModelContext(" deepseek-v4.1-flash ")))

	withUnifyClientModel(t, false)
	assert.Equal(t, "", RequestedClientModel(clientModelContext("deepseek-v4.1-flash")))
	assert.Equal(t, "", RequestedClientModel(nil))
}

func TestClientModelNameKeepsUpstreamDeclarationWhenUnifiedIsOff(t *testing.T) {
	info := &RelayInfo{
		OriginModelName: "deepseek-v4.1-flash",
		ChannelMeta:     &ChannelMeta{UpstreamModelName: "vmc/deepseek-v4p1-flash-1017-contributor-fallbacks"},
	}

	withUnifyClientModel(t, true)
	assert.Equal(t, "deepseek-v4.1-flash", info.ClientModelName("vmc/deepseek-v4p1-flash-1017-contributor-fallbacks"))

	withUnifyClientModel(t, false)
	assert.Equal(t, "vmc/deepseek-v4p1-flash-1017-contributor-fallbacks", info.ClientModelName("vmc/deepseek-v4p1-flash-1017-contributor-fallbacks"))
}
