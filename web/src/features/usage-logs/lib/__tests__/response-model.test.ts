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
import { describe, expect, test } from 'vitest'

import {
  isGatewayVirtualModel,
  isResponseModelMismatch,
  type ResponseModelObservation,
} from '../response-model'

function observation(
  returned: string,
  overrides: Partial<ResponseModelObservation> = {}
): ResponseModelObservation {
  return {
    requested_model: 'requested',
    upstream_model: 'mapped',
    returned_model: returned,
    ...overrides,
  }
}

describe('isResponseModelMismatch', () => {
  test.each([
    ['requested', 'exact requested model'],
    ['mapped', 'exact upstream model'],
    ['Requested', 'case-only difference'],
    ['requested-2026-09-01', 'dated variant of the requested model'],
    ['mapped-2026-09-01', 'dated variant of the upstream model'],
    ['deepseek/requested', 'provider path in front of the requested model'],
    ['vendor/MAPPED', 'provider path with a case-only difference'],
    ['accounts/vendor/models/requested', 'nested provider path'],
  ])('treats %s as compatible (%s)', (returned) => {
    expect(isResponseModelMismatch(observation(returned))).toBe(false)
  })

  test.each([
    ['other', 'different model'],
    ['request', 'shorter name that the expected model extends'],
    ['vendor/other', 'different model behind a provider path'],
    ['vendor/request', 'provider path with a shorter name'],
    ['vendor/', 'provider path with no model segment'],
    ['vendor', 'provider segment alone'],
  ])('flags %s as a mismatch (%s)', (returned) => {
    expect(isResponseModelMismatch(observation(returned))).toBe(true)
  })

  test('compares against provider-qualified requested and upstream names as written', () => {
    expect(
      isResponseModelMismatch(
        observation('vendor/requested-2026-09-01', {
          requested_model: 'vendor/requested',
        })
      )
    ).toBe(false)
    expect(
      isResponseModelMismatch(
        observation('vendor/other', { requested_model: 'vendor/requested' })
      )
    ).toBe(true)
  })

  test('empty expected names never match', () => {
    expect(
      isResponseModelMismatch(
        observation('other', { requested_model: '', upstream_model: '' })
      )
    ).toBe(true)
  })

  test('returns false without an observation or a returned model', () => {
    expect(isResponseModelMismatch(undefined)).toBe(false)
    expect(isResponseModelMismatch(observation(''))).toBe(false)
  })

  // A Cline subscription model always answers with its virtual model ID
  // (`vmc/...`), so that name proves nothing. Once a pin was sent, only whether
  // the gateway honoured it decides the warning.
  test.each([
    ['deepseek', ['deepseek'], false],
    ['baseten', ['baseten'], false],
    ['alibaba', ['deepseek', 'alibaba'], false],
    ['alibaba', ['deepseek'], true],
  ])(
    'compares the pin, not the virtual model ID (final %s, pinned %s -> mismatch %s)',
    (finalProvider, requested, expected) => {
      expect(
        isResponseModelMismatch(
          observation('vmc/deepseek-v4p1-flash-1017-contributor-fallbacks'),
          { requested, final_provider: finalProvider }
        )
      ).toBe(expected)
    }
  )

  test('does not warn when a pin was sent but the gateway named no upstream', () => {
    expect(
      isResponseModelMismatch(
        observation('vmc/deepseek-v4p1-flash-1017-contributor-fallbacks'),
        { requested: ['deepseek'] }
      )
    ).toBe(false)
  })

  test('falls back to the model-name rule when no pin was sent', () => {
    expect(
      isResponseModelMismatch(
        observation('vmc/deepseek-v4p1-flash-1017-contributor-fallbacks'),
        { final_provider: 'openai-compatible-private' }
      )
    ).toBe(true)
  })
})

describe('isGatewayVirtualModel', () => {
  test.each([
    ['vmc/deepseek-v4p1-flash-1017-contributor-fallbacks', true],
    ['VMC/anything', true],
    [' vmC/anything ', true],
    ['deepseek/deepseek-v4.1-flash-1017', false],
    ['', false],
    [undefined, false],
  ])('classifies %s as virtual: %s', (model, expected) => {
    expect(isGatewayVirtualModel(model)).toBe(expected)
  })
})
