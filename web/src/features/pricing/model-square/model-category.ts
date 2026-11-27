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
import type { PricingModel } from '@/features/pricing/types'

export type ModelCategory =
  | 'all'
  | 'chat'
  | 'reasoning'
  | 'image'
  | 'audio'
  | 'embedding'

export function matchesModelCategory(
  model: PricingModel,
  category: ModelCategory
): boolean {
  const endpoints = model.supported_endpoint_types ?? []
  switch (category) {
    case 'all':
      return true
    case 'chat':
      return endpoints.some((endpoint) =>
        ['openai', 'openai-response', 'anthropic', 'gemini'].includes(endpoint)
      )
    case 'reasoning':
      return model.capabilities?.includes('reasoning') ?? false
    case 'image':
      return (
        endpoints.includes('image-generation') ||
        (model.output_modalities?.includes('image') ?? false)
      )
    case 'audio':
      return (
        endpoints.some((endpoint) =>
          [
            'audio',
            'audio-speech',
            'audio-transcription',
            'audio-translation',
          ].includes(endpoint)
        ) ||
        (model.input_modalities?.includes('audio') ?? false) ||
        (model.output_modalities?.includes('audio') ?? false)
      )
    case 'embedding':
      return (
        endpoints.includes('embeddings') ||
        (model.capabilities?.includes('embeddings') ?? false)
      )
  }
}
