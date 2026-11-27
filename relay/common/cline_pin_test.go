package common

import (
	"bytes"
	"encoding/json"
	"io"
	"testing"

	hostcommon "github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestClineUnpinnedBodyRetainsReplay(t *testing.T) {
	for _, pin := range []dto.ClineUpstreamPin{{}, {Exclude: []string{"deepseek"}}, {Upstreams: []string{"deepseek"}, Exclude: []string{"deepseek"}}, {Sort: "none"}} {
		info := newClineRelayInfo("requested", map[string]dto.ClineUpstreamPin{"requested": pin})
		payload := []byte(`{"model":"requested","max_tokens":0,"stream":false,"id":9007199254740993}`)
		body, closer, err := NewOutboundJSONBody(payload)
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, closer.Close()) })
		out := ApplyClineUpstreamPinReader(body, info)
		replayable, ok := out.(hostcommon.ReplayableBody)
		require.True(t, ok, "no pin must preserve the body replay contract used by HTTP transport retries")
		assert.Equal(t, int64(len(payload)), replayable.Size())
		got, err := io.ReadAll(out)
		require.NoError(t, err)
		assert.Equal(t, payload, got)
		replay, err := replayable.NewReader()
		require.NoError(t, err)
		got, err = io.ReadAll(replay)
		require.NoError(t, err)
		require.NoError(t, replay.Close())
		assert.Equal(t, payload, got)
	}
}

func BenchmarkClineUnpinnedBody(b *testing.B) {
	payload := append([]byte(`{"model":"requested","messages":[{"role":"user","content":"`), bytes.Repeat([]byte("a"), 1<<20)...)
	payload = append(payload, []byte(`"}]}`)...)
	info := newClineRelayInfo("requested", nil)
	b.ReportAllocs()
	b.SetBytes(int64(len(payload)))
	for b.Loop() {
		body := ApplyClineUpstreamPinReader(bytes.NewReader(payload), info)
		_, err := io.Copy(io.Discard, body)
		require.NoError(b, err)
	}
}

func newClineRelayInfo(model string, pins map[string]dto.ClineUpstreamPin) *RelayInfo {
	info := &RelayInfo{}
	info.ChannelMeta = &ChannelMeta{ChannelType: constant.ChannelTypeCline}
	info.UpstreamModelName = model
	info.OriginModelName = model
	info.ChannelSetting = dto.ChannelSettings{ClineUpstreamPins: pins}
	return info
}

func decodeBody(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("结果不是合法 JSON: %v (%s)", err, string(raw))
	}
	return body
}

func strSlice(t *testing.T, value any) []string {
	t.Helper()
	items, ok := value.([]any)
	if !ok {
		t.Fatalf("期望数组，实际 %#v", value)
	}
	out := make([]string, 0, len(items))
	for _, item := range items {
		s, ok := item.(string)
		if !ok {
			t.Fatalf("数组元素不是字符串: %#v", item)
		}
		out = append(out, s)
	}
	return out
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// 非 Cline 渠道必须完全不动请求体
func TestApplyClineUpstreamPinSkipsNonClineChannel(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Upstreams: []string{"alibaba"}},
	})
	info.ChannelType = constant.ChannelTypeOpenAI

	input := []byte(`{"model":"cline-pass/glm-5.2","messages":[]}`)
	out, err := ApplyClineUpstreamPin(input, info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	if string(out) != string(input) {
		t.Fatalf("非 Cline 渠道不应改写请求体, got %s", out)
	}
}

// 该模型没有配置钉选时必须原样放行
func TestApplyClineUpstreamPinNoConfigForModel(t *testing.T) {
	info := newClineRelayInfo("cline-pass/unknown", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Upstreams: []string{"alibaba"}},
	})
	input := []byte(`{"model":"cline-pass/unknown"}`)
	out, err := ApplyClineUpstreamPin(input, info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	if string(out) != string(input) {
		t.Fatalf("无该模型配置时不应改写, got %s", out)
	}
}

// 空配置（只有 exclude 没有 upstreams）无法编译成 allow-list，必须原样放行
func TestApplyClineUpstreamPinExcludeOnlyIsNoop(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Exclude: []string{"baseten"}},
	})
	input := []byte(`{"model":"cline-pass/glm-5.2"}`)
	out, err := ApplyClineUpstreamPin(input, info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	if string(out) != string(input) {
		t.Fatalf("仅 exclude 时应原样放行, got %s", out)
	}
}

