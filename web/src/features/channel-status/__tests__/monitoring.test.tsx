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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { ChannelStatus } from '..'
import { MonitorCard } from '../components/monitor-card'
import { MonitorEditor } from '../components/monitor-editor'
import type { ChannelMonitor, MonitorConfig } from '../types'

let client: QueryClient

const config: MonitorConfig = {
  id: 1,
  revision: 1,
  channel_id: 3,
  model: 'model-a',
  display_name: 'Public model',
  enabled: true,
  interval_minutes: 60,
  next_run_at: 0,
  expected_fingerprint: 'claude',
  warning_text: '',
}

function fixture(): ChannelMonitor {
  return {
    ...config,
    config,
    run_status: 'idle',
    result: {
      checked_at: 1700000000,
      latency_ms: 1234,
      pelican_html: '<svg><circle r="12" /></svg>',
      pelican_error: '',
      fingerprint_error: '',
      verdict: 'mismatch',
      warning: 'Check this model before use',
      data_built_at: '2026-12-05T11:16:10.742Z',
      fingerprint: {
        decision: 'scored',
        prediction_name: 'Other model',
        used_outputs: 3,
        probability: 0.75,
        results: [
          {
            model: 'other-model',
            display_name: 'Other model',
            probability: 0.75,
          },
        ],
      },
    },
  }
}

function show(element: React.ReactNode) {
  return render(
    <QueryClientProvider client={client}>{element}</QueryClientProvider>
  )
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.getState().auth.setUser({ id: 8, username: 'viewer', role: 1 })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.getState().auth.reset()
})

describe('published monitoring results', () => {
  it('wraps long model labels and stacks the probe panels on narrow screens', () => {
    const monitor = fixture()
    monitor.display_name = 'A very long public model name '.repeat(6)
    monitor.model = 'model-with-a-long-identifier-'.repeat(8)
    show(<MonitorCard monitor={monitor} />)
    expect(screen.getByText(monitor.display_name.trim())).toHaveClass(
      'break-words'
    )
    expect(screen.getByText(monitor.model)).toHaveClass('break-all')
    const pelican = screen.getByRole('region', { name: 'Pelican test' })
    expect(pelican.parentElement).toHaveClass('grid', 'lg:grid-cols-2')
    expect(pelican.parentElement).not.toHaveClass('grid-cols-2')
  })
  it('shows a custom warning for a mismatch and isolates generated HTML', () => {
    const monitor = fixture()
    assert(monitor.result)
    monitor.result.pelican_html =
      '<script>parent.alert(1)</script><meta http-equiv="refresh" content="0;url=https://evil.test"><svg onload="alert(1)"><a href="https://evil.test"><circle r="12"/></a><image href="https://evil.test"/></svg>'
    show(<MonitorCard monitor={monitor} />)
    expect(
      screen.getByText('This model may have reduced capability')
    ).toBeVisible()
    expect(screen.getByText('Check this model before use')).toBeVisible()
    expect(screen.getByText('Other model')).toBeVisible()
    const iframe = screen.getByTitle('Pelican preview for Public model')
    expect(iframe).toHaveAttribute('sandbox', '')
    expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer')
    const source = iframe.getAttribute('srcdoc') ?? ''
    expect(source).toContain("default-src 'none'")
    expect(source).toContain('<circle')
    expect(source).not.toMatch(
      /<script|onload|evil\.test|http-equiv="refresh"/i
    )
    expect(
      screen.queryByRole('button', { name: 'Edit' })
    ).not.toBeInTheDocument()
  })

  it('keeps inconclusive and failed probes distinct from mismatch warnings', () => {
    const monitor = fixture()
    assert(monitor.result)
    monitor.result.verdict = 'inconclusive'
    monitor.result.fingerprint = null
    monitor.result.fingerprint_error = 'Fingerprint probe failed'
    show(<MonitorCard monitor={monitor} />)
    expect(screen.getByText('Inconclusive')).toBeVisible()
    expect(screen.getByText('No reliable fingerprint result')).toBeVisible()
    expect(screen.getByText('Fingerprint probe failed')).toBeVisible()
    expect(
      screen.queryByText('This model may have reduced capability')
    ).not.toBeInTheDocument()
  })

  it('shows pending state for a new monitor and disables probes while paused', () => {
    const monitor = fixture()
    monitor.result = null
    monitor.enabled = false
    show(
      <MonitorCard
        monitor={monitor}
        onEdit={() => undefined}
        onRun={() => undefined}
      />
    )
    expect(screen.getByText('Paused')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Probe now' })).toBeDisabled()
    expect(
      screen.getByText(
        'The next probe will generate a pelican riding a bicycle.'
      )
    ).toBeVisible()
  })

  it('only requests public data for an ordinary user and filters multiple models', async () => {
    const second = {
      ...fixture(),
      id: 2,
      display_name: 'Second model',
      model: 'model-b',
    }
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: true, data: [fixture(), second] } })
    show(<ChannelStatus />)
    await screen.findByText('Public model')
    expect(get).toHaveBeenCalledWith('/api/channel-status', expect.any(Object))
    expect(
      screen.queryByRole('button', { name: 'Add channel monitor' })
    ).not.toBeInTheDocument()
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Search models' }),
      'model-b'
    )
    expect(screen.getByText('Second model')).toBeVisible()
    expect(screen.queryByText('Public model')).not.toBeInTheDocument()
  })

  it('shows empty state when nothing has been published', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: [] },
    })
    show(<ChannelStatus />)
    expect(await screen.findByText('No channel monitors')).toBeVisible()
  })

  it('offers retry after a failed status request', async () => {
    vi.spyOn(api, 'get')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ data: { success: true, data: [] } })
    show(<ChannelStatus />)
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('No channel monitors')).toBeVisible()
  })
})

