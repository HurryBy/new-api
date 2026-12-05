/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
export type MonitorConfig = {
  id: number
  revision: number
  channel_id: number
  model: string
  display_name: string
  enabled: boolean
  interval_minutes: number
  next_run_at: number
  expected_fingerprint: string
  warning_text: string
}

export type Fingerprint = {
  decision: string
  prediction_name: string
  used_outputs: number
  probability: number | null
  results: { model: string; display_name: string; probability: number | null }[]
}

export type MonitorResult = {
  checked_at: number
  latency_ms: number
  pelican_html: string
  pelican_error: string
  fingerprint: Fingerprint | null
  fingerprint_error: string
  verdict: 'match' | 'mismatch' | 'inconclusive'
  warning: string
  data_built_at: string
}

export type ChannelMonitor = {
  id: number
  model: string
  display_name: string
  enabled: boolean
  interval_minutes: number
  next_run_at: number
  expected_fingerprint: string
  result: MonitorResult | null
  run_status: 'idle' | 'queued' | 'running' | 'interrupted' | 'paused'
  config?: MonitorConfig
}

export type MonitorChannel = { id: number; name: string; models: string }