// strict：只钉第一个，两种管道写法都要下发
func TestApplyClineUpstreamPinStrict(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {
			Upstreams: []string{"alibaba", "baseten"},
			PinMode:   "strict",
		},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/glm-5.2","messages":[]}`), info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	body := decodeBody(t, out)

	provider, ok := body["provider"].(map[string]any)
	if !ok {
		t.Fatalf("缺少 provider: %s", out)
	}
	if got := strSlice(t, provider["only"]); !equalStrings(got, []string{"alibaba"}) {
		t.Fatalf("provider.only 期望 [alibaba], 实际 %v", got)
	}
	if _, exists := provider["order"]; exists {
		t.Fatalf("strict 不应写入 provider.order: %s", out)
	}

	options, ok := body["providerOptions"].(map[string]any)
	if !ok {
		t.Fatalf("缺少 providerOptions: %s", out)
	}
	gateway, ok := options["gateway"].(map[string]any)
	if !ok {
		t.Fatalf("缺少 providerOptions.gateway: %s", out)
	}
	if got := strSlice(t, gateway["only"]); !equalStrings(got, []string{"alibaba"}) {
		t.Fatalf("gateway.only 期望 [alibaba], 实际 %v", got)
	}
	// only 必须带上 has 与区域规则：真正让 only 生效的是 inferenceRegion。
	if got := strSlice(t, gateway["has"]); len(got) == 0 {
		t.Fatalf("gateway.has 必须随钉选下发: %s", out)
	}
	if _, ok := gateway["inferenceRegion"].(map[string]any); !ok {
		t.Fatalf("gateway.inferenceRegion 必须随钉选下发: %s", out)
	}

	// 原有字段必须保留
	if body["model"] != "cline-pass/glm-5.2" {
		t.Fatalf("原有 model 字段被破坏: %s", out)
	}
	if _, exists := body["messages"]; !exists {
		t.Fatalf("原有 messages 字段被破坏: %s", out)
	}
}

// 显式配置的能力过滤覆盖默认值，且只影响 gateway.has。
func TestApplyClineUpstreamPinExplicitCapabilities(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {
			Upstreams:    []string{"alibaba"},
			Capabilities: []string{" tool-use ", "tool-use", ""},
			PinMode:      "strict",
		},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/glm-5.2"}`), info)
	require.NoError(t, err)
	gateway := decodeBody(t, out)["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	assert.Equal(t, []string{"tool-use"}, strSlice(t, gateway["has"]))

	// 请求级别的观测记录与下发的钉选一致。
	require.NotNil(t, info.ClineUpstream)
	assert.Equal(t, []string{"alibaba"}, info.ClineUpstream.Requested)
	assert.Equal(t, []string{"tool-use"}, info.ClineUpstream.Capabilities)
}

// 网关自报真实上游后，命中钉选才算 pinned。
func TestObserveClineUpstreamMarksPinned(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Upstreams: []string{"alibaba"}, PinMode: "strict"},
	})
	_, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/glm-5.2"}`), info)
	require.NoError(t, err)

	info.ObserveClineUpstream([]byte(`{"choices":[{"delta":{"provider_metadata":{"gateway":{"routing":{"finalProvider":"alibaba","canonicalSlug":"deepseek/deepseek-v4.1-flash","fallbacksAvailable":["baseten"]}}}}}]}`))
	require.NotNil(t, info.ClineUpstream)
	assert.Equal(t, "alibaba", info.ClineUpstream.FinalProvider)
	assert.Equal(t, "deepseek/deepseek-v4.1-flash", info.ClineUpstream.CanonicalSlug)
	assert.Equal(t, []string{"baseten"}, info.ClineUpstream.Fallbacks)
	assert.True(t, info.ClineUpstream.Pinned)

	// 网关落到别的上游时不能报告为钉住。
	info.ObserveClineUpstream([]byte(`{"choices":[{"message":{"provider_metadata":{"gateway":{"routing":{"finalProvider":"fireworks"}}}}}]}`))
	assert.Equal(t, "fireworks", info.ClineUpstream.FinalProvider)
	assert.False(t, info.ClineUpstream.Pinned)
}

