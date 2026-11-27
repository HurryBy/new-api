package common

import (
	"bytes"

	"github.com/QuantumNous/new-api/constant"
	"github.com/tidwall/gjson"
)

// ClineUpstreamRoute 记录一次 Cline 请求实际被网关路由到了哪个上游渠道。
//
// 它只做观测：数据来自网关自报的 choices[].message.provider_metadata.gateway.routing
// （非流式）或 choices[].delta.provider_metadata.gateway.routing（流式），
// 不参与路由、计费或下游输出。
type ClineUpstreamRoute struct {
	// Requested 是本次下发钉选的上游列表；为空表示没有钉选。
	Requested []string `json:"requested,omitempty"`
	// Capabilities 是随钉选下发的能力过滤（providerOptions.gateway.has）。
	Capabilities []string `json:"capabilities,omitempty"`
	// Region 表示本次钉选是否下发了区域规则
	// （providerOptions.gateway.inferenceRegion）。
	Region bool `json:"region,omitempty"`
	// FinalProvider 是网关自报的真实上游。
	FinalProvider string `json:"final_provider,omitempty"`
	// CanonicalSlug 是网关内部的真实模型 ID。
	CanonicalSlug string `json:"canonical_slug,omitempty"`
	// Fallbacks 是网关声明的可回退上游。
	Fallbacks []string `json:"fallbacks,omitempty"`
	// Pinned 表示真实上游命中了下发的钉选。
	Pinned bool `json:"pinned,omitempty"`
}

// clineRoutingPaths 列出网关可能挂载路由元数据的位置。
var clineRoutingPaths = []string{
	"choices.0.delta.provider_metadata.gateway.routing",
	"choices.0.message.provider_metadata.gateway.routing",
	"provider_metadata.gateway.routing",
}

// ObserveClineUpstream 从一段上游响应（流式分片或完整响应）中提取真实上游。
// 非 Cline 渠道或该分片没有路由元数据时是零开销空操作。
func (info *RelayInfo) ObserveClineUpstream(payload []byte) {
	if info == nil || info.ChannelType != constant.ChannelTypeCline || len(payload) == 0 {
		return
	}
	if !bytes.Contains(payload, []byte(`"provider_metadata"`)) {
		return
	}
	var routing gjson.Result
	for _, path := range clineRoutingPaths {
		if routing = gjson.GetBytes(payload, path); routing.Exists() {
			break
		}
	}
	// 网关只在规划器管道回填 routing；其余情况保持已有观测。
	finalProvider := routing.Get("finalProvider").String()
	if finalProvider == "" {
		return
	}
	route := info.ClineUpstream
	if route == nil {
		route = &ClineUpstreamRoute{}
		info.ClineUpstream = route
	}
	route.FinalProvider = finalProvider
	if canonicalSlug := routing.Get("canonicalSlug").String(); canonicalSlug != "" {
		route.CanonicalSlug = canonicalSlug
	}
	if fallbacks := routing.Get("fallbacksAvailable"); fallbacks.IsArray() {
		route.Fallbacks = nil
		for _, name := range fallbacks.Array() {
			if upstream := name.String(); upstream != "" {
				route.Fallbacks = append(route.Fallbacks, upstream)
			}
		}
	}
	route.Pinned = false
	for _, upstream := range route.Requested {
		if upstream == finalProvider {
			route.Pinned = true
			break
		}
	}
}

// recordClinePinRequest 在钉选下发时记下本次请求声明的上游与能力过滤。
func (info *RelayInfo) recordClinePinRequest(upstreams, capabilities []string, region bool) {
	if info == nil || len(upstreams) == 0 {
		return
	}
	route := info.ClineUpstream
	if route == nil {
		route = &ClineUpstreamRoute{}
		info.ClineUpstream = route
	}
	route.Requested = append([]string(nil), upstreams...)
	route.Capabilities = append([]string(nil), capabilities...)
	route.Region = region
}
