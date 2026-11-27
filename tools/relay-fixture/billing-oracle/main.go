package main

import (
	"bufio"
	"fmt"
	"math"
	"os"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/shopspring/decimal"
)

type input struct {
	Kind    string                  `json:"kind"`
	Expr    string                  `json:"expr"`
	Expression string               `json:"expression"`
	Params  billingexpr.TokenParams `json:"params"`
	Request struct {
		Headers    map[string]string `json:"headers"`
		Body       any               `json:"body"`
		Usage      map[string]any    `json:"usage"`
		ImageCount *int              `json:"image_count"`
	} `json:"request"`
	Snapshot  *billingexpr.BillingSnapshot `json:"snapshot"`
	Value     any                          `json:"value"`
	Operation string                       `json:"operation"`
	Usage *dto.Usage                       `json:"usage"`
	IsClaude bool                          `json:"is_claude"`
	UsedVars map[string]bool                `json:"used_vars"`
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 64<<10), 4<<20)
	writer := bufio.NewWriter(os.Stdout)
	defer writer.Flush()
	for scanner.Scan() {
		var row input
		out := map[string]any{}
		if err := common.Unmarshal(scanner.Bytes(), &row); err != nil {
			out["ok"], out["error"] = false, err.Error()
		} else {
			out = evaluate(row)
		}
		data, err := common.Marshal(out)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if _, err := writer.Write(append(data, '\n')); err != nil {
			os.Exit(1)
		}
		if err := writer.Flush(); err != nil {
			os.Exit(1)
		}
	}
	if scanner.Err() != nil {
		os.Exit(1)
	}
}

func evaluate(row input) map[string]any {
	out := map[string]any{"ok": false}
	if row.Expr == "" {row.Expr = row.Expression}
	if row.Kind == "normalize" {out["ok"], out["params"] = true, service.BuildTieredTokenParams(row.Usage, row.IsClaude, row.UsedVars); return out}
	if row.Kind == "quota" {
		text := fmt.Sprint(row.Value)
		if row.Operation == "decimal" || row.Operation == "wallet" {
			value, err := decimal.NewFromString(text)
			if err != nil {
				out["error"] = err.Error()
				return out
			}
			if row.Operation == "wallet" {
				quota, err := common.WalletQuotaFromDecimalStrict(value)
				out["quota"] = quota
				if err != nil {
					out["error"] = err.Error()
					return out
				}
				out["ok"] = true
				return out
			}
			quota, clamp := common.QuotaFromDecimalChecked(value)
			out["ok"], out["quota"] = true, quota
			if clamp != nil {
				out["clamp"] = safeClamp(clamp)
			}
			return out
		}
		value, err := strconv.ParseFloat(text, 64)
		if err != nil {
			out["error"] = err.Error()
			return out
		}
		var quota int
		var clamp *common.QuotaClamp
		if row.Operation == "truncate" {
			quota, clamp = common.QuotaFromFloatChecked(value)
		} else {
			quota, clamp = common.QuotaRoundChecked(value)
		}
		out["ok"], out["quota"] = true, quota
		if clamp != nil {
			out["clamp"] = safeClamp(clamp)
		}
		return out
	}
	var body []byte
	if value, ok := row.Request.Body.(string); ok {body = []byte(value)} else if row.Request.Body != nil {body, _ = common.Marshal(row.Request.Body)}
	request := billingexpr.RequestInput{Headers: row.Request.Headers, Body: body, Usage: row.Request.Usage, ImageCount: row.Request.ImageCount}
	cost, trace, err := billingexpr.RunExprWithRequest(row.Expr, row.Params, request)
	if err != nil {
		out["error"] = err.Error()
		return out
	}
	out["ok"], out["cost"], out["trace"], out["used_vars"] = true, cost, trace, billingexpr.UsedVars(row.Expr)
	out["used_usage_keys"], out["fixed_pricing"], out["version"] = billingexpr.UsedUsageKeys(row.Expr), billingexpr.UsesFixedPricingByHash(row.Expr, billingexpr.ExprHashString(row.Expr)), billingexpr.ExprVersion(row.Expr)
	if row.Snapshot != nil {
		snapshot := *row.Snapshot
		if snapshot.ExprString == "" {
			snapshot.ExprString = row.Expr
		}
		if snapshot.ExprHash == "" {
			snapshot.ExprHash = billingexpr.ExprHashString(snapshot.ExprString)
		}
		result, err := billingexpr.ComputeTieredQuotaWithRequest(&snapshot, row.Params, request)
		if err != nil {
			out["ok"], out["error"] = false, err.Error()
			return out
		}
		out["settlement"] = result
		out["result"] = result
		if result.Clamp != nil {
			out["clamp"] = safeClamp(result.Clamp)
		}
	}
	return out
}

func safeClamp(clamp *common.QuotaClamp) map[string]any {
	out := clamp.AuditMap()
	if math.IsNaN(clamp.Original) {
		out["original"] = "NaN"
	} else if math.IsInf(clamp.Original, 1) {
		out["original"] = "+Inf"
	} else if math.IsInf(clamp.Original, -1) {
		out["original"] = "-Inf"
	}
	return out
}

