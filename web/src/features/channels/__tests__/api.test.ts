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
import { afterEach, expect, it } from 'vitest'

import { api } from '@/lib/api'

import { createChannel, getChannels } from '../api'
import type { AddChannelRequest } from '../types'

const originalAdapter = api.defaults.adapter

afterEach(() => {
  api.defaults.adapter = originalAdapter
})

it('loads channel pages through the registered collection route without a redirect', async () => {
  const params = { p: 2, page_size: 10, status: 'enabled' }
  const data = { items: [{ id: 3, name: 'Demo channel' }], total: 11 }
  api.defaults.adapter = async (config) => {
    if (config.url !== '/api/channel/') {
      throw new Error(`Invalid URL (GET ${config.url})`)
    }
    expect(config.params).toEqual(params)
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { success: true, data },
    }
  }

  await expect(getChannels(params)).resolves.toMatchObject({
    success: true,
    data,
  })
})

it('creates channels through the registered collection route with the request body intact', async () => {
  const request: AddChannelRequest = {
    mode: 'single',
    channel: {
      type: 1,
      name: 'Demo channel',
      key: 'test-key',
      models: 'gpt-4o',
    },
  }
  api.defaults.adapter = async (config) => {
    if (config.url !== '/api/channel/') {
      throw new Error(`Invalid URL (POST ${config.url})`)
    }
    expect(JSON.parse(String(config.data))).toEqual(request)
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { success: true, message: '' },
    }
  }

  await expect(createChannel(request)).resolves.toEqual({
    success: true,
    message: '',
  })
})
