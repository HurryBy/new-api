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
import DOMPurify from 'dompurify'

// The model output is untrusted. An opaque iframe origin, no capabilities and
// an early CSP complement sanitization; model CSS cannot fetch external assets.
export function pelicanPreview(html: string): string {
  const clean = DOMPurify.sanitize(
    html.replace(/^\s*```(?:html|svg)?\s*/i, '').replace(/```\s*$/, ''),
    {
      USE_PROFILES: { html: true, svg: true, svgFilters: true },
      FORBID_TAGS: [
        'script',
        'iframe',
        'object',
        'embed',
        'form',
        'input',
        'button',
        'a',
        'link',
        'meta',
        'base',
        'foreignObject',
        'image',
        'img',
        'audio',
        'video',
        'source',
      ],
      FORBID_ATTR: [
        'href',
        'xlink:href',
        'src',
        'srcset',
        'action',
        'formaction',
      ],
    }
  )
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;min-height:100%;background:white;color:#172033}body{padding:12px;box-sizing:border-box}svg{max-width:100%;max-height:calc(100vh - 24px);height:auto}</style></head><body>${clean}</body></html>`
}
