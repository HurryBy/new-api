package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// ChannelMonitor stores one administrator-published channel/model pair. Results
// are bounded JSON text, supported by every primary database dialect.
type ChannelMonitor struct {
	ID        int `json:"id" gorm:"primaryKey"`
	ChannelID int `json:"channel_id" gorm:"uniqueIndex:idx_channel_monitor_pair"`
	// 180 utf8mb4 characters plus channel_id fit the 767-byte index limit of
	// older supported MySQL installations using the COMPACT row format.
	Model               string `json:"model" gorm:"type:varchar(180);uniqueIndex:idx_channel_monitor_pair"`
	DisplayName         string `json:"display_name" gorm:"type:varchar(191)"`
	Enabled             bool   `json:"enabled"`
	IntervalMinutes     int    `json:"interval_minutes"`
	NextRunAt           int64  `json:"next_run_at" gorm:"index"`
	ExpectedFingerprint string `json:"expected_fingerprint" gorm:"type:varchar(191)"`
	WarningText         string `json:"warning_text" gorm:"type:text"`
	Revision            int64  `json:"revision"`
	Result              string `json:"-" gorm:"type:text"`
}

// The run marker lives alongside the last completed result so starting a new
// probe does not discard the previous output or require a schema migration.
type channelMonitorRun struct {
	TaskID string `json:"task_id"`
}

func CurrentChannelMonitorLease() (*SystemTaskLock, error) {
	var lease SystemTaskLock
	err := DB.Where("type = ?", SystemTaskTypeChannelMonitor).Take(&lease).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &lease, err
}

func (row ChannelMonitor) RunStatus(lease *SystemTaskLock, now int64) string {
	if !row.Enabled {
		return "paused"
	}
	var saved struct {
		Run *channelMonitorRun `json:"run"`
	}
	if common.UnmarshalJsonStr(row.Result, &saved) == nil && saved.Run != nil {
		if lease != nil && lease.TaskID == saved.Run.TaskID && lease.LockedUntil >= now {
			return "running"
		}
		if row.NextRunAt <= now {
			return "queued"
		}
		return "interrupted"
	}
	if row.NextRunAt <= now {
		return "queued"
	}
	return "idle"
}

func ListChannelMonitors(public bool) ([]ChannelMonitor, error) {
	rows := make([]ChannelMonitor, 0)
	query := DB.Order("id asc")
	if public {
		query = query.Where("enabled = ?", true)
	}
	err := query.Find(&rows).Error
	return rows, err
}

// SaveChannelMonitor rejects stale edits and invalidates results when their
// configuration changes. In-flight runs cannot publish against a new revision.
func SaveChannelMonitor(row *ChannelMonitor) error {
	if row.ID == 0 {
		row.Revision = 1
		return DB.Create(row).Error
	}
	revision := row.Revision
	row.Revision++
	row.Result = ""
	update := DB.Model(&ChannelMonitor{}).Where("id = ? AND revision = ?", row.ID, revision).
		Select("channel_id", "model", "display_name", "enabled", "interval_minutes", "next_run_at", "expected_fingerprint", "warning_text", "revision", "result").Updates(row)
	if update.Error != nil {
		return update.Error
	}
	if update.RowsAffected != 1 {
		return errors.New("Monitor changed; refresh and try again")
	}
	return nil
}

func DueChannelMonitors(now int64) ([]ChannelMonitor, error) {
	rows := make([]ChannelMonitor, 0)
	err := DB.Where("enabled = ? AND next_run_at <= ?", true, now).
		Order("next_run_at asc").Limit(5).Find(&rows).Error
	return rows, err
}

// ClaimChannelMonitor advances the schedule before dispatch, including on
// failed probes, so an unavailable provider cannot cause a request storm.
func ClaimChannelMonitor(row *ChannelMonitor, now int64, taskID string) (bool, error) {
	saved := make(map[string]common.RawMessage)
	if row.Result != "" {
		if err := common.UnmarshalJsonStr(row.Result, &saved); err != nil {
			return false, err
		}
	}
	if saved == nil {
		saved = make(map[string]common.RawMessage)
	}
	run, err := common.Marshal(channelMonitorRun{TaskID: taskID})
	if err != nil {
		return false, err
	}
	saved["run"] = run
	encoded, err := common.Marshal(saved)
	if err != nil {
		return false, err
	}
	update := DB.Model(&ChannelMonitor{}).
		Where("id = ? AND revision = ? AND enabled = ? AND next_run_at <= ?", row.ID, row.Revision, true, now).
		Updates(map[string]any{
			"next_run_at": now + int64(row.IntervalMinutes)*int64(time.Minute/time.Second),
			"revision":    gorm.Expr("revision + 1"),
			"result":      string(encoded),
		})
	if update.Error == nil && update.RowsAffected == 1 {
		row.Revision++
		row.NextRunAt = now + int64(row.IntervalMinutes)*int64(time.Minute/time.Second)
		row.Result = string(encoded)
	}
	return update.RowsAffected == 1, update.Error
}

func StoreChannelMonitorResult(row ChannelMonitor, result string) error {
	return DB.Model(&ChannelMonitor{}).Where("id = ? AND revision = ? AND enabled = ?", row.ID, row.Revision, true).
		Update("result", result).Error
}

func DeleteChannelMonitor(id int) error {
	return DB.Delete(&ChannelMonitor{}, id).Error
}

func RequestChannelMonitorRun(id int) error {
	var row ChannelMonitor
	if err := DB.Where("id = ? AND enabled = ?", id, true).Take(&row).Error; err != nil {
		return err
	}
	lease, err := CurrentChannelMonitorLease()
	if err != nil {
		return err
	}
	status := row.RunStatus(lease, time.Now().Unix())
	if status == "queued" || status == "running" {
		return nil
	}
	update := DB.Model(&ChannelMonitor{}).Where("id = ? AND revision = ? AND enabled = ?", id, row.Revision, true).
		Updates(map[string]any{"next_run_at": 0, "revision": gorm.Expr("revision + 1")})
	if update.Error != nil {
		return update.Error
	}
	if update.RowsAffected == 0 {
		return errors.New("Monitor not found or disabled")
	}
	return nil
}
