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
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import type { PricingData } from '@/features/pricing/types'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

const catalog: PricingData = {
  success: true,
  data: [
    {
      id: 1,
      model_name: 'gateway-live-text',
      description: 'Catalog description from the gateway',
      vendor_id: 7,
      quota_type: 0,
      model_ratio: 2,
      completion_ratio: 3,
      cache_ratio: 0.25,
      enable_groups: ['default', 'premium'],
      supported_endpoint_types: ['openai', 'openai-response'],
      capabilities: ['reasoning', 'streaming'],
      context_length: 128000,
      tags: 'tools',
    },
    {
      id: 2,
      model_name: 'gateway-live-embedding',
      vendor_id: 7,
      quota_type: 0,
      model_ratio: 0.5,
      completion_ratio: 1,
      enable_groups: ['default'],
      supported_endpoint_types: ['embeddings'],
      capabilities: ['embeddings'],
    },
  ],
  vendors: [{ id: 7, name: 'Gateway Lab' }],
  group_ratio: { default: 1, premium: 2 },
  usable_group: {
    default: { desc: 'Standard access for everyday use.', ratio: 1 },
    premium: 'Priority access for longer conversations.',
  },
  supported_endpoint: {
    openai: { path: '/v1/chat/completions', method: 'POST' },
    'openai-response': { path: '/v1/responses', method: 'POST' },
  },
  auto_groups: ['default', 'premium'],
}