describe('monitor administration', () => {
  it('keeps model selection disabled until a channel is selected with the keyboard', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 3, name: 'Channel', models: 'model-a' }],
      },
    })
    show(<MonitorEditor onClose={() => undefined} />)
    const channel = await screen.findByRole('combobox', { name: 'Channel' })
    expect(channel).toHaveValue('')
    expect(screen.getByRole('combobox', { name: 'Model' })).toBeDisabled()
    await userEvent.click(channel)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(screen.getByRole('combobox', { name: 'Model' })).toBeEnabled()
  })

  it('rejects an empty expected fingerprint with an accessible validation error', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 3, name: 'Channel', models: 'model-a' }],
      },
    })
    const put = vi.spyOn(api, 'put')
    show(
      <MonitorEditor
        config={{ ...config, expected_fingerprint: '' }}
        onClose={() => undefined}
      />
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }))
    expect(
      await screen.findByText('Invalid monitor configuration')
    ).toBeVisible()
    expect(
      screen.getByRole('textbox', { name: 'Expected fingerprint contains' })
    ).toHaveAttribute('aria-invalid', 'true')
    expect(put).not.toHaveBeenCalled()
  })
  it('saves configured model, interval and warning through the form', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 3, name: 'Private channel', models: 'model-a,model-b' }],
      },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: config } })
    const close = vi.fn()
    show(<MonitorEditor config={config} onClose={close} />)
    const interval = await screen.findByRole('spinbutton', {
      name: 'Probe interval (minutes)',
    })
    await userEvent.clear(interval)
    await userEvent.type(interval, '30')
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Mismatch warning text' }),
      'Please verify'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/channel/monitors',
        expect.objectContaining({
          channel_id: 3,
          model: 'model-a',
          interval_minutes: 30,
          warning_text: 'Please verify',
        })
      )
    )
    await waitFor(() => expect(close).toHaveBeenCalled())
  })

  it('keeps the editor open when the server rejects saving', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 3, name: 'Channel', models: 'model-a' }],
      },
    })
    vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: false, message: 'Rejected' },
    })
    const close = vi.fn()
    show(<MonitorEditor config={config} onClose={close} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    expect(close).not.toHaveBeenCalled()
  })

  it('confirms deletion before removing a monitor', async () => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: [fixture()] },
    })
    const remove = vi
      .spyOn(api, 'delete')
      .mockResolvedValue({ data: { success: true } })
    show(<ChannelStatus />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(remove).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete' })
    )
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith('/api/channel/monitors/1')
    )
  })
})