// 非 Cline 渠道或没有路由元数据的分片不产生观测。
func TestObserveClineUpstreamIgnoresUnrelatedPayloads(t *testing.T) {
	info := &RelayInfo{}
	info.ChannelMeta = &ChannelMeta{ChannelType: constant.ChannelTypeCline}
	info.ObserveClineUpstream([]byte(`{"choices":[{"delta":{"content":"hi"}}]}`))
	assert.Nil(t, info.ClineUpstream)

	other := &RelayInfo{}
	other.ChannelMeta = &ChannelMeta{ChannelType: constant.ChannelTypeOpenAI}
	other.ObserveClineUpstream([]byte(`{"choices":[{"delta":{"provider_metadata":{"gateway":{"routing":{"finalProvider":"alibaba"}}}}}]}`))
	assert.Nil(t, other.ClineUpstream)
}

// preferred：按顺序下发 order + only（收窄到配置集合），两种管道都要
func TestApplyClineUpstreamPinPreferred(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {
			Upstreams: []string{"alibaba", "baseten", "fireworks"},
			PinMode:   "preferred",
			Sort:      "cost",
		},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/glm-5.2"}`), info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	body := decodeBody(t, out)

	provider := body["provider"].(map[string]any)
	if got := strSlice(t, provider["order"]); !equalStrings(got, []string{"alibaba", "baseten", "fireworks"}) {
		t.Fatalf("provider.order 顺序不对: %v", got)
	}
	if got := strSlice(t, provider["only"]); !equalStrings(got, []string{"alibaba", "baseten", "fireworks"}) {
		t.Fatalf("provider.only 应收窄到配置集合: %v", got)
	}
	// OpenRouter 的排序取值是 price/latency/throughput
	if provider["sort"] != "price" {
		t.Fatalf("provider.sort 期望 cost->price, 实际 %v", provider["sort"])
	}

	gateway := body["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	if gateway["sort"] != "cost" {
		t.Fatalf("gateway.sort 应保持原值 cost, 实际 %v", gateway["sort"])
	}
	if got := strSlice(t, gateway["order"]); !equalStrings(got, []string{"alibaba", "baseten", "fireworks"}) {
		t.Fatalf("gateway.order 顺序不对: %v", got)
	}
}

// exclude 从配置列表里剔除，并保持顺序
func TestApplyClineUpstreamPinExcludeFiltersUpstreams(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {
			Upstreams: []string{"alibaba", "baseten", "baseten", "fireworks"},
			Exclude:   []string{"baseten"},
			PinMode:   "preferred",
		},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/glm-5.2"}`), info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	provider := decodeBody(t, out)["provider"].(map[string]any)
	if got := strSlice(t, provider["order"]); !equalStrings(got, []string{"alibaba", "fireworks"}) {
		t.Fatalf("exclude 与去重后期望 [alibaba fireworks], 实际 %v", got)
	}
}

// sort=none 与空串都表示不排序
func TestApplyClineUpstreamPinSortNoneIsDropped(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {
			Upstreams: []string{"alibaba"},
			PinMode:   "strict",
			Sort:      "none",
		},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/glm-5.2"}`), info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	provider := decodeBody(t, out)["provider"].(map[string]any)
	if _, exists := provider["sort"]; exists {
		t.Fatalf("sort=none 不应写入 sort: %s", out)
	}
}

// 已存在的 provider/providerOptions 字段要合并而不是被覆盖
func TestApplyClineUpstreamPinMergesExistingFields(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Upstreams: []string{"alibaba"}, PinMode: "strict"},
	})
	input := []byte(`{"model":"cline-pass/glm-5.2","provider":{"allow_fallbacks":false},"providerOptions":{"gateway":{"zdr":true}}}`)
	out, err := ApplyClineUpstreamPin(input, info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	body := decodeBody(t, out)

	provider := body["provider"].(map[string]any)
	if provider["allow_fallbacks"] != false {
		t.Fatalf("原有 provider.allow_fallbacks 丢失: %s", out)
	}
	if got := strSlice(t, provider["only"]); !equalStrings(got, []string{"alibaba"}) {
		t.Fatalf("provider.only 未写入: %v", got)
	}

	gateway := body["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	if gateway["zdr"] != true {
		t.Fatalf("原有 providerOptions.gateway.zdr 丢失: %s", out)
	}
	if got := strSlice(t, gateway["only"]); !equalStrings(got, []string{"alibaba"}) {
		t.Fatalf("gateway.only 未写入: %v", got)
	}
}

