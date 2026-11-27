package common

import (
	"bytes"
	"encoding/json"
	"io"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// Cline Pass 渠道的「钉上游渠道」实现。
//
// 语义移植自 dsh-cline-pass 的 lib/protocol.js（injectPrefs / buildAttempts）：
// 网关有两条管道，对 pin 的写法不同——
//   - direct（OpenRouter）：顶层 provider.only / provider.order / provider.sort
//   - planner（Vercel AI Gateway）：只有 providerOptions.gateway.* 会被识别
// new-api 在转发前无法预知这通请求会落到哪条管道，因此两种写法同时下发，
// 各自忽略对方不认识的字段（与 dsh-cline-pass 处理未知管道的行为一致）。
//
// planner 管道还有一个前置条件：钉选必须同时下发区域规则
// providerOptions.gateway.inferenceRegion，把私有落点按 zone 排除掉，网关才会
// 真正按 only 选择上游。
//
// 历史（2026-10 ~ 2026-11-03）：当时只靠能力过滤 providerOptions.gateway.has
// 就能把私有落点排除掉；2026-11-04 起网关改了规划策略，has 对私有落点不再生效
// （任意 has 组合都仍落到 openai-compatible-private），只有区域规则仍然有效。
// 用同一凭据实测：inferenceRegion 稳定命中 deepseek，仅有 only/has 全部落私有。

// ClinePinCapabilities 是钉选默认携带的网关能力过滤。
//
// 现在它的作用只是收窄公开候选，不再负责排除私有落点（那由区域规则负责）。
// 取值按网关实际能匹配的最小集合下发，避免把候选筛空；历史默认的 tool-use /
// reasoning / structured-output 并非所有落点都声明，已收窄。
var ClinePinCapabilities = []string{"implicit-caching", "vision"}

// ClinePrivateUpstream 是网关的私有落点。区域规则把它限制在 zone 内即可排除，
// 因此钉回私有落点时不能下发区域规则。
const ClinePrivateUpstream = "openai-compatible-private"

// ClineInferenceRegionOff 表示钉选不附带区域规则（需要钉私有落点时使用）。
const ClineInferenceRegionOff = "off"

// clinePrivateRegion 是钉选下发的区域规则：全局候选，但私有落点被限制在 zone/us。
// 实测该规则是唯一仍然生效的「排除私有落点」手段。
func clinePrivateRegion() map[string]any {
	return map[string]any{
		"scope": "global",
		"providers": map[string]any{
			ClinePrivateUpstream: map[string]any{"scope": "zone", "geoRegion": "us"},
		},
	}
}

// ClinePinInferenceRegion 返回钉选下发的区域规则，供探测路径复用同一份定义。
func ClinePinInferenceRegion() map[string]any {
	return clinePrivateRegion()
}

// clinePinAppliesRegion 判断这次钉选是否该附带区域规则。
// 钉私有落点、或显式关闭时不发；其余情况默认下发。
func clinePinAppliesRegion(pin dto.ClineUpstreamPin, upstreams []string) bool {
	if strings.EqualFold(strings.TrimSpace(pin.InferenceRegion), ClineInferenceRegionOff) {
		return false
	}
	return len(upstreams) > 0 && !pinnedOnlyToPrivate(upstreams)
}

// clineOpenRouterSort 把三种排序指标名映射为 OpenRouter 的线上取值。
var clineOpenRouterSort = map[string]string{
	"cost": "price",
	"ttft": "latency",
	"tps":  "throughput",
}

// normalizeClineSort 归一化排序配置：空串与 "none" 都表示不排序。
func normalizeClineSort(value string) string {
	sort := strings.TrimSpace(value)
	if sort == "" || sort == "none" {
		return ""
	}
	return sort
}

// pinnedOnlyToPrivate 判断配置的钉选是否只指向私有落点。
func pinnedOnlyToPrivate(upstreams []string) bool {
	if len(upstreams) == 0 {
		return false
	}
	for _, upstream := range upstreams {
		if upstream != ClinePrivateUpstream {
			return false
		}
	}
	return true
}

// ClinePinCapabilitiesFor 返回钉到这些上游时该下发的能力过滤。
// 只钉私有落点时返回 nil（不发 has），其余情况返回默认过滤。
func ClinePinCapabilitiesFor(upstreams []string) []string {
	if pinnedOnlyToPrivate(upstreams) {
		return nil
	}
	return slices.Clone(ClinePinCapabilities)
}

// normalizeClineCapabilities 归一化能力过滤：去空白、去重并保持顺序。
func normalizeClineCapabilities(capabilities []string) []string {
	if len(capabilities) == 0 {
		return slices.Clone(ClinePinCapabilities)
	}
	result := make([]string, 0, len(capabilities))
	for _, name := range capabilities {
		name = strings.TrimSpace(name)
		if name == "" || slices.Contains(result, name) {
			continue
		}
		result = append(result, name)
	}
	if len(result) == 0 {
		return slices.Clone(ClinePinCapabilities)
	}
	return result
}

// filterClineUpstreams 去重并剔除被排除的供应商，保持配置顺序。
func filterClineUpstreams(upstreams, exclude []string) []string {
	if len(upstreams) == 0 {
		return nil
	}
	excluded := make(map[string]struct{}, len(exclude))
	for _, name := range exclude {
		if name = strings.TrimSpace(name); name != "" {
			excluded[name] = struct{}{}
		}
	}
	seen := make(map[string]struct{}, len(upstreams))
	result := make([]string, 0, len(upstreams))
	for _, name := range upstreams {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		if _, dup := seen[name]; dup {
			continue
		}
		if _, skip := excluded[name]; skip {
			continue
		}
		seen[name] = struct{}{}
		result = append(result, name)
	}
	return result
}

// lookupClinePin 按上游模型名取出钉选配置，回退到用户请求的原始模型名。
func lookupClinePin(info *RelayInfo) (dto.ClineUpstreamPin, bool) {
	if info == nil || len(info.ChannelSetting.ClineUpstreamPins) == 0 {
		return dto.ClineUpstreamPin{}, false
	}
	pins := info.ChannelSetting.ClineUpstreamPins
	for _, key := range []string{info.UpstreamModelName, info.OriginModelName} {
		if key == "" {
			continue
		}
		if pin, ok := pins[key]; ok {
			return pin, true
		}
	}
	return dto.ClineUpstreamPin{}, false
}

// ApplyClineUpstreamPin 依据渠道上按模型配置的钉选，重写出站请求体。
// 非 Cline 渠道、未配置该模型、或配置为空时原样返回。
func ApplyClineUpstreamPin(jsonData []byte, info *RelayInfo) ([]byte, error) {
	if info == nil || info.ChannelType != constant.ChannelTypeCline {
		return jsonData, nil
	}
	pin, ok := lookupClinePin(info)
	if !ok {
		return jsonData, nil
	}
	wanted := filterClineUpstreams(pin.Upstreams, pin.Exclude)
	sort := normalizeClineSort(pin.Sort)
	if len(wanted) == 0 && sort == "" {
		return jsonData, nil
	}

	body := make(map[string]any)
	if err := json.Unmarshal(jsonData, &body); err != nil {
		// 非 JSON 请求体：不阻断转发，原样放行
		return jsonData, nil
	}

	// strict：只钉第一个；preferred：按顺序下发，交给网关在首个 token 前故障转移
	strict := !strings.EqualFold(strings.TrimSpace(pin.PinMode), "preferred")
	head := ""
	var rest []string
	if len(wanted) > 0 {
		head = wanted[0]
		if !strict {
			rest = wanted[1:]
		}
	}
	capabilities := normalizeClineCapabilities(pin.Capabilities)
	// 私有落点不声明任何能力，带 has 的 only 匹配不到它，区域规则也会把它排除；
	// 只有单独下发 only 才能钉回去（实测订阅模型可行，直连模型本身就不支持该落点）。
	if pinnedOnlyToPrivate(wanted) {
		capabilities = nil
	}
	region := clinePinAppliesRegion(pin, wanted)
	if len(wanted) > 0 {
		info.recordClinePinRequest(wanted, capabilities, region)
	}

	injectClineGatewayPin(body, head, rest, wanted, capabilities, strict, sort, region)
	injectClineProviderPin(body, head, rest, wanted, strict, sort)

	out, err := json.Marshal(body)
	if err != nil {
		return jsonData, nil
	}
	return out, nil
}

// ApplyClineUpstreamPinReader 仅在有有效钉选时读取并重写 JSON 请求体。
// 无需钉选时保留原 reader；重写后返回可再次读取的 reader。
func ApplyClineUpstreamPinReader(body io.Reader, info *RelayInfo) io.Reader {
	if body == nil || info == nil || info.ChannelType != constant.ChannelTypeCline {
		return body
	}
	// Most requests have no matching pin. Preserve the original storage and its
	// replay metadata instead of copying a potentially disk-backed agent context.
	pin, ok := lookupClinePin(info)
	if !ok || len(filterClineUpstreams(pin.Upstreams, pin.Exclude)) == 0 && normalizeClineSort(pin.Sort) == "" {
		return body
	}
	raw, err := io.ReadAll(body)
	if err != nil {
		return bytes.NewReader(raw)
	}
	rewritten, err := ApplyClineUpstreamPin(raw, info)
	if err != nil || bytes.Equal(rewritten, raw) {
		return bytes.NewReader(raw)
	}
	return bytes.NewReader(rewritten)
}

// injectClineGatewayPin 写入 planner 管道认的 providerOptions.gateway.*
//
// capabilities 只是收窄公开候选；真正把请求钉到 only 上的前提是区域规则
// inferenceRegion（见 ClinePinCapabilities 上方的说明）。只配置了 sort 时
// 两个都不写，否则会额外收窄上游、改变原本只是排序的语义。
func injectClineGatewayPin(body map[string]any, head string, rest, allowed, capabilities []string, strict bool, sort string, region bool) {
	gateway := make(map[string]any, 4)
	switch {
	case head != "" && strict:
		gateway["only"] = []string{head}
	case head != "":
		gateway["order"] = append([]string{head}, rest...)
		gateway["only"] = allowed
	case len(allowed) > 0:
		gateway["only"] = allowed
	}
	if len(gateway) > 0 && len(capabilities) > 0 {
		gateway["has"] = capabilities
	}
	if len(gateway) > 0 && region {
		gateway["inferenceRegion"] = clinePrivateRegion()
	}
	if sort != "" {
		gateway["sort"] = sort
	}
	if len(gateway) == 0 {
		return
	}
	options, ok := body["providerOptions"].(map[string]any)
	if !ok || options == nil {
		options = make(map[string]any, 1)
	}
	merged := make(map[string]any, len(gateway)+1)
	if existing, ok := options["gateway"].(map[string]any); ok {
		for k, v := range existing {
			merged[k] = v
		}
	}
	for k, v := range gateway {
		merged[k] = v
	}
	options["gateway"] = merged
	body["providerOptions"] = options
}

// injectClineProviderPin 写入 direct(OpenRouter) 管道认的顶层 provider.*
func injectClineProviderPin(body map[string]any, head string, rest, allowed []string, strict bool, sort string) {
	provider := make(map[string]any, 3)
	if existing, ok := body["provider"].(map[string]any); ok {
		for k, v := range existing {
			provider[k] = v
		}
	}
	switch {
	case head != "" && strict:
		provider["only"] = []string{head}
	case head != "":
		provider["order"] = append([]string{head}, rest...)
		provider["only"] = allowed
	case len(allowed) > 0:
		provider["only"] = allowed
	}
	if sort != "" {
		if mapped, ok := clineOpenRouterSort[sort]; ok {
			provider["sort"] = mapped
		} else {
			provider["sort"] = sort
		}
	}
	if len(provider) == 0 {
		return
	}
	body["provider"] = provider
}
