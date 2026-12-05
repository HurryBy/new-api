package controller

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	lmfpd "github.com/Ikaleio/dubias/sdk/go"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/modelfingerprint"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestChannelMonitorVerdictRequiresCompleteEvidence(t *testing.T) {
	for _, tc := range []struct {
		name, decision, expected, prediction, want string
		count                                      int
	}{
		{"literal substring", "scored", "CLAUDE", "claude-opus-4", "match", 3},
		{"different model", "scored", "gpt-5", "claude-opus-4", "mismatch", 3},
		{"not a regex", "scored", "claude.*", "claude-opus-4", "mismatch", 3},
		{"partial samples", "partial", "gpt", "claude", "inconclusive", 2},
		{"unscorable", "unscorable", "gpt", "", "inconclusive", 0},
		{"no expected model", "scored", " ", "claude", "inconclusive", 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			analysis := &lmfpd.Analysis{Decision: tc.decision, UsedOutputs: tc.count, Prediction: tc.prediction,
				Results: []lmfpd.AnalysisResult{{Model: tc.prediction}, {Model: tc.expected}}}
			assert.Equal(t, tc.want, channelMonitorVerdict(analysis, tc.expected))
		})
	}
	assert.Equal(t, "inconclusive", channelMonitorVerdict(nil, "gpt"))
}

func TestChannelMonitorRepliesPreserveVisibleText(t *testing.T) {
	for _, tc := range []struct {
		name, body, want string
		fail             bool
	}{
		{"chat", `{"choices":[{"message":{"content":"<svg/>"},"finish_reason":"stop"}]}`, "<svg/>", false},
		{"anthropic", `{"content":[{"type":"thinking","thinking":"secret"},{"type":"text","text":"visible"}]}`, "visible", false},
		{"gemini", `{"candidates":[{"content":{"parts":[{"thought":true,"text":"secret"},{"text":"visible"}]}}]}`, "visible", false},
		{"responses", `{"output":[{"type":"reasoning","content":[{"text":"secret"}]},{"type":"message","content":[{"type":"output_text","text":"visible"}]}]}`, "visible", false},
		{"stream", "data: {\"choices\":[{\"delta\":{\"content\":\"one \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"two\"}}]}\n\ndata: [DONE]\n", "one two", false},
		{"responses completion replaces deltas", "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"hello\"}]}]}}\n", "hello", false},
		{"truncation", `{"choices":[{"message":{"content":"partial"},"finish_reason":"length"}]}`, "", true},
		{"error", `{"error":{"message":"private key"}}`, "", true},
		{"empty", `{}`, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			text, err := channelMonitorReply([]byte(tc.body))
			if tc.fail {
				require.Error(t, err)
				assert.NotContains(t, err.Error(), "private key")
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.want, text)
		})
	}
}