let client: QueryClient
let pricingResponse: () => Promise<{ data: PricingData }>
const initialCurrency = useSystemConfigStore.getState().config.currency
const initialClasses = document.documentElement.className

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    function (this: HTMLCanvasElement) {
      return new Proxy(
        {
          canvas: this,
          measureText: (text: string) => ({ width: text.length * 7 }),
          getImageData: () => ({ data: new Uint8ClampedArray(4) }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
        },
        {
          get: (target, key) =>
            key in target ? Reflect.get(target, key) : () => {},
        }
      ) as unknown as CanvasRenderingContext2D
    }
  )
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  pricingResponse = async () => ({ data: catalog })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/pricing') return pricingResponse()
    if (url === '/api/status') {
      return {
        data: {
          success: true,
          data: {
            system_name: 'New API',
            price: 0.8,
            usd_exchange_rate: 1,
            setup: true,
          },
        },
      }
    }
    if (url === '/api/notice') return { data: { success: true, data: '' } }
    if (url === '/api/perf-metrics/summary') {
      return {
        data: {
          success: true,
          data: {
            models: [
              {
                model_name: 'gateway-live-text',
                avg_latency_ms: 420,
                avg_tps: 37,
                success_rate: 98.5,
              },
            ],
          },
        },
      }
    }
    if (url === '/api/perf-metrics') {
      return {
        data: {
          success: true,
          data: {
            model_name: 'gateway-live-text',
            summary: { avg_latency_ms: 420, avg_tps: 37, success_rate: 98.5 },
            groups: [
              {
                group: 'premium',
                avg_ttft_ms: 150,
                avg_latency_ms: 420,
                avg_tps: 37,
                success_rate: 98.5,
                series: [],
              },
            ],
            series: [],
          },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useSystemConfigStore.getState().setConfig({ currency: initialCurrency })
  document.documentElement.className = initialClasses
  localStorage.clear()
})

async function renderCatalog(path = '/pricing/') {
  const { Pricing } = await import('@/features/pricing')
  const root = createRootRoute()
  const pricing = createRoute({
    getParentRoute: () => root,
    path: '/pricing/',
    validateSearch: (search) => search,
    component: Pricing,
  })
  const router = createRouter({
    routeTree: root.addChildren([pricing]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider defaultTheme='light'>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  return userEvent.setup()
}

describe('model square catalog', () => {
  it('opens the main catalog with real API models, prices and performance rather than demo fixtures', async () => {
    await renderCatalog()
    const card = await screen.findByRole('article', {
      name: 'gateway-live-text',
    })
    expect(within(card).getByText('Gateway Lab')).toBeVisible()
    expect(
      within(card).getByText('Catalog description from the gateway')
    ).toBeVisible()
    expect(
      within(card).getByRole('group', { name: 'Pricing' })
    ).toHaveTextContent('$4')
    expect(
      within(card).getByRole('group', { name: 'Pricing' })
    ).toHaveTextContent('$1')
    expect(await within(card).findByText('98.50%')).toBeVisible()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.queryByText(/Preview only/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Original version' })).toBeNull()
    expect(screen.queryByText('miuix')).not.toBeInTheDocument()
  })

  it('selects nested price sorting with the keyboard and hides demo-only sorts', async () => {
    const user = await renderCatalog()
    const trigger = await screen.findByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    expect(
      screen.queryByRole('menuitemradio', { name: 'Lowest demo latency' })
    ).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole('menuitem', { name: 'Input price' })
    )
    const ascending = await screen.findByRole('menuitemradio', {
      name: 'Input Price: Low to High',
    })
    ascending.focus()
    await user.keyboard('{End}{Enter}')
    await waitFor(() =>
      expect(screen.getAllByRole('article')[0]).toHaveAccessibleName(
        'gateway-live-text'
      )
    )
    expect(trigger).toHaveTextContent('Input Price: High to Low')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('renders API failures as retryable errors instead of filling an empty catalog with demo models', async () => {
    pricingResponse = async () => {
      throw new Error('Pricing unavailable')
    }
    const user = await renderCatalog()
    expect(await screen.findByText('Failed to load models')).toBeVisible()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    pricingResponse = async () => ({ data: catalog })
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('article', { name: 'gateway-live-text' })
    ).toBeVisible()
  })

  it('shows loading until the gateway responds and keeps a genuinely empty catalog empty', async () => {
    let resolve: (response: { data: PricingData }) => void = () => {}
    pricingResponse = () =>
      new Promise((done) => {
        resolve = done
      })
    await renderCatalog()
    expect(
      await screen.findByRole('status', { name: 'Loading...' })
    ).toBeVisible()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    await act(async () => resolve({ data: { ...catalog, data: [] } }))
    expect(await screen.findByText('No models found')).toBeVisible()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('status', { name: 'Loading...' })
    ).not.toBeInTheDocument()
  })

  it('keeps the complete live details, group prices, performance and API examples in the dialog', { timeout: 90000 }, async () => {
    const user = await renderCatalog()
    const card = await screen.findByRole('article', {
      name: 'gateway-live-text',
    })
    const trigger = within(card).getByRole('button', { name: 'Details' })
    await user.click(trigger)
    const dialog = await screen.findByRole('dialog', {
      name: 'gateway-live-text',
    })
    // The details panel loads its module lazily; a cold transform takes ~18s here.
    expect(
      await within(dialog).findByText(
        'Pricing by Group',
        {},
        { timeout: 60000 }
      )
    ).toBeVisible()
    expect(within(dialog).getByText('128K')).toBeVisible()
    expect(within(dialog).getByText('2x')).toBeVisible()
    expect(within(dialog).getAllByText('$8').length).toBeGreaterThan(0)
    await user.click(within(dialog).getByRole('tab', { name: 'Performance' }))
    expect(
      await within(dialog).findByText('Per-group performance')
    ).toBeVisible()
    expect(within(dialog).getAllByText('98.50%').length).toBeGreaterThan(0)
    await user.click(within(dialog).getByRole('tab', { name: 'API' }))
    expect(await within(dialog).findByText('cURL')).toBeVisible()
    expect(dialog).toHaveTextContent('/v1/chat/completions')
    expect(
      within(dialog).getByText(
        'Rate limits are not provided by the server. Check your token settings or contact the administrator.'
      )
    ).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(trigger).toHaveFocus()
  })

  it('shows all model capabilities together and resets an empty favorites selection', async () => {
    const user = await renderCatalog()
    await screen.findByRole('article', { name: 'gateway-live-text' })
    expect(screen.queryByRole('group', { name: 'Capabilities' })).toBeNull()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    const toggle = screen.getByRole('button', { name: 'Filters' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('complementary', { name: 'Filters' })
    ).not.toBeInTheDocument()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('switch', { name: 'Favorites only' }))
    expect(screen.getByText('No models found')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Clear all filters' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    await user.click(
      screen.getByRole('button', { name: 'Favorite gateway-live-text' })
    )
    await user.click(screen.getByRole('switch', { name: 'Favorites only' }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(
      screen.getByRole('article', { name: 'gateway-live-text' })
    ).toBeVisible()
  })

  it('shows the selected group description and clears it for all groups', async () => {
    const user = await renderCatalog('/pricing/?group=premium')
    expect(
      await screen.findByText('Priority access for longer conversations.')
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.click(screen.getByRole('button', { name: /^default/i }))
    expect(
      await screen.findByText('Standard access for everyday use.')
    ).toBeVisible()
    expect(
      screen.queryByText('Priority access for longer conversations.')
    ).toBeNull()
    await user.click(screen.getByRole('button', { name: 'All Groups' }))
    expect(screen.queryByText('Standard access for everyday use.')).toBeNull()
  })

  it('explains when the selected group has no configured description', async () => {
    pricingResponse = async () => ({ data: { ...catalog, usable_group: { premium: '  ' } } })
    await renderCatalog('/pricing/?group=premium')
    const summary = await screen.findByText('Group description')
    expect(summary.closest('[role="status"]')).toHaveTextContent('No description available.')
  })

  it('updates real group, recharge and token-unit prices without changing the selected model', async () => {
    const user = await renderCatalog('/pricing/?group=premium')
    const card = await screen.findByRole('article', {
      name: 'gateway-live-text',
    })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(
      within(card).getByRole('group', { name: 'Pricing' })
    ).toHaveTextContent('$8')
    await user.click(screen.getByRole('button', { name: 'Price display mode' }))
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Recharge' })
    )
    await waitFor(() =>
      expect(
        within(card).getByRole('group', { name: 'Pricing' })
      ).toHaveTextContent('$6.4')
    )
    await user.click(screen.getByRole('button', { name: 'Token unit' }))
    await user.click(await screen.findByRole('menuitemradio', { name: '1K' }))
    expect(
      within(card).getByRole('group', { name: 'Pricing' })
    ).toHaveTextContent('$0.0064')
    await user.click(screen.getByRole('button', { name: 'Table view' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('gateway-live-text')).toBeVisible()
    expect(
      within(table).queryByText('gateway-live-embedding')
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Card view' }))
    expect(
      await screen.findByRole('article', { name: 'gateway-live-text' })
    ).toBeVisible()
  })
})
