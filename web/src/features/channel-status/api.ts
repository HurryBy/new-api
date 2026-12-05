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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { ChannelMonitor, MonitorChannel, MonitorConfig } from './types'

type Response<T> = { success: boolean; data: T; message?: string }

export async function getChannelStatus(
  admin: boolean,
  signal?: AbortSignal
): Promise<ChannelMonitor[]> {
  const response = await api.get<Response<ChannelMonitor[]>>(
    admin ? '/api/channel/monitors' : '/api/channel-status',
    // React Query owns deduplication and cancellation. Sharing the HTTP
    // promise would reuse an aborted request during StrictMode remounts.
    { signal, disableDuplicate: true }
  )
  return requireServerSuccess(response.data).data
}

export async function getMonitorChannels(
  signal?: AbortSignal
): Promise<MonitorChannel[]> {
  const response = await api.get<Response<MonitorChannel[]>>(
    '/api/channel/monitors/options',
    { signal, disableDuplicate: true }
  )
  return requireServerSuccess(response.data).data ?? []
}

export async function saveMonitor(config: MonitorConfig): Promise<void> {
  const response = await api.put<Response<MonitorConfig>>(
    '/api/channel/monitors',
    config
  )
  requireServerSuccess(response.data)
}

export async function deleteMonitor(id: number): Promise<void> {
  const response = await api.delete<Response<null>>(
    `/api/channel/monitors/${id}`
  )
  requireServerSuccess(response.data)
}

export async function runMonitor(id: number): Promise<void> {
  const response = await api.post<Response<null>>(
    `/api/channel/monitors/${id}/run`
  )
  requireServerSuccess(response.data)
}