// 用原始模型名也能命中（做模型映射时 UpstreamModelName 与 OriginModelName 不同）
func TestApplyClineUpstreamPinFallsBackToOriginModel(t *testing.T) {
	info := newClineRelayInfo("", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Upstreams: []string{"alibaba"}, PinMode: "strict"},
	})
	info.UpstreamModelName = "mapped-upstream-name"
	info.OriginModelName = "cline-pass/glm-5.2"

	out, err := ApplyClineUpstreamPin([]byte(`{"model":"mapped-upstream-name"}`), info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	provider := decodeBody(t, out)["provider"].(map[string]any)
	if got := strSlice(t, provider["only"]); !equalStrings(got, []string{"alibaba"}) {
		t.Fatalf("应回退到 OriginModelName 命中配置, 实际 %v", got)
	}
}

// 非法 JSON 请求体不能阻断转发
func TestApplyClineUpstreamPinInvalidJSONIsPassedThrough(t *testing.T) {
	info := newClineRelayInfo("cline-pass/glm-5.2", map[string]dto.ClineUpstreamPin{
		"cline-pass/glm-5.2": {Upstreams: []string{"alibaba"}, PinMode: "strict"},
	})
	input := []byte("not-json")
	out, err := ApplyClineUpstreamPin(input, info)
	if err != nil {
		t.Fatalf("不应报错: %v", err)
	}
	if string(out) != string(input) {
		t.Fatalf("非法 JSON 应原样放行, got %s", out)
	}
}

// 钉回私有落点时不能带 has 或区域规则：该落点不声明任何能力，带了就再也匹配不到。
func TestApplyClineUpstreamPinToPrivateUpstreamOmitsCapabilities(t *testing.T) {
	info := newClineRelayInfo("cline-pass/model-a", map[string]dto.ClineUpstreamPin{
		"cline-pass/model-a": {Upstreams: []string{ClinePrivateUpstream}, PinMode: "strict"},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/model-a"}`), info)
	require.NoError(t, err)
	gateway := decodeBody(t, out)["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	assert.Equal(t, []string{ClinePrivateUpstream}, strSlice(t, gateway["only"]))
	assert.NotContains(t, gateway, "has")
	assert.NotContains(t, gateway, "inferenceRegion")
	require.NotNil(t, info.ClineUpstream)
	assert.Empty(t, info.ClineUpstream.Capabilities)
	assert.False(t, info.ClineUpstream.Region)
}

// 显式 inference_region=off 时不发区域规则，其余取值仍然照常下发。
func TestApplyClineUpstreamPinInferenceRegionToggle(t *testing.T) {
	off := newClineRelayInfo("cline-pass/model-a", map[string]dto.ClineUpstreamPin{
		"cline-pass/model-a": {Upstreams: []string{"deepseek"}, InferenceRegion: ClineInferenceRegionOff},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/model-a"}`), off)
	require.NoError(t, err)
	gateway := decodeBody(t, out)["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	assert.NotContains(t, gateway, "inferenceRegion")
	assert.False(t, off.ClineUpstream.Region)

	on := newClineRelayInfo("cline-pass/model-a", map[string]dto.ClineUpstreamPin{
		"cline-pass/model-a": {Upstreams: []string{"deepseek"}},
	})
	out, err = ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/model-a"}`), on)
	require.NoError(t, err)
	gateway = decodeBody(t, out)["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	assert.Equal(t, map[string]any{
		"scope": "global",
		"providers": map[string]any{
			ClinePrivateUpstream: map[string]any{"scope": "zone", "geoRegion": "us"},
		},
	}, gateway["inferenceRegion"])
	assert.True(t, on.ClineUpstream.Region)
}

// 普通上游仍然要带 has，否则订阅模型会忽略 only；默认值不能与共享切片共用底层数组。
func TestApplyClineUpstreamPinToNamedUpstreamKeepsCapabilities(t *testing.T) {
	info := newClineRelayInfo("cline-pass/model-a", map[string]dto.ClineUpstreamPin{
		"cline-pass/model-a": {Upstreams: []string{"deepseek"}, PinMode: "strict"},
	})
	out, err := ApplyClineUpstreamPin([]byte(`{"model":"cline-pass/model-a"}`), info)
	require.NoError(t, err)
	gateway := decodeBody(t, out)["providerOptions"].(map[string]any)["gateway"].(map[string]any)
	assert.Equal(t, ClinePinCapabilities, strSlice(t, gateway["has"]))
	assert.NotSame(t, &ClinePinCapabilities[0], &info.ClineUpstream.Capabilities[0])
}
