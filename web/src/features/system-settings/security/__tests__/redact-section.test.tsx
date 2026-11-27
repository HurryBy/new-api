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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { RedactSection } from '../redact-section'

vi.mock('@/lib/api', () => ({
  api: { put: vi.fn(), get: vi.fn() },
}))

const defaults = {
  'redact_setting.enabled': false,
  'redact_setting.patterns': [] as string[],
  'redact_setting.mask': '***',
  'redact_setting.mask_error_messages': true,
  'redact_setting.mask_model_names': true,
  'redact_setting.use_channel_upstream_names': true,
  'redact_setting.unify_client_model_name': true,
}

let queryClient: QueryClient

function renderSection(overrides: Partial<typeof defaults> = {}) {
  queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  // The save actions render through a portal owned by the settings page shell,
  // so the test supplies that container instead of mounting the whole page.
  const actionsContainer = document.createElement('div')
  document.body.appendChild(actionsContainer)
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsPageProvider actionsContainer={actionsContainer}>
        <RedactSection defaultValues={{ ...defaults, ...overrides }} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.mocked(api.put).mockResolvedValue({ data: { success: true } } as never)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('RedactSection', () => {
  it('disables dependent inputs until keyword redaction is enabled', () => {
    renderSection()

    expect(screen.getByLabelText('Keywords to redact')).toBeDisabled()
    expect(screen.getByLabelText('Replacement text')).toBeDisabled()
  })

  it('enables keyword inputs after switching redaction on', async () => {
    const user = userEvent.setup()
    renderSection()

    await user.click(
      screen.getByRole('switch', { name: /Enable keyword redaction/i })
    )

    expect(screen.getByLabelText('Keywords to redact')).toBeEnabled()
    expect(screen.getByLabelText('Replacement text')).toBeEnabled()
  })

  it('saves keywords as a JSON array of trimmed lines', async () => {
    const user = userEvent.setup()
    renderSection({ 'redact_setting.enabled': true })

    const keywords = screen.getByLabelText('Keywords to redact')
    await user.clear(keywords)
    await user.click(keywords)
    await user.paste('  acme-internal  \n\n  vendor-name  \n')
    await user.click(screen.getByRole('button', { name: /Save Changes/i }))

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith('/api/option/', {
        key: 'redact_setting.patterns',
        value: JSON.stringify(['acme-internal', 'vendor-name']),
      })
    })
  })

  it('reports no changes instead of writing when nothing was edited', async () => {
    const user = userEvent.setup()
    renderSection({ 'redact_setting.enabled': true })

    await user.click(screen.getByRole('button', { name: /Save Changes/i }))

    await waitFor(() => {
      expect(api.put).not.toHaveBeenCalled()
    })
  })

  it('persists the requested-model switch without requiring keyword redaction', async () => {
    const user = userEvent.setup()
    renderSection()

    const toggle = screen.getByRole('switch', {
      name: /Keep the requested model name in responses/i,
    })
    expect(toggle).toBeEnabled()

    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: /Save Changes/i }))

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith('/api/option/', {
        key: 'redact_setting.unify_client_model_name',
        value: false,
      })
    })
  })

  it('persists the per-surface switches', async () => {
    const user = userEvent.setup()
    renderSection({ 'redact_setting.enabled': true })

    await user.click(
      screen.getByRole('switch', { name: /Redact model names/i })
    )
    await user.click(screen.getByRole('button', { name: /Save Changes/i }))

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith('/api/option/', {
        key: 'redact_setting.mask_model_names',
        value: false,
      })
    })
  })
})
