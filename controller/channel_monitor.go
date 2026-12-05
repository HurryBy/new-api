package controller

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	lmfpd "github.com/Ikaleio/dubias/sdk/go"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/modelfingerprint"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"golang.org/x/sync/errgroup"
)

const channelMonitorTaskType = model.SystemTaskTypeChannelMonitor

type channelMonitorResult struct {
	CheckedAt        int64           `json:"checked_at"`
	LatencyMS        int64           `json:"latency_ms"`
	PelicanHTML      string          `json:"pelican_html"`
	PelicanError     string          `json:"pelican_error"`
	Fingerprint      *lmfpd.Analysis `json:"fingerprint"`
	FingerprintError string          `json:"fingerprint_error"`
	Verdict          string          `json:"verdict"`
	Warning          string          `json:"warning"`
	DataBuiltAt      string          `json:"data_built_at"`
}

type channelMonitorView struct {
	ID                  int                   `json:"id"`
	Model               string                `json:"model"`
	DisplayName         string                `json:"display_name"`
	Enabled             bool                  `json:"enabled"`
	IntervalMinutes     int                   `json:"interval_minutes"`
	NextRunAt           int64                 `json:"next_run_at"`
	ExpectedFingerprint string                `json:"expected_fingerprint"`
	RunStatus           string                `json:"run_status"`
	Result              *channelMonitorResult `json:"result"`
	Config              *model.ChannelMonitor `json:"config,omitempty"`
}

func GetChannelStatus(c *gin.Context)        { listChannelStatus(c, false) }
func GetChannelMonitorConfig(c *gin.Context) { listChannelStatus(c, true) }

func listChannelStatus(c *gin.Context, admin bool) {
	rows, err := model.ListChannelMonitors(!admin)
	if err != nil {
		common.ApiErrorT(c, "Failed to load channel monitors")
		return
	}
	lease, err := model.CurrentChannelMonitorLease()
	if err != nil {
		common.ApiErrorT(c, "Failed to load channel monitors")
		return
	}
	now := time.Now().Unix()
	views := make([]channelMonitorView, 0, len(rows))
	for _, row := range rows {
		view := channelMonitorView{
			ID: row.ID, Model: row.Model, DisplayName: row.DisplayName,
			Enabled: row.Enabled, IntervalMinutes: row.IntervalMinutes,
			NextRunAt: row.NextRunAt, ExpectedFingerprint: row.ExpectedFingerprint,
			RunStatus: row.RunStatus(lease, now),
		}
		if row.Result != "" {
			var result channelMonitorResult
			if common.UnmarshalJsonStr(row.Result, &result) == nil && result.CheckedAt > 0 {
				view.Result = &result
			}
		}
		if admin {
			view.Config = &row
		}
		views = append(views, view)
	}
	c.Header("Cache-Control", "no-store")
	common.ApiSuccess(c, views)
}

func GetChannelMonitorOptions(c *gin.Context) {
	var channels []struct {
		ID     int    `json:"id"`
		Name   string `json:"name"`
		Models string `json:"models"`
	}
	if err := model.DB.Model(&model.Channel{}).Select("id", "name", "models").Order("id desc").Scan(&channels).Error; err != nil {
		common.ApiErrorT(c, "Failed to load channel monitors")
		return
	}
	common.ApiSuccess(c, channels)
}

func SaveChannelMonitor(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	var row model.ChannelMonitor
	if c.ShouldBindJSON(&row) != nil {
		common.ApiErrorT(c, "Invalid monitor configuration")
		return
	}
	row.Model = strings.TrimSpace(row.Model)
	row.DisplayName = strings.TrimSpace(row.DisplayName)
	row.ExpectedFingerprint = strings.TrimSpace(row.ExpectedFingerprint)
	row.WarningText = strings.TrimSpace(row.WarningText)
	if row.ID < 0 || row.ChannelID <= 0 || row.Model == "" || utf8.RuneCountInString(row.Model) > 180 ||
		row.DisplayName == "" || utf8.RuneCountInString(row.DisplayName) > 191 ||
		row.ExpectedFingerprint == "" || utf8.RuneCountInString(row.ExpectedFingerprint) > 191 || utf8.RuneCountInString(row.WarningText) > 2000 ||
		row.Revision < 0 || row.Revision >= 1<<53-1 || row.IntervalMinutes < 5 || row.IntervalMinutes > 10080 || row.NextRunAt < 0 || row.NextRunAt > time.Now().AddDate(1, 0, 0).Unix() {
		common.ApiErrorT(c, "Invalid monitor configuration")
		return
	}
	channel, err := model.GetChannelById(row.ChannelID, false)
	if err != nil || !slices.Contains(channel.GetModels(), row.Model) {
		common.ApiErrorT(c, "Select a model configured on this channel")
		return
	}
	if !channelMonitorSupportsChat(channel, row.Model) {
		common.ApiErrorT(c, "This monitor requires a text generation model")
		return
	}
	if row.ID == 0 {
		var count int64
		if model.DB.Model(&model.ChannelMonitor{}).Count(&count).Error != nil || count >= 100 {
			common.ApiErrorT(c, "Channel monitor limit reached")
			return
		}
	}
	if err := model.SaveChannelMonitor(&row); err != nil {
		common.ApiErrorT(c, "Monitor could not be saved; check for duplicates or refresh")
		return
	}
	common.ApiSuccess(c, row)
}