func TestChannelMonitorLocalDetectorAndRequestBudgets(t *testing.T) {
	detector, err := modelfingerprint.Load()
	require.NoError(t, err)
	assert.NotEmpty(t, detector.BuiltAt())
	challenges, err := lmfpd.GenerateChallenges(3)
	require.NoError(t, err)
	require.Len(t, challenges, 3)
	outputs := make([]lmfpd.Output, 3)
	for i, challenge := range challenges {
		assert.NotEmpty(t, challenge.Prompt)
		outputs[i] = lmfpd.Output{Text: "refusal", ExpectedCount: challenge.ExpectedCount}
	}
	analysis, err := detector.Analyze(outputs, true)
	require.NoError(t, err)
	assert.Equal(t, "inconclusive", channelMonitorVerdict(analysis, "gpt"))
	fixtureBytes, err := os.ReadFile("testdata/channel-monitor/fingerprint.json")
	require.NoError(t, err)
	var fixture struct {
		Outputs     []lmfpd.Output `json:"outputs"`
		Prediction  string         `json:"prediction"`
		Probability float64        `json:"probability"`
	}
	require.NoError(t, common.Unmarshal(fixtureBytes, &fixture))
	analysis, err = detector.Analyze(fixture.Outputs, true)
	require.NoError(t, err)
	assert.Equal(t, fixture.Prediction, analysis.Prediction)
	require.NotNil(t, analysis.Probability)
	assert.InDelta(t, fixture.Probability, *analysis.Probability, 1e-6)
	for _, endpoint := range []string{"openai", "openai-response", "anthropic", "gemini"} {
		t.Run(endpoint, func(t *testing.T) {
			channel := &model.Channel{Type: constant.ChannelTypeOpenAI}
			req := buildTestRequest("test-model", endpoint, channel, false)
			probe := channelStatusProbe{Prompt: "pelican prompt"}
			require.NoError(t, probe.prepare(req))
			encoded, err := common.Marshal(req)
			require.NoError(t, err)
			assert.Contains(t, string(encoded), "pelican prompt")
			assert.Contains(t, string(encoded), "8192")
		})
	}
	probe := channelStatusProbe{}
	assert.Error(t, probe.prepare(&dto.EmbeddingRequest{}))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w := &channelProbeRecorder{ResponseRecorder: httptest.NewRecorder(), cancel: cancel}
	_, err = w.Write(bytes.Repeat([]byte("x"), channelMonitorMaxResponseBytes+1))
	assert.Error(t, err)
	assert.ErrorIs(t, ctx.Err(), context.Canceled)
}

