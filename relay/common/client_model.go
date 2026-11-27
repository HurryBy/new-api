package common

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/redact_setting"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// clientModelPaths are the JSON locations a relayed payload uses to declare a
// model: OpenAI chat/completions and the Responses API use "model", a Responses
// API stream event nests it under "response", Claude Messages uses "model" in a
// message and "message.model" in its message_start event, and Gemini uses
// "modelVersion".
var clientModelPaths = []string{"modelVersion", "message.model", "response.model"}

// RequestedClientModel returns the model the client asked for, as recorded when
// the request was dispatched, or "" when client model unification is off. The
// relay entry records it in the gin context before any channel is tried, so the
// response writers that never see a RelayInfo can still expose the right name.
func RequestedClientModel(c *gin.Context) string {
	if c == nil || !redact_setting.UnifyClientModelNames() {
		return ""
	}
	return strings.TrimSpace(common.GetContextKeyString(c, constant.ContextKeyOriginalModel))
}

// ClientModelJSON replaces the model names a client-facing JSON payload declares
// with requestedModel, so a channel mapping or a provider-specific upstream
// alias never reaches the client. An empty requested model, a payload without a
// model declaration, and a payload that is not JSON are returned unchanged, so
// content deltas, usage-only frames, and [DONE] pay no decoding cost. The bool
// reports whether the payload was rewritten.
func ClientModelJSON(requestedModel string, payload string) (string, bool) {
	requestedModel = strings.TrimSpace(requestedModel)
	if requestedModel == "" || payload == "" {
		return payload, false
	}
	// Every path below contains the `"model` prefix, so one containment check
	// keeps payloads that declare no model (content deltas, usage frames,
	// [DONE], binary bodies) out of the JSON parser.
	if !strings.Contains(payload, `"model`) {
		return payload, false
	}
	// chat/completions and the Responses API both declare the model at the top
	// level, which is also the shape streaming relies on, so it is checked first
	// and the remaining protocols only when it is absent.
	if current := gjson.Get(payload, "model"); current.Type == gjson.String {
		if current.Str == requestedModel {
			return payload, false
		}
		if rewritten, err := sjson.Set(payload, "model", requestedModel); err == nil {
			return rewritten, true
		}
		return payload, false
	}
	changed := false
	for _, path := range clientModelPaths {
		current := gjson.Get(payload, path)
		if current.Type != gjson.String || current.Str == requestedModel {
			continue
		}
		// Rewrite only the model span: decoding arbitrary upstream numbers through
		// map[string]any both costs a full re-encode per token and loses integer precision.
		// sjson rejects a body that does not parse, which is what keeps a binary
		// payload that happens to contain the word "model" untouched.
		rewritten, err := sjson.Set(payload, path, requestedModel)
		if err != nil {
			continue
		}
		payload = rewritten
		changed = true
	}
	return payload, changed
}