func DeleteChannelMonitor(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid monitor configuration")
		return
	}
	if model.DeleteChannelMonitor(id) != nil {
		common.ApiErrorT(c, "Failed to delete channel monitor")
		return
	}
	common.ApiSuccess(c, nil)
}

func RunChannelMonitor(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid monitor configuration")
		return
	}
	if model.RequestChannelMonitorRun(id) != nil {
		common.ApiErrorT(c, "Monitor not found or disabled")
		return
	}
	if _, _, err := service.EnqueueSystemTask(channelMonitorTaskType, nil); err != nil {
		common.ApiErrorT(c, "Failed to queue channel monitor")
		return
	}
	common.ApiSuccess(c, nil)
}

type channelMonitorHandler struct{}

func (channelMonitorHandler) Type() string            { return channelMonitorTaskType }
func (channelMonitorHandler) Interval() time.Duration { return 15 * time.Second }
func (channelMonitorHandler) NewPayload() any         { return nil }
func (channelMonitorHandler) Enabled() bool {
	rows, err := model.DueChannelMonitors(time.Now().Unix())
	return err == nil && len(rows) > 0
}

func (channelMonitorHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	rows, err := model.DueChannelMonitors(time.Now().Unix())
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, errors.New("Failed to load channel monitors"))
		return
	}
	userID, err := resolveChannelTestUserID(nil)
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, errors.New("Channel monitor requires an administrator account"))
		return
	}
	workers, workerCtx := errgroup.WithContext(ctx)
	workers.SetLimit(3)
	for _, row := range rows {
		workers.Go(func() error {
			if workerCtx.Err() != nil {
				return workerCtx.Err()
			}
			claimed, err := model.ClaimChannelMonitor(&row, time.Now().Unix(), task.TaskID)
			if err != nil {
				return errors.New("Failed to queue channel monitor")
			}
			if !claimed {
				return nil
			}
			result := runChannelMonitor(workerCtx, row, userID)
			if workerCtx.Err() != nil {
				return workerCtx.Err()
			}
			encoded, err := common.Marshal(result)
			// Stay within MySQL TEXT's byte limit, including JSON escaping.
			if err == nil && len(encoded) > 60<<10 {
				result.PelicanHTML = ""
				result.PelicanError = "Pelican output exceeded the display limit"
				encoded, err = common.Marshal(result)
			}
			if err == nil {
				err = model.StoreChannelMonitorResult(row, string(encoded))
			}
			if err != nil {
				return errors.New("Failed to save channel monitor result")
			}
			return nil
		})
	}
	if err := workers.Wait(); err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
}

func runChannelMonitor(ctx context.Context, row model.ChannelMonitor, userID int) channelMonitorResult {
	result := channelMonitorResult{CheckedAt: time.Now().Unix(), Verdict: "inconclusive"}
	channel, err := model.GetChannelById(row.ChannelID, true)
	if err != nil || channel.Status != common.ChannelStatusEnabled || !slices.Contains(channel.GetModels(), row.Model) {
		result.PelicanError = "Channel unavailable or model removed"
		result.FingerprintError = result.PelicanError
		return result
	}
	start := time.Now()
	result.PelicanHTML, err = requestChannelMonitorText(ctx, channel, userID, row.Model, "Pelican test", "Generate an SVG of a pelican riding a bicycle. Return a single HTML page.")
	result.LatencyMS = time.Since(start).Milliseconds()
	if err != nil {
		result.PelicanError = err.Error()
	}
	detector, err := modelfingerprint.Load()
	if err != nil {
		result.FingerprintError = "Local fingerprint data unavailable"
		return result
	}
	result.DataBuiltAt = detector.BuiltAt()
	challenges, err := lmfpd.GenerateChallenges(3)
	if err != nil {
		result.FingerprintError = "Fingerprint probe failed"
		return result
	}
	outputs := make([]lmfpd.Output, 0, 3)
	for _, challenge := range challenges {
		text, err := requestChannelMonitorText(ctx, channel, userID, row.Model, "Model fingerprint", challenge.Prompt)
		if err != nil {
			result.FingerprintError = err.Error()
			return result
		}
		outputs = append(outputs, lmfpd.Output{Text: text, ExpectedCount: challenge.ExpectedCount})
	}
	analysis, err := detector.Analyze(outputs, true)
	if err != nil {
		result.FingerprintError = "Fingerprint probe failed"
		return result
	}
	// Publish only the leading candidates, never raw fingerprint replies or
	// upstream errors (which can contain credentials and private endpoints).
	analysis.Results = analysis.Results[:min(len(analysis.Results), 5)]
	result.Fingerprint = analysis
	result.Verdict = channelMonitorVerdict(analysis, row.ExpectedFingerprint)
	if result.Verdict == "mismatch" {
		result.Warning = row.WarningText
	}
	return result
}

func channelMonitorVerdict(analysis *lmfpd.Analysis, expected string) string {
	if analysis == nil || analysis.Decision != "scored" || analysis.UsedOutputs != 3 || analysis.Prediction == "" || strings.TrimSpace(expected) == "" {
		return "inconclusive"
	}
	// An administrator's literal, case-insensitive substring must occur in the
	// top prediction, not in an arbitrary low-ranked candidate in the bank.
	needle := strings.ToLower(strings.TrimSpace(expected))
	if strings.Contains(strings.ToLower(analysis.Prediction), needle) || strings.Contains(strings.ToLower(analysis.PredictionName), needle) {
		return "match"
	}
	return "mismatch"
}