func TestChannelMonitorRunsThroughConfiguredChannel(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.ChannelMonitor{}, &model.SystemTask{}, &model.SystemTaskLock{}))
	logEnabled := common.LogConsumeEnabled
	common.LogConsumeEnabled = false
	t.Cleanup(func() { common.LogConsumeEnabled = logEnabled })
	service.InitHttpClient()
	user := model.User{Username: "monitor-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", Quota: 10000}
	user.SetSetting(dto.UserSetting{AcceptUnsetRatioModel: true})
	require.NoError(t, db.Create(&user).Error)
	fixtureBytes, err := os.ReadFile("testdata/channel-monitor/fingerprint.json")
	require.NoError(t, err)
	var fixture struct {
		Outputs []lmfpd.Output `json:"outputs"`
	}
	require.NoError(t, common.Unmarshal(fixtureBytes, &fixture))
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/chat/completions", r.URL.Path)
		assert.Equal(t, "Bearer monitor-test-key", r.Header.Get("Authorization"))
		var request dto.GeneralOpenAIRequest
		if !assert.NoError(t, common.DecodeJson(r.Body, &request)) {
			http.Error(w, "invalid", 400)
			return
		}
		assert.Equal(t, "mapped-upstream-model", request.Model)
		assert.Equal(t, uint(8192), *request.MaxTokens)
		index := int(calls.Add(1)) - 1
		text := "<html><body><svg><circle r='20'/></svg></body></html>"
		if index == 0 {
			assert.Contains(t, request.Messages[0].Content, "pelican riding a bicycle")
		} else {
			// Repeat the saved model reply to satisfy each randomized challenge's
			// count. The first requested numbers preserve its reference pattern.
			text = strings.Repeat(fixture.Outputs[(index-1)%3].Text+" ", 2)
		}
		body, err := common.Marshal(map[string]any{
			"model": request.Model, "choices": []any{map[string]any{"index": 0, "message": map[string]any{"role": "assistant", "content": text}, "finish_reason": "stop"}},
			"usage": map[string]int{"prompt_tokens": 40, "completion_tokens": 400, "total_tokens": 440},
		})
		if !assert.NoError(t, err) {
			http.Error(w, "invalid", 500)
			return
		}
		if request.IsStream(nil) {
			w.Header().Set("Content-Type", "text/event-stream")
			chunk, err := common.Marshal(map[string]any{
				"model":   request.Model,
				"choices": []any{map[string]any{"index": 0, "delta": map[string]any{"content": text}, "finish_reason": "stop"}},
				"usage":   map[string]int{"prompt_tokens": 40, "completion_tokens": 400, "total_tokens": 440},
			})
			if !assert.NoError(t, err) {
				return
			}
			_, _ = fmt.Fprintf(w, "data: %s\n\ndata: [DONE]\n\n", chunk)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
	}))
	defer server.Close()
	mapping := `{"public-model":"mapped-upstream-model"}`
	base := server.URL
	channel := model.Channel{Type: constant.ChannelTypeOpenAI, Key: "monitor-test-key", Name: "private upstream", Models: "public-model", Group: "default", Status: common.ChannelStatusEnabled, BaseURL: &base, ModelMapping: &mapping}
	require.NoError(t, db.Create(&channel).Error)
	monitor := model.ChannelMonitor{ChannelID: channel.Id, Model: "public-model", DisplayName: "Public model", Enabled: true, IntervalMinutes: 60, ExpectedFingerprint: "not-in-bank", WarningText: "Review this model"}
	require.NoError(t, model.SaveChannelMonitor(&monitor))
	assert.True(t, (channelMonitorHandler{}).Enabled())
	task, err := model.CreateSystemTask(channelMonitorTaskType, nil, nil)
	require.NoError(t, err)
	task, claimed, err := model.ClaimSystemTask(task.ID, channelMonitorTaskType, "monitor-test-runner", time.Now().Add(time.Minute).Unix())
	require.NoError(t, err)
	require.True(t, claimed)
	(channelMonitorHandler{}).Run(context.Background(), task, "monitor-test-runner")
	finished, err := model.GetSystemTaskByTaskID(task.TaskID)
	require.NoError(t, err)
	assert.Equal(t, model.SystemTaskStatusSucceeded, finished.Status)
	assert.False(t, (channelMonitorHandler{}).Enabled())
	rows, err := model.ListChannelMonitors(true)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	var result channelMonitorResult
	require.NoError(t, common.UnmarshalJsonStr(rows[0].Result, &result))
	assert.Equal(t, int32(4), calls.Load())
	assert.Empty(t, result.PelicanError)
	assert.Contains(t, result.PelicanHTML, "<svg>")
	assert.Empty(t, result.FingerprintError)
	require.NotNil(t, result.Fingerprint)
	assert.Equal(t, "scored", result.Fingerprint.Decision)
	assert.Equal(t, "mismatch", result.Verdict)
	assert.Equal(t, "Review this model", result.Warning)
	assert.Len(t, result.Fingerprint.Results, 5)
	encoded, err := common.Marshal(result)
	require.NoError(t, err)
	assert.NotContains(t, string(encoded), "monitor-test-key")
	assert.NotContains(t, string(encoded), server.URL)
	assert.NotContains(t, string(encoded), "mapped-upstream-model")
}

func TestChannelMonitorDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "monitor_test_"}})
			require.NoError(t, err)
			previous := model.DB
			model.DB = db
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&model.ChannelMonitor{}, &model.SystemTaskLock{}))
				model.DB = previous
				require.NoError(t, sqlDB.Close())
			})
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database: %s %s", dialect, version)
			require.NoError(t, db.AutoMigrate(&model.ChannelMonitor{}, &model.SystemTaskLock{}))
			row := model.ChannelMonitor{ChannelID: 71, Model: "model-a", DisplayName: "Public model", Enabled: true,
				IntervalMinutes: 5, ExpectedFingerprint: "claude", WarningText: "Custom warning"}
			require.NoError(t, model.SaveChannelMonitor(&row))
			require.NoError(t, db.AutoMigrate(&model.ChannelMonitor{}))
			require.NoError(t, db.AutoMigrate(&model.ChannelMonitor{}))
			duplicate := row
			duplicate.ID = 0
			assert.Error(t, model.SaveChannelMonitor(&duplicate))
			claimed, err := model.ClaimChannelMonitor(&row, 1000, "monitor-test")
			require.NoError(t, err)
			assert.True(t, claimed)
			claimed, err = model.ClaimChannelMonitor(&row, 1000, "monitor-test")
			require.NoError(t, err)
			assert.False(t, claimed)
			due, err := model.DueChannelMonitors(1299)
			require.NoError(t, err)
			assert.Empty(t, due)
			due, err = model.DueChannelMonitors(1300)
			require.NoError(t, err)
			assert.Len(t, due, 1)
			require.NoError(t, model.StoreChannelMonitorResult(row, `{"verdict":"match"}`))
			stale := row
			row.DisplayName = "Updated model"
			row.NextRunAt = time.Now().Add(time.Hour).Unix()
			require.NoError(t, model.SaveChannelMonitor(&row))
			require.NoError(t, model.StoreChannelMonitorResult(stale, `{"verdict":"mismatch"}`))
			assert.Error(t, model.SaveChannelMonitor(&stale))
			rows, err := model.ListChannelMonitors(false)
			require.NoError(t, err)
			require.Len(t, rows, 1)
			assert.Empty(t, rows[0].Result)
			assert.Equal(t, "Updated model", rows[0].DisplayName)
			require.NoError(t, model.RequestChannelMonitorRun(row.ID))
			rows, err = model.DueChannelMonitors(1)
			require.NoError(t, err)
			require.Len(t, rows, 1)
			assert.Greater(t, rows[0].Revision, row.Revision)
			row = rows[0]
			row.Enabled = false
			require.NoError(t, model.SaveChannelMonitor(&row))
			assert.Error(t, model.RequestChannelMonitorRun(row.ID))
			public, err := model.ListChannelMonitors(true)
			require.NoError(t, err)
			assert.Empty(t, public)
			require.NoError(t, model.DeleteChannelMonitor(row.ID))
			rows, err = model.ListChannelMonitors(false)
			require.NoError(t, err)
			assert.Empty(t, rows)
		})
	}
}

func TestChannelMonitorConfigurationAndPublicProjection(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.ChannelMonitor{}, &model.SystemTaskLock{}))
	channel := model.Channel{Name: "private upstream name", Key: "secret-upstream-key", Type: constant.ChannelTypeOpenAI, Models: "model-a", Status: common.ChannelStatusEnabled}
	require.NoError(t, db.Create(&channel).Error)
	config := model.ChannelMonitor{ChannelID: channel.Id, Model: "model-a", DisplayName: "Public model", IntervalMinutes: 60, ExpectedFingerprint: "gpt", Enabled: true}
	for _, tc := range []struct {
		name    string
		change  func(*model.ChannelMonitor)
		success bool
	}{
		{"reject excessive frequency", func(row *model.ChannelMonitor) { row.IntervalMinutes = 0 }, false},
		{"reject unlisted model", func(row *model.ChannelMonitor) { row.Model = "missing-model" }, false},
		{"reject empty fingerprint", func(row *model.ChannelMonitor) { row.ExpectedFingerprint = "  " }, false},
		{"reject invalid schedule", func(row *model.ChannelMonitor) { row.NextRunAt = time.Now().AddDate(2, 0, 0).Unix() }, false},
		{"save unicode warning", func(row *model.ChannelMonitor) { row.WarningText = strings.Repeat("请检查", 300) }, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			row := config
			tc.change(&row)
			body, err := common.Marshal(row)
			require.NoError(t, err)
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPut, "/api/channel/monitors", bytes.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			SaveChannelMonitor(c)
			var response struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
			assert.Equal(t, tc.success, response.Success, w.Body.String())
		})
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/channel-status", nil)
	GetChannelStatus(c)
	assert.Contains(t, w.Body.String(), "Public model")
	for _, private := range []string{"secret-upstream-key", "private upstream name", "channel_id", "config", "base_url"} {
		assert.NotContains(t, w.Body.String(), private)
	}
	assert.Equal(t, "no-store", w.Header().Get("Cache-Control"))
	assert.NotContains(t, w.Body.String(), fmt.Sprintf(`"channel_id":%d`, channel.Id))
}
